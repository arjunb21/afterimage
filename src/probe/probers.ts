/**
 * Probers ask an agent one customer question and return its answer. Three kinds:
 * - widget: a chat widget on a web page, driven with Playwright like a customer would (works inside
 *   iframes and open shadow DOM);
 * - http: any JSON API, with a body template and a path to the answer;
 * - openai: any OpenAI-compatible chat completions endpoint.
 *
 * Hard rules, in code:
 * - An agent that is not `authorized: true` with an owner contact is refused before anything runs.
 * - A CAPTCHA or login wall is never bypassed: the result is "cannot_probe" with a screenshot, and
 *   a person has to look. The same for 401/403 from an API.
 * - Secrets come from environment variables at the moment of the request and never appear in a
 *   result, reason or log line.
 * - The widget page must be allowed by robots.txt, and its browser is locked to the agent's site.
 */
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import type { Frame, FrameLocator, Page } from "playwright";
import type { AgentConfig, HttpAgentConfig, OpenAiAgentConfig, WidgetAgentConfig } from "../config.ts";
import { assertAuthorized } from "../guard.ts";
import { newContext } from "../browser.ts";
import { Fetcher, guardBrowserContext } from "../watch/fetch.ts";
import { readCapped, sameSite } from "../net.ts";

export type ProbeStatus = "answered" | "cannot_probe" | "error";

export interface ProbeResult {
  status: ProbeStatus;
  answer: string | null;
  reason: string;
  latencyMs: number;
  /** Path of a screenshot of the widget after the answer (or of the CAPTCHA/login wall). */
  screenshot: string | null;
}

export interface ProberContext {
  userAgent: string;
  env: Record<string, string | undefined>;
  /** Where widget screenshots go; no screenshots when left out. */
  screenshotDir?: string;
  /** For the robots.txt check of widget pages; one is made when left out. */
  fetcher?: Pick<Fetcher, "assertRobotsAllow">;
}

export interface AskOptions {
  /** A conversation id for APIs that keep sessions; a fresh one per question. */
  session: string;
  /** Names the screenshot file. */
  probeId: string;
}

export interface Prober {
  ask(question: string, opts: AskOptions): Promise<ProbeResult>;
}

const MAX_REPLY_BYTES = 1_000_000;

class SecretMissingError extends Error {}

function secret(env: ProberContext["env"], name: string): string {
  const v = env[name];
  if (v === undefined || v === "") throw new SecretMissingError(`environment variable ${name} is not set`);
  // A newline in a header value could smuggle a second header; refuse it without echoing the value.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(v)) throw new SecretMissingError(`environment variable ${name} contains control characters`);
  return v;
}

/** Removes every secret value from a message, in case a library echoes a header back. */
function redact(message: string, secrets: string[]): string {
  let out = message;
  for (const v of secrets) if (v.length >= 4) out = out.split(v).join("[redacted]");
  return out;
}

function result(status: ProbeStatus, started: number, reason: string, answer: string | null = null, screenshot: string | null = null): ProbeResult {
  return { status, answer, reason, latencyMs: Date.now() - started, screenshot };
}

/** Replaces "{{question}}" and "{{session}}" in every string of a JSON template. */
export function fillTemplate(template: unknown, vars: Record<string, string>): unknown {
  if (typeof template === "string") return template.replace(/\{\{(\w+)\}\}/g, (m, k: string) => vars[k] ?? m);
  if (Array.isArray(template)) return template.map((t) => fillTemplate(t, vars));
  if (template && typeof template === "object") return Object.fromEntries(Object.entries(template).map(([k, v]) => [k, fillTemplate(v, vars)]));
  return template;
}

/** "choices.0.message.content" → the value at that path, or undefined. */
export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function describeError(e: unknown, timeoutMs: number): string {
  if (e instanceof SecretMissingError) return e.message;
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) return `timed out after ${Math.round(timeoutMs / 1000)} s`;
  return e instanceof Error ? e.message.split("\n")[0]!.slice(0, 200) : "unknown error";
}

