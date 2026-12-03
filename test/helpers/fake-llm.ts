import type { LlmClient } from "../../src/llm/ollama.ts";

/** A stand-in for Ollama: returns a fixed reply (or the result of a function of the prompt). */
export function fakeLlm(reply: unknown): LlmClient & { calls: number; prompts: string[] } {
  const c = {
    calls: 0,
    prompts: [] as string[],
    async chatJson(opts: { user: string }) {
      c.calls++;
      c.prompts.push(opts.user);
      const r = typeof reply === "function" ? (reply as (u: string) => unknown)(opts.user) : reply;
      if (r instanceof Error) throw r;
      return r;
    },
    async chatText() {
      return "";
    },
  };
  return c as unknown as LlmClient & { calls: number; prompts: string[] };
}
