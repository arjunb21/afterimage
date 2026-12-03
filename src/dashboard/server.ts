/**
 * The local dashboard: a read-only view of what Afterimage found, per client.
 *
 * Safety: it listens on 127.0.0.1 by default. On any other address a token is required (from the
 * environment variable named in `dashboard.token_env`), and Afterimage refuses to start without
 * one. Nothing can be changed through it. Every page is served with a strict Content Security
 * Policy, and screenshots are only served from Afterimage's own screenshots folder.
 */
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { readFileSync, existsSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import { basename, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import type { App } from "../app.ts";
import type { ClientConfig } from "../config.ts";
import { Runner } from "../runner.ts";

const PUBLIC = fileURLToPath(new URL("./public/", import.meta.url));
const STATIC: Record<string, string> = {
  "/": "index.html",
  "/app.js": "app.js",
  "/style.css": "style.css",
  "/favicon.svg": "favicon.svg",
  "/fonts/archivo-latin.woff2": "fonts/archivo-latin.woff2",
  "/fonts/archivo-latin-ext.woff2": "fonts/archivo-latin-ext.woff2",
};
const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  svg: "image/svg+xml",
  woff2: "font/woff2",
};

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
const LOOPBACK_NAMES = new Set(["127.0.0.1", "[::1]", "localhost"]);
const DAY = 86_400_000;

function sha(s: string): Buffer {
  return createHash("sha256").update(s).digest();
}

function clientView(app: App, c: ClientConfig, now: number) {
  const { store } = app;
  const id = c.client.id;
  const open = store.listEpisodes({ clientId: id, open: true });
  const probes = store.listProbes({ clientId: id, since: now - 7 * DAY, limit: 5000 });
  const verdicts = { UP_TO_DATE: 0, STALE: 0, WRONG: 0, DODGED: 0, failed: 0 };
  for (const p of probes) {
    if (p.verdict) verdicts[p.verdict]++;
    else verdicts.failed++;
  }
  return {
    id,
    name: c.client.name,
    timezone: c.client.timezone,
    languages: c.client.languages,
    openEpisodes: open.length,
    verdicts7d: verdicts,
    queued: store.queued(id).length,
    sources: c.sources.map((s) => {
      const st = store.sourceState(id, s.id);
      return {
        id: s.id,
        type: s.type,
        url: s.url,
        everyMs: s.check_every_ms,
        lastSuccessAt: st?.lastSuccessAt ?? null,
        lastAttemptAt: st?.lastAttemptAt ?? null,
        render: st?.lastRender ?? null,
        failures: st?.consecutiveFailures ?? 0,
        lastError: st?.lastError ?? null,
      };
    }),
    agents: c.agents.map((a) => {
      const st = store.agentState(id, a.id);
      return {
        id: a.id,
        name: a.name ?? a.id,
        type: a.type,
        enabled: a.enabled,
        languages: a.languages,
        status: st.status,
        statusReason: st.statusReason,
        lastProbeAt: st.lastProbeAt,
        openEpisodes: open.filter((e) => e.agentId === a.id).length,
      };
    }),
  };
}

export async function buildDashboard(app: App, opts: { token?: string | undefined } = {}): Promise<FastifyInstance> {
  const server = Fastify({ logger: false, bodyLimit: 1024 });
  const tokenHash = opts.token ? sha(opts.token) : undefined;

  server.addHook("onRequest", async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("content-security-policy", "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("cache-control", "no-store");
    if (req.method !== "GET" && req.method !== "HEAD") return reply.code(405).send({ error: "read-only" });
    if (!tokenHash) {
      // No token means loopback only. A web page the operator visits could point its own domain at
      // 127.0.0.1 (DNS rebinding) and read this dashboard; such requests carry that domain as Host.
      const hostname = /^(\[[^\]]*\]|[^:]*)(?::\d+)?$/.exec(req.headers.host ?? "")?.[1]?.toLowerCase() ?? "";
      if (!LOOPBACK_NAMES.has(hostname)) return reply.code(421).type("text/plain").send("Afterimage dashboard: open it at http://127.0.0.1");
      return;
    }
    // Any one valid credential is enough: a reverse proxy may send its own (Basic) Authorization
    // header, and after a token change the browser still sends the old cookie.
    const matches = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 512 && timingSafeEqual(sha(v), tokenHash);
    const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const rawCookie = /(?:^|;\s*)afterimage_token=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
    let cookie: string | undefined;
    try {
      cookie = rawCookie ? decodeURIComponent(rawCookie) : undefined;
    } catch {
      cookie = undefined;
    }
    const query: unknown = (req.query as Record<string, unknown>).token;
    if (matches(query)) {
      // Move the token from the URL into a cookie, so it does not stay in history or logs.
      const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
      reply.header("set-cookie", `afterimage_token=${encodeURIComponent(query as string)}; HttpOnly; SameSite=Strict; Path=/${secure}`);
      return reply.redirect(req.url.split("?")[0] ?? "/");
    }
    if (!matches(bearer) && !matches(cookie)) return reply.code(401).type("text/plain").send("Afterimage dashboard: token required");
  });

  for (const [route, file] of Object.entries(STATIC)) {
    server.get(route, async (_req, reply) => {
      const ext = file.split(".").pop()!;
      return reply.type(TYPES[ext]!).send(readFileSync(join(PUBLIC, file)));
    });
  }

  const findClient = (id: string) => app.clients.find((c) => c.client.id === id);

  server.get("/api/overview", async () => {
    const now = Date.now();
    return { now, clients: app.clients.map((c) => clientView(app, c, now)), modelWarnings: app.modelWarnings };
  });

  server.get<{ Params: { id: string } }>("/api/clients/:id/episodes", async (req, reply) => {
    const c = findClient(req.params.id);
    if (!c) return reply.code(404).send({ error: "unknown client" });
    return app.store.listEpisodes({ clientId: c.client.id }).reverse().slice(0, 200).map((ep) => {
      const ch = app.store.getChange(ep.changeId);
      const probes = app.store.listProbes({ clientId: c.client.id, agentId: ep.agentId, changeId: ep.changeId, limit: 20 });
      return {
        ...ep,
        change: ch ? { type: ch.type, entity: ch.entity, attribute: ch.attribute, oldValue: ch.oldValue, newValue: ch.newValue, oldText: ch.oldText, newText: ch.newText, sourceId: ch.sourceId, detectedAt: ch.detectedAt, previousFetchAt: ch.previousFetchAt } : null,
        probes: probes.map((p) => ({ id: p.id, purpose: p.purpose, lang: p.lang, question: p.question, answer: p.answer, askedAt: p.askedAt, verdict: p.verdict, confidence: p.confidence, judgeMethod: p.judgeMethod, judgeReason: p.judgeReason, error: p.error, screenshot: p.screenshot ? basename(p.screenshot) : null })),
      };
    });
  });

  server.get<{ Params: { id: string } }>("/api/clients/:id/changes", async (req, reply) => {
    const c = findClient(req.params.id);
    if (!c) return reply.code(404).send({ error: "unknown client" });
    return app.store.listChanges({ clientId: c.client.id, meaningfulOnly: true, limit: 100 }).map((ch) => ({
      id: ch.id, type: ch.type, entity: ch.entity, attribute: ch.attribute, oldValue: ch.oldValue, newValue: ch.newValue, sourceId: ch.sourceId, detectedAt: ch.detectedAt, method: ch.method,
    }));
  });

  server.get<{ Params: { id: string } }>("/api/clients/:id/probes", async (req, reply) => {
    const c = findClient(req.params.id);
    if (!c) return reply.code(404).send({ error: "unknown client" });
    return app.store.listProbes({ clientId: c.client.id, limit: 100 }).map((p) => ({
      id: p.id, agentId: p.agentId, purpose: p.purpose, lang: p.lang, question: p.question, answer: p.answer, askedAt: p.askedAt, durationMs: p.durationMs,
      verdict: p.verdict, confidence: p.confidence, judgeMethod: p.judgeMethod, judgeReason: p.judgeReason, error: p.error, screenshot: p.screenshot ? basename(p.screenshot) : null,
    }));
  });

  server.get<{ Params: { id: string; file: string } }>("/screenshots/:id/:file", async (req, reply) => {
    const c = findClient(req.params.id);
    if (!c || !/^[\w.-]+\.png$/.test(req.params.file)) return reply.code(404).send();
    const dir = Runner.screenshotDir(app.settings.data_dir, c.client.id);
    const path = resolve(dir, req.params.file);
    const rel = relative(dir, path);
    if (rel.startsWith("..") || isAbsolute(rel) || !existsSync(path)) return reply.code(404).send();
    return reply.type("image/png").send(readFileSync(path));
  });

  return server;
}

export async function startDashboard(app: App, env: NodeJS.ProcessEnv = process.env): Promise<{ url: string; close: () => Promise<void> }> {
  const { host, port, token_env } = app.settings.dashboard;
  const token = token_env ? env[token_env] : undefined;
  if (!LOOPBACK.has(host) && !token) {
    throw new Error(`the dashboard listens on ${host}, which other machines can reach: set dashboard.token_env and put a long random token in that environment variable`);
  }
  if (token_env && !token) throw new Error(`dashboard.token_env is ${token_env}, but that environment variable is empty`);
  const server = await buildDashboard(app, { token });
  await server.listen({ host, port });
  return {
    url: `http://${host.includes(":") ? `[${host}]` : host}:${port}/${token ? " (open with ?token=… once)" : ""}`,
    close: () => server.close(),
  };
}