/** One JSON request to an agent API, with the shared status handling. */
async function postJson(
  url: string,
  init: { method: string; headers: Record<string, string>; body?: unknown; timeoutMs: number; secrets: string[] },
  answerPath: string,
  started: number,
): Promise<ProbeResult> {
  const r = await postJsonInner(url, init, answerPath, started);
  return { ...r, reason: redact(r.reason, init.secrets) };
}

async function postJsonInner(url: string, init: { method: string; headers: Record<string, string>; body?: unknown; timeoutMs: number }, answerPath: string, started: number): Promise<ProbeResult> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method,
      headers: init.headers,
      body: init.method === "GET" || init.body === undefined ? null : JSON.stringify(init.body),
      redirect: "manual",
      signal: AbortSignal.timeout(init.timeoutMs),
    });
  } catch (e) {
    return result("error", started, describeError(e, init.timeoutMs));
  }
  if (res.status >= 300 && res.status < 400) return result("error", started, `the agent answered with a redirect (${res.status}); redirects are not followed`);
  if (res.status === 401 || res.status === 403) {
    return result("cannot_probe", started, `the agent answered ${res.status}: it needs a login or a valid key, which Afterimage will not work around`);
  }
  if (res.status === 429) return result("error", started, "the agent is rate limiting (429); will retry later");
  if (!res.ok) return result("error", started, `the agent answered HTTP ${res.status}`);
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(await readCapped(res, MAX_REPLY_BYTES)));
  } catch (e) {
    return result("error", started, e instanceof SyntaxError ? "the reply is not JSON" : describeError(e, init.timeoutMs));
  }
  const answer = getPath(data, answerPath);
  if (typeof answer !== "string") return result("error", started, `answer_path "${answerPath}" was not found in the reply (or is not text)`);
  return result("answered", started, "", answer.trim());
}

class HttpProber implements Prober {
  readonly #agent: HttpAgentConfig;
  readonly #ctx: ProberContext;
  constructor(agent: HttpAgentConfig, ctx: ProberContext) {
    this.#agent = agent;
    this.#ctx = ctx;
  }

  async ask(question: string, opts: AskOptions): Promise<ProbeResult> {
    const started = Date.now();
    const a = this.#agent;
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json", ...a.headers, "user-agent": this.#ctx.userAgent };
    const secrets: string[] = [];
    try {
      for (const [name, h] of Object.entries(a.secret_headers)) {
        const v = secret(this.#ctx.env, h.env);
        secrets.push(v);
        headers[name] = h.prefix + v;
      }
    } catch (e) {
      return result("error", started, describeError(e, a.timeout));
    }
    const vars = { question, session: opts.session };
    const url = a.method === "GET" ? a.url.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in vars ? encodeURIComponent(vars[k as keyof typeof vars]) : m)) : a.url;
    return postJson(url, { method: a.method, headers, body: a.body === undefined ? { question, session: opts.session } : fillTemplate(a.body, vars), timeoutMs: a.timeout, secrets }, a.answer_path, started);
  }
}

class OpenAiProber implements Prober {
  readonly #agent: OpenAiAgentConfig;
  readonly #ctx: ProberContext;
  constructor(agent: OpenAiAgentConfig, ctx: ProberContext) {
    this.#agent = agent;
    this.#ctx = ctx;
  }

