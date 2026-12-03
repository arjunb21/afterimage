import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store/store.ts";
import { parseClientConfig } from "../src/config.ts";
import { buildDashboard, startDashboard } from "../src/dashboard/server.ts";
import type { App } from "../src/app.ts";

const client = parseClientConfig(
  `client: { id: zoet, name: Bakkerij Zoet, timezone: Europe/Amsterdam, languages: [nl] }
sources:
  - { id: prijzen, type: html, url: "http://zoet.test/p", authorized: true, owner_contact: o@zoet.test }
agents:
  - { id: bot, type: openai, base_url: "http://zoet.test/v1", model: m, authorized: true, owner_contact: o@zoet.test }
`,
  "zoet.yaml",
);

function fakeApp(host = "127.0.0.1", tokenEnv = "") {
  const dataDir = mkdtempSync(join(tmpdir(), "afterimage-dash-"));
  mkdirSync(join(dataDir, "screenshots", "zoet"), { recursive: true });
  writeFileSync(join(dataDir, "screenshots", "zoet", "7.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFileSync(join(dataDir, "secret.png"), "nope");
  const store = Store.open(":memory:");
  return {
    settings: { data_dir: dataDir, dashboard: { host, port: 0, token_env: tokenEnv } },
    clients: [client],
    store,
    modelWarnings: [],
  } as unknown as App;
}

describe("dashboard server", () => {
  it("serves the page, script, styles, favicon and fonts with a strict CSP", async () => {
    const s = await buildDashboard(fakeApp());
    for (const [path, type] of [
      ["/", "text/html"],
      ["/app.js", "text/javascript"],
      ["/style.css", "text/css"],
      ["/favicon.svg", "image/svg+xml"],
      ["/fonts/archivo-latin.woff2", "font/woff2"],
      ["/fonts/archivo-latin-ext.woff2", "font/woff2"],
    ] as const) {
      const r = await s.inject({ url: path });
      expect(r.statusCode, path).toBe(200);
      expect(r.headers["content-type"], path).toContain(type);
      expect(r.headers["content-security-policy"]).toContain("script-src 'self'");
      expect(r.headers["content-security-policy"]).not.toContain("unsafe-inline");
    }
    expect((await s.inject({ url: "/fonts/../server.ts" })).statusCode).toBe(404);
  });

  it("without a token, answers only requests addressed to a loopback name (no DNS rebinding)", async () => {
    const s = await buildDashboard(fakeApp());
    for (const host of ["127.0.0.1:4300", "localhost:4300", "[::1]:4300", "localhost"]) {
      expect((await s.inject({ url: "/api/overview", headers: { host } })).statusCode, host).toBe(200);
    }
    for (const host of ["evil.example:4300", "127.0.0.1.evil.example", "localhost.evil.example:4300"]) {
      expect((await s.inject({ url: "/api/overview", headers: { host } })).statusCode, host).toBe(421);
    }
  });

  it("is read-only", async () => {
    const s = await buildDashboard(fakeApp());
    expect((await s.inject({ method: "POST", url: "/api/overview" })).statusCode).toBe(405);
    expect((await s.inject({ method: "DELETE", url: "/api/clients/zoet/episodes" })).statusCode).toBe(405);
  });

  it("returns the overview and per-client lists, 404 for unknown clients", async () => {
    const s = await buildDashboard(fakeApp());
    const ov = (await s.inject({ url: "/api/overview" })).json();
    expect(ov.clients[0]).toMatchObject({ id: "zoet", name: "Bakkerij Zoet", openEpisodes: 0 });
    expect((await s.inject({ url: "/api/clients/zoet/episodes" })).json()).toEqual([]);
    expect((await s.inject({ url: "/api/clients/nobody/probes" })).statusCode).toBe(404);
  });

  it("serves screenshots only from the client's screenshot folder", async () => {
    const s = await buildDashboard(fakeApp());
    expect((await s.inject({ url: "/screenshots/zoet/7.png" })).statusCode).toBe(200);
    expect((await s.inject({ url: "/screenshots/zoet/..%2F..%2Fsecret.png" })).statusCode).toBe(404);
    expect((await s.inject({ url: "/screenshots/zoet/7.jpg" })).statusCode).toBe(404);
  });

  it("requires the token when one is set, and moves a query token into a cookie", async () => {
    const s = await buildDashboard(fakeApp(), { token: "a-long-random-token" });
    expect((await s.inject({ url: "/api/overview" })).statusCode).toBe(401);
    expect((await s.inject({ url: "/api/overview", headers: { authorization: "Bearer wrong" } })).statusCode).toBe(401);
    expect((await s.inject({ url: "/api/overview", headers: { authorization: "Bearer a-long-random-token" } })).statusCode).toBe(200);
    const r = await s.inject({ url: "/?token=a-long-random-token" });
    expect(r.statusCode).toBe(302);
    expect(r.headers["set-cookie"]).toContain("HttpOnly");
    expect(r.headers.location).toBe("/");
  });

  it("accepts any valid credential: behind a Basic-auth proxy, and with a fresh token over a stale cookie", async () => {
    const s = await buildDashboard(fakeApp(), { token: "a-long-random-token" });
    const viaProxy = await s.inject({ url: "/api/overview", headers: { authorization: "Basic dXNlcjpwYXNz", cookie: "afterimage_token=a-long-random-token" } });
    expect(viaProxy.statusCode).toBe(200);
    const rotated = await s.inject({ url: "/?token=a-long-random-token", headers: { cookie: "afterimage_token=old-token" } });
    expect(rotated.statusCode).toBe(302);
    expect(rotated.headers["set-cookie"]).toContain("afterimage_token=a-long-random-token");
  });

  it("answers malformed credentials with 401, not a server error", async () => {
    const s = await buildDashboard(fakeApp(), { token: "a-long-random-token" });
    expect((await s.inject({ url: "/api/overview?token=a&token=b" })).statusCode).toBe(401);
    expect((await s.inject({ url: "/api/overview", headers: { cookie: "afterimage_token=%E0%A4%A" } })).statusCode).toBe(401);
  });

  it("refuses to listen on a non-loopback address without a token", async () => {
    await expect(startDashboard(fakeApp("0.0.0.0"), {})).rejects.toThrow(/token/);
    await expect(startDashboard(fakeApp("127.0.0.1", "DASH_TOKEN"), {})).rejects.toThrow(/empty/);
  });
});
