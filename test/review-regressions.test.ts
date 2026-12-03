/** Regression tests for the Phase 1–2 code review findings (see DECISIONS.md D10). */
import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { detectChanges, factKeyOf, recordFacts } from "../src/detect/diff.ts";
import { parseAmount } from "../src/normalise/values.ts";
import { parseClientConfig, ConfigError } from "../src/config.ts";
import { judgeRules } from "../src/judge/judge.ts";
import { isExplicitlyPrivate } from "../src/net.ts";
import { Fetcher } from "../src/watch/fetch.ts";
import type { SourceConfig } from "../src/config.ts";

const row = (day: string, hours: string) => ({ entity: day, context: "Openingstijden", text: `${day} | ${hours}` });

describe("weekday rows", () => {
  it("are separate facts", () => {
    expect(factKeyOf(row("Maandag", "09:00 - 17:00"))).not.toBe(factKeyOf(row("Dinsdag", "09:00 - 17:00")));
    const facts = recordFacts([row("Maandag", "09:00 - 17:00"), row("Dinsdag", "09:00 - 17:00")]);
    expect(new Set(facts.map((f) => f.factKey)).size).toBe(2);
  });

  it("pair by day, even when two days swap between open and closed", () => {
    const old = [row("Zaterdag", "09:00 - 17:00"), row("Zondag", "Gesloten")];
    const neu = [row("Zaterdag", "Gesloten"), row("Zondag", "10:00 - 14:00")];
    const changes = detectChanges(old, neu);
    const sat = changes.find((c) => c.oldText?.startsWith("Zaterdag"));
    expect(sat?.newText).toMatch(/^Zaterdag/);
    const sun = changes.find((c) => c.oldText?.startsWith("Zondag"));
    expect(sun?.newText).toMatch(/^Zondag/);
  });
});

describe("amounts", () => {
  it("reads a Dutch thousands dot without decimals", () => {
    expect(parseAmount("1.250")).toBe(1250);
    expect(parseAmount("1.250,-")).toBe(1250);
    expect(parseAmount("24.50")).toBe(24.5);
  });
});

describe("secret scanner", () => {
  const yaml = (extra: string) => `client: { id: c, name: C }
agents:
  - { id: a, type: http, url: "${extra}", answer_path: a, authorized: true, owner_contact: o@c.test, headers: HEADERS }
`;
  it("refuses key-like header names and credentials in URL query strings", () => {
    expect(() => parseClientConfig(yaml("https://c.example/api").replace("HEADERS", '{ "Ocp-Apim-Subscription-Key": "abc123" }'), "c.yaml")).toThrow(ConfigError);
    expect(() => parseClientConfig(yaml("https://c.example/api?api_key=abc123").replace("HEADERS", "{}"), "c.yaml")).toThrow(ConfigError);
    expect(() => parseClientConfig(yaml("https://c.example/api?lang=nl").replace("HEADERS", "{}"), "c.yaml")).not.toThrow();
  });
});

describe("spot checks of text-only facts", () => {
  it("can be judged by the rules", () => {
    const r = judgeRules({ type: "spot", entity: "honden", attribute: "text", oldText: null, newText: "Honden zijn welkom op het terras.", oldKeys: [], newKeys: ["text:honden zijn welkom op het terras"], question: "Mag mijn hond mee?", answer: "Ja hoor, honden zijn welkom op het terras." });
    expect(r.verdict).toBe("UP_TO_DATE");
  });
});

describe("private hosts", () => {
  it("are decided by name, without DNS", () => {
    expect(isExplicitlyPrivate("127.0.0.1")).toBe(true);
    expect(isExplicitlyPrivate("bakkerij.test")).toBe(true);
    expect(isExplicitlyPrivate("does-not-resolve.invalid")).toBe(false);
    expect(isExplicitlyPrivate("example.com")).toBe(false);
  });
});

describe("robots.txt redirects", () => {
  it("are not followed off the site", async () => {
    let offsiteHits = 0;
    const other = createServer((_req, res) => {
      offsiteHits++;
      res.end("User-agent: *\nAllow: /\n");
    });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    const otherPort = (other.address() as AddressInfo).port;
    const site = createServer((req, res) => {
      if (req.url === "/robots.txt") {
        res.statusCode = 301;
        res.setHeader("location", `http://localhost:${otherPort}/robots.txt`);
        return res.end();
      }
      res.end("<main><p>Hallo €1</p></main>");
    });
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/page`;
    const f = new Fetcher({ userAgent: "Afterimage/1.0 (+test)" });
    const source = { id: "s", type: "html", url, authorized: true, owner_contact: "o@x.test", render: "fetch", ignore_selectors: [], check_every_ms: 1000 } as unknown as SourceConfig;
    await expect(f.fetch(source)).rejects.toThrow(/robots\.txt/);
    expect(offsiteHits).toBe(0);
    site.close();
    other.close();
  });
});