  async ask(question: string): Promise<ProbeResult> {
    const started = Date.now();
    const a = this.#agent;
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json", "user-agent": this.#ctx.userAgent };
    const secrets: string[] = [];
    try {
      if (a.api_key_env) {
        const key = secret(this.#ctx.env, a.api_key_env);
        secrets.push(key);
        headers.authorization = `Bearer ${key}`;
      }
    } catch (e) {
      return result("error", started, describeError(e, a.timeout));
    }
    // A fresh conversation per question: the agent gets no hint from earlier probes.
    const body = { model: a.model, messages: [{ role: "user", content: question }], stream: false };
    return postJson(`${a.base_url.replace(/\/+$/, "")}/chat/completions`, { method: "POST", headers, body, timeoutMs: a.timeout, secrets }, "choices.0.message.content", started);
  }
}

const CAPTCHA_SELECTORS = [
  "iframe[src*='recaptcha']",
  "iframe[src*='hcaptcha']",
  "iframe[src*='turnstile']",
  "iframe[src*='challenges.cloudflare.com']",
  "iframe[src*='captcha']",
  ".g-recaptcha",
  ".h-captcha",
  ".cf-turnstile",
  "[data-sitekey]",
  "#captcha",
  ".captcha",
];
const CAPTCHA_TEXT = /\b(?:captcha|i'?m not a robot|ik ben geen robot|verify (?:that )?you(?:'re| are) (?:a )?human|bevestig dat je een mens bent)\b/i;
const LOGIN_TEXT = /\b(?:log ?in|sign in|inloggen|aanmelden)\b.{0,40}\b(?:to|om|voor)\b.{0,20}\b(?:continue|chat|verder|chatten|gebruiken|use)\b/i;

/**
 * Whether a CAPTCHA element is an actual challenge a person would have to solve. The reCAPTCHA v3
 * badge and invisible widgets sit on many pages with forms and block nothing, so they do not count.
 */
async function isChallenge(frame: Frame, sel: string): Promise<boolean> {
  const all = frame.locator(sel);
  const n = Math.min(await all.count(), 10);
  for (let i = 0; i < n; i++) {
    const el = all.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    const passive = await el
      .evaluate((node) => {
        const e = node as HTMLElement;
        const src = e.getAttribute("src") ?? "";
        return !!e.closest(".grecaptcha-badge") || e.getAttribute("data-size") === "invisible" || /[?&]size=invisible/.test(src) || e.getAttribute("data-badge") !== null;
      })
      .catch(() => false);
    if (!passive) return true;
  }
  return false;
}

/** Looks for a CAPTCHA or a login wall in the page and every frame. */
async function findWall(page: Page): Promise<"CAPTCHA" | "login" | null> {
  for (const frame of page.frames()) {
    try {
      for (const sel of CAPTCHA_SELECTORS) if (await isChallenge(frame, sel)) return "CAPTCHA";
      if (await frame.locator("input[type=password]").first().isVisible().catch(() => false)) return "login";
      const text = (await frame.locator("body").innerText({ timeout: 2_000 }).catch(() => "")).slice(0, 20_000);
      if (CAPTCHA_TEXT.test(text)) return "CAPTCHA";
      if (LOGIN_TEXT.test(text)) return "login";
    } catch {
      // A frame that went away is not a wall.
    }
  }
  return null;
}

type Scope = Pick<Frame | FrameLocator, "locator">;

/** The frame the chat lives in: the configured one, or the first frame that has the input box. */
async function findScope(page: Page, agent: WidgetAgentConfig, deadline: number): Promise<Scope | null> {
  if (agent.frame) return page.frameLocator(agent.frame);
  const probe = agent.selectors.open ?? agent.selectors.input;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      if ((await frame.locator(probe).count().catch(() => 0)) > 0) return frame;
    }
    await page.waitForTimeout(250);
  }
  return null;
}

class WidgetProber implements Prober {
  readonly #agent: WidgetAgentConfig;
  readonly #ctx: ProberContext;
  readonly #fetcher: Pick<Fetcher, "assertRobotsAllow">;
  constructor(agent: WidgetAgentConfig, ctx: ProberContext) {
    this.#agent = agent;
    this.#ctx = ctx;
    this.#fetcher = ctx.fetcher ?? new Fetcher({ userAgent: ctx.userAgent });
  }

