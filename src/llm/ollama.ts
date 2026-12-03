/**
 * A small client for a local Ollama server. Afterimage only ever talks to local models: no cloud
 * AI, no subscription logins. Structured answers use Ollama's JSON-schema `format`, and are then
 * validated again here, because a small model can still return something odd.
 */
import { z } from "zod";

export interface ChatOptions {
  model: string;
  system?: string;
  user: string;
  temperature?: number;
}

export interface LlmClient {
  /** Asks for JSON matching `schema`; throws if the reply does not validate. */
  chatJson<T>(opts: ChatOptions & { schema: z.ZodType<T> }): Promise<T>;
  chatText(opts: ChatOptions): Promise<string>;
}

export interface OllamaOptions {
  baseUrl: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class OllamaError extends Error {
  override name = "OllamaError";
}

interface OllamaChatResponse {
  message?: { content?: string };
  error?: string;
}

export class Ollama implements LlmClient {
  readonly #base: string;
  readonly #timeout: number;
  readonly #fetch: typeof fetch;

  constructor(opts: OllamaOptions) {
    this.#base = opts.baseUrl.replace(/\/+$/, "");
    this.#timeout = opts.timeoutMs;
    this.#fetch = opts.fetchImpl ?? fetch;
  }

  async #chat(opts: ChatOptions, format?: unknown): Promise<string> {
    const messages = [];
    if (opts.system) messages.push({ role: "system", content: opts.system });
    messages.push({ role: "user", content: opts.user });
    let res: Response;
    try {
      res = await this.#fetch(`${this.#base}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: opts.model,
          messages,
          stream: false,
          // Thinking models (e.g. qwen3.5) would spend minutes reasoning about a one-line verdict.
          think: false,
          keep_alive: "15m",
          options: { temperature: opts.temperature ?? 0, seed: 7 },
          ...(format === undefined ? {} : { format }),
        }),
        signal: AbortSignal.timeout(this.#timeout),
      });
    } catch (e) {
      throw new OllamaError(`Ollama is not reachable at ${this.#base}: ${(e as Error).message}`);
    }
    const body = (await res.json().catch(() => ({}))) as OllamaChatResponse;
    if (!res.ok || body.error) throw new OllamaError(`Ollama error (${res.status}): ${body.error ?? "unknown"}`);
    return body.message?.content ?? "";
  }

  async chatText(opts: ChatOptions): Promise<string> {
    return (await this.#chat(opts)).trim();
  }

  async chatJson<T>(opts: ChatOptions & { schema: z.ZodType<T> }): Promise<T> {
    const content = await this.#chat(opts, z.toJSONSchema(opts.schema));
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new OllamaError(`model ${opts.model} did not return JSON`);
    }
    const r = opts.schema.safeParse(parsed);
    if (!r.success) throw new OllamaError(`model ${opts.model} returned JSON of the wrong shape: ${r.error.issues[0]?.message ?? ""}`);
    return r.data;
  }

  /** True when the server answers and has the model. */
  async hasModel(model: string): Promise<boolean> {
    try {
      const res = await this.#fetch(`${this.#base}/api/tags`, { signal: AbortSignal.timeout(5_000) });
      const body = (await res.json()) as { models?: { name: string }[] };
      return (body.models ?? []).some((m) => m.name === model || m.name === `${model}:latest`);
    } catch {
      return false;
    }
  }
}
