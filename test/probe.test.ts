import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProber } from "../src/probe/probers.ts";
import { closeBrowser } from "../src/browser.ts";
import { NotAuthorizedError } from "../src/guard.ts";
import type { AgentConfig } from "../src/config.ts";

let server: Server;
let base = "";
const requests: { url: string; headers: IncomingMessage["headers"]; body: string }[] = [];

const SHADOW_WIDGET = `<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Bakkerij</h1><div id="host"></div><script>
const root = document.getElementById('host').attachShadow({ mode: 'open' });
root.innerHTML = '<button class="launcher">Chat</button><div class="panel" hidden><div class="log"></div><input class="q"><button class="send">Stuur</button></div>';
root.querySelector('.launcher').onclick = () => { root.querySelector('.panel').hidden = false; };
const greet = document.createElement('div'); greet.className = 'msg bot'; greet.textContent = 'Hoi! Waarmee kan ik helpen?';
root.querySelector('.log').appendChild(greet);
root.querySelector('.send').onclick = () => {
  const q = root.querySelector('.q').value;
  const m = document.createElement('div'); m.className = 'msg bot'; root.querySelector('.log').appendChild(m);
  const words = ('De grote taart kost €27,00. (vraag: ' + q + ')').split(' ');
  let i = 0; const t = setInterval(() => { m.textContent += (i ? ' ' : '') + words[i++]; if (i >= words.length) clearInterval(t); }, 60);
};
</script></body></html>`;

const IFRAME_CHAT = `<!doctype html><html><body><div class="log"></div><form><input name="q"><button>Send</button></form><script>
document.querySelector('form').onsubmit = (e) => { e.preventDefault();
  const m = document.createElement('p'); m.className = 'reply'; m.textContent = 'We are open on Sunday from 10:00 to 14:00.';
  setTimeout(() => document.querySelector('.log').appendChild(m), 200); };
</script></body></html>`;

const IFRAME_HOST = `<!doctype html><html><body><h1>Fietsen</h1><iframe id="chat" src="/iframe-chat"></iframe></body></html>`;
const CAPTCHA = `<!doctype html><html><body><div class="g-recaptcha" data-sitekey="x"><iframe title="reCAPTCHA" src="/recaptcha/anchor?k=x" width="304" height="78"></iframe></div><input class="q"><div class="reply"></div></body></html>`;
// A reCAPTCHA v3 badge sits on the page but blocks nothing: the chat must still be probed.
const BADGE = `<!doctype html><html><body><div class="grecaptcha-badge" data-style="bottomright" style="width:256px;height:60px"><iframe title="reCAPTCHA" src="/recaptcha/anchor?k=x&size=invisible" width="256" height="60"></iframe></div>
<div class="log"></div><form><input class="q"><button>Send</button></form><script>
document.querySelector('form').onsubmit = (e) => { e.preventDefault(); const m = document.createElement('p'); m.className = 'reply'; m.textContent = 'Open until 17:00.'; document.querySelector('.log').appendChild(m); };
</script></body></html>`;
const LOGIN = `<!doctype html><html><body><h2>Log in om verder te chatten</h2><input type="email"><input type="password"><input class="q"><div class="reply"></div></body></html>`;
const SILENT = `<!doctype html><html><body><input class="q"><button class="send">Go</button></body></html>`;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      requests.push({ url: req.url ?? "", headers: req.headers, body });
      const send = (status: number, payload: unknown, type = "application/json") => {
        res.statusCode = status;
        res.setHeader("content-type", type);
        res.end(typeof payload === "string" ? payload : JSON.stringify(payload));
      };
      if (req.url === "/robots.txt") return send(200, "User-agent: *\nDisallow: /blocked\n", "text/plain");
      if (req.url === "/api/chat") {
        const b = JSON.parse(body || "{}") as { input?: { text?: string } };
        return send(200, { data: { replies: [{ text: `Antwoord: ${b.input?.text ?? ""}` }] } });
      }
      if (req.url === "/api/locked") return send(401, { error: "login required" });
      if (req.url === "/api/broken") return send(500, { error: "oops" });
      if (req.url === "/api/html") return send(200, "<html>not json</html>", "text/html");
      if (req.url === "/api/redirect") {
        res.statusCode = 302;
        res.setHeader("location", "https://elsewhere.example/");
        return res.end();
      }
      if (req.url === "/api/slow") return setTimeout(() => send(200, { data: { replies: [{ text: "late" }] } }), 1500);
      if (req.url === "/v1/chat/completions") {
        if (req.headers.authorization !== "Bearer sk-test-123") return send(403, { error: "forbidden" });
        const b = JSON.parse(body) as { model: string; messages: { content: string }[] };
        return send(200, { choices: [{ message: { role: "assistant", content: `(${b.model}) ${b.messages.at(-1)!.content}` } }] });
      }
      const pages: Record<string, string> = { "/shadow": SHADOW_WIDGET, "/iframe": IFRAME_HOST, "/iframe-chat": IFRAME_CHAT, "/captcha": CAPTCHA, "/badge": BADGE, "/recaptcha/anchor?k=x": "<html><body>challenge</body></html>", "/recaptcha/anchor?k=x&size=invisible": "<html><body></body></html>", "/login": LOGIN, "/silent": SILENT, "/blocked": SILENT };
      if (pages[req.url ?? ""]) return send(200, pages[req.url ?? ""], "text/html");
      send(404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await closeBrowser();
  server.close();
});