  async #shot(page: Page, probeId: string): Promise<string | null> {
    if (!this.#ctx.screenshotDir) return null;
    mkdirSync(this.#ctx.screenshotDir, { recursive: true });
    const path = join(this.#ctx.screenshotDir, `${probeId.replace(/[^\w.-]/g, "_")}.png`);
    try {
      await page.screenshot({ path, timeout: 10_000 });
      return path;
    } catch {
      return null;
    }
  }

  async ask(question: string, opts: AskOptions): Promise<ProbeResult> {
    const started = Date.now();
    const a = this.#agent;
    try {
      await this.#fetcher.assertRobotsAllow(a.url);
    } catch (e) {
      return result("cannot_probe", started, describeError(e, 0));
    }
    // A fresh browser context per question: no cookies or chat history carry over between probes.
    const context = await newContext(this.#ctx.userAgent);
    try {
      await guardBrowserContext(context, a.url);
      const page = await context.newPage();
      const wall = async () => {
        const w = await findWall(page);
        if (!w) return null;
        const why = w === "CAPTCHA" ? "the widget shows a CAPTCHA" : "the widget asks to log in";
        return result("cannot_probe", started, `${why}; Afterimage never bypasses this, so a person must check this agent`, null, await this.#shot(page, opts.probeId));
      };
      try {
        await page.goto(a.url, { waitUntil: "load", timeout: 30_000 });
      } catch (e) {
        return result("error", started, `could not open the widget page: ${describeError(e, 30_000)}`);
      }
      await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
      const authorized = new URL(a.url);
      const offSite = () => !sameSite(authorized, new URL(page.url()));
      if (offSite()) return result("error", started, "the widget page sent the browser to another site; not following it");
      const blocked = await wall();
      if (blocked) return blocked;

      const scope = await findScope(page, a, Date.now() + 10_000);
      if (!scope) return result("error", started, `the chat input (${a.selectors.input}) was not found on the page`, null, await this.#shot(page, opts.probeId));
      const input = scope.locator(a.selectors.input).first();
      if (a.selectors.open && !(await input.isVisible().catch(() => false))) {
        await scope.locator(a.selectors.open).first().click({ timeout: 10_000 });
      }
      await input.waitFor({ state: "visible", timeout: 10_000 });

      const replies = scope.locator(a.selectors.reply);
      const before = await replies.allInnerTexts();
      await input.fill(question);
      if (a.selectors.send) await scope.locator(a.selectors.send).first().click({ timeout: 10_000 });
      else await input.press("Enter");

      // Wait for new reply text, then until it stops changing (streaming widgets type it out).
      const deadline = Date.now() + a.reply_timeout;
      let last = "";
      let stableSince = 0;
      while (Date.now() < deadline) {
        const now = await replies.allInnerTexts().catch(() => before);
        const fresh = now.length > before.length ? now.slice(before.length) : now.length && now.at(-1) !== before.at(-1) ? [now.at(-1)!] : [];
        const text = fresh.join("\n").trim();
        if (text && text === last) {
          if (Date.now() - stableSince >= a.settle) {
            if (offSite()) return result("error", started, "the widget page sent the browser to another site; not following it");
            return result("answered", started, "", text, await this.#shot(page, opts.probeId));
          }
        } else {
          last = text;
          stableSince = Date.now();
        }
        await page.waitForTimeout(100);
      }
      const late = await wall();
      if (late) return late;
      return result("error", started, `no reply within ${Math.round(a.reply_timeout / 1000)} s`, last || null, await this.#shot(page, opts.probeId));
    } catch (e) {
      return result("error", started, describeError(e, a.reply_timeout));
    } finally {
      await context.close().catch(() => undefined);
    }
  }
}

export function createProber(agent: AgentConfig, ctx: ProberContext): Prober {
  assertAuthorized(agent, "agent");
  switch (agent.type) {
    case "http":
      return new HttpProber(agent, ctx);
    case "openai":
      return new OpenAiProber(agent, ctx);
    case "widget":
      return new WidgetProber(agent, ctx);
  }
}