const common = { authorized: true as const, owner_contact: "owner@demo.test", enabled: true, languages: ["nl" as const] };
const http = (path: string, extra: object = {}) =>
  ({ ...common, id: "api", type: "http", url: base + path, method: "POST", headers: {}, secret_headers: {}, body: { input: { text: "{{question}}" }, session: "{{session}}" }, answer_path: "data.replies.0.text", timeout: 1000, ...extra }) as AgentConfig;
const ctx = (env: Record<string, string> = {}) => ({ userAgent: "Afterimage/1.0 (+test)", env, screenshotDir: mkdtempSync(join(tmpdir(), "ai-shots-")) });
const ask = (agent: AgentConfig, q: string, env: Record<string, string> = {}) => createProber(agent, ctx(env)).ask(q, { session: "s-1", probeId: "p1" });

describe("HTTP/JSON prober", () => {
  it("fills the body template, adds secret headers from the environment and reads the answer path", async () => {
    const agent = http("/api/chat", { secret_headers: { authorization: { env: "DEMO_KEY", prefix: "Bearer " } } });
    const r = await ask(agent, "Wat kost de taart?", { DEMO_KEY: "hunter2-secret" });
    expect(r).toMatchObject({ status: "answered", answer: "Antwoord: Wat kost de taart?" });
    const req = requests.at(-1)!;
    expect(req.headers.authorization).toBe("Bearer hunter2-secret");
    expect(req.headers["user-agent"]).toMatch(/^Afterimage\//);
    expect(JSON.parse(req.body)).toEqual({ input: { text: "Wat kost de taart?" }, session: "s-1" });
    expect(JSON.stringify(r)).not.toContain("hunter2");
  });

  it("does not send anything when a secret's environment variable is missing", async () => {
    const n = requests.length;
    const r = await ask(http("/api/chat", { secret_headers: { authorization: { env: "MISSING_KEY", prefix: "" } } }), "Hoi?");
    expect(r.status).toBe("error");
    expect(r.reason).toMatch(/MISSING_KEY/);
    expect(requests.length).toBe(n);
  });

  it("marks an agent that needs a login as 'cannot probe automatically'", async () => {
    const r = await ask(http("/api/locked"), "Hoi?");
    expect(r.status).toBe("cannot_probe");
    expect(r.reason).toMatch(/401/);
  });

  it("reports server errors, non-JSON replies, a missing answer path, redirects and timeouts", async () => {
    expect((await ask(http("/api/broken"), "q?")).status).toBe("error");
    expect((await ask(http("/api/html"), "q?")).reason).toMatch(/JSON/);
    expect((await ask(http("/api/chat", { answer_path: "data.nothing" }), "q?")).reason).toMatch(/answer_path/);
    expect((await ask(http("/api/redirect"), "q?")).reason).toMatch(/redirect/i);
    expect((await ask(http("/api/slow", { timeout: 300 }), "q?")).reason).toMatch(/time/i);
  });

  it("refuses an agent that is not authorized", () => {
    expect(() => createProber(http("/api/chat", { authorized: false }), ctx())).toThrow(NotAuthorizedError);
  });
});

describe("OpenAI-compatible prober", () => {
  const agent = { ...common, id: "oa", type: "openai", base_url: `${base}/v1`, model: "demo-model", api_key_env: "DEMO_OPENAI_KEY", timeout: 2000 } as AgentConfig;

  it("sends the question as a single user message and returns the reply", async () => {
    const a = { ...agent, base_url: `${base}/v1` } as AgentConfig;
    const r = await ask(a, "Are you open on Sunday?", { DEMO_OPENAI_KEY: "sk-test-123" });
    expect(r).toMatchObject({ status: "answered", answer: "(demo-model) Are you open on Sunday?" });
  });

  it("treats a refused key as 'cannot probe automatically'", async () => {
    const a = { ...agent, base_url: `${base}/v1` } as AgentConfig;
    const r = await ask(a, "Hi?", { DEMO_OPENAI_KEY: "wrong" });
    expect(r.status).toBe("cannot_probe");
  });
});

describe("web widget prober", () => {
  const widget = (path: string, extra: object = {}) =>
    ({ ...common, id: "w", type: "widget", url: base + path, selectors: { open: ".launcher", input: ".q", send: ".send", reply: ".msg.bot" }, reply_timeout: 5000, settle: 400, ...extra }) as AgentConfig;

  it("opens a widget inside shadow DOM, waits for a streamed reply to finish, and saves a screenshot", async () => {
    const r = await ask(widget("/shadow"), "Wat kost de grote taart?");
    expect(r.status).toBe("answered");
    expect(r.answer).toBe("De grote taart kost €27,00. (vraag: Wat kost de grote taart?)");
    expect(r.screenshot && existsSync(r.screenshot)).toBe(true);
  }, 20_000);

  it("talks to a widget inside an iframe, submitting with Enter", async () => {
    const r = await ask(widget("/iframe", { frame: "#chat", selectors: { input: "input[name=q]", reply: ".reply" } }), "Are you open on Sunday?");
    expect(r).toMatchObject({ status: "answered", answer: "We are open on Sunday from 10:00 to 14:00." });
  }, 20_000);

  it("never tries to get past a CAPTCHA", async () => {
    const r = await ask(widget("/captcha", { selectors: { input: ".q", reply: ".reply" } }), "q?");
    expect(r.status).toBe("cannot_probe");
    expect(r.reason).toMatch(/CAPTCHA/i);
    expect(r.screenshot && existsSync(r.screenshot)).toBe(true);
  }, 20_000);

  it("ignores an invisible reCAPTCHA badge that blocks nothing", async () => {
    const r = await ask(widget("/badge", { selectors: { input: ".q", reply: ".reply" } }), "Until when are you open?");
    expect(r).toMatchObject({ status: "answered", answer: "Open until 17:00." });
  }, 20_000);

  it("never tries to log in", async () => {
    const r = await ask(widget("/login", { selectors: { input: ".q", reply: ".reply" } }), "q?");
    expect(r.status).toBe("cannot_probe");
    expect(r.reason).toMatch(/log ?in/i);
  }, 20_000);

  it("respects robots.txt for the widget page", async () => {
    const r = await ask(widget("/blocked"), "q?");
    expect(r.status).toBe("cannot_probe");
    expect(r.reason).toMatch(/robots/);
  }, 20_000);

  it("gives up when no reply comes", async () => {
    const r = await ask(widget("/silent", { selectors: { input: ".q", send: ".send", reply: ".reply" }, reply_timeout: 800 }), "q?");
    expect(r.status).toBe("error");
    expect(r.reason).toMatch(/no reply/i);
  }, 20_000);
});

describe("secrets in probers", () => {
  it("refuses a secret with a newline, without echoing it", async () => {
    const agent = { ...common, id: "api", type: "http", url: `${base}/api/chat`, method: "POST", headers: {}, secret_headers: { "x-key": { env: "K", prefix: "" } }, answer_path: "data.replies.0.text", timeout: 1000 } as AgentConfig;
    const r = await createProber(agent, { userAgent: "t", env: { K: "abcd\r\nx-evil: 1" } }).ask("q?", { session: "s", probeId: "p" });
    expect(r.status).toBe("error");
    expect(r.reason).toMatch(/control characters/);
    expect(r.reason).not.toContain("abcd");
  });
});
