import { describe, expect, it } from "vitest";
import { Store } from "../src/store/store.ts";
import { parseClientConfig } from "../src/config.ts";
import { Runner } from "../src/runner.ts";
import type { FetchResult } from "../src/watch/fetch.ts";

const client = parseClientConfig(
  `client: { id: zoet, name: Bakkerij Zoet, timezone: Europe/Amsterdam, languages: [nl] }
sources:
  - { id: prijzen, type: html, url: "http://zoet.test/p", authorized: true, owner_contact: o@zoet.test, check_every: 1h, render: fetch }
agents:
  - { id: bot, type: openai, base_url: "http://zoet.test/v1", model: m, authorized: true, owner_contact: o@zoet.test }
schedule: { reprobe_stale_every: 2h, spot_checks: { every: 7d, facts: 1 } }
probing: { questions_per_change: 2, min_seconds_between_questions: 1, max_questions_per_agent_per_day: 50 }
alerts: { daily_summary: { at: "08:00" } }
`,
  "zoet.yaml",
);

const page = (price: string) => `<main><h3>Grote taart</h3><p>${price}</p></main>`;

function setup() {
  const store = Store.open(":memory:");
  let now = Date.UTC(2026, 11, 3, 5, 0); // 06:00 in Amsterdam
  let html = page("€24,00");
  let botSays = "Die kost €24,00.";
  const fetches: number[] = [];
  const logs: string[] = [];
  const runner = new Runner({
    settings: { data_dir: "/nonexistent", ollama: { base_url: "", enabled: false, timeout: 1, models: { extraction: "", questions: "", judge: "" } } },
    clients: [client],
    store,
    fetcher: { async fetch(): Promise<FetchResult> { fetches.push(now); return { body: html, contentType: "text/html", render: "fetch", finalUrl: "http://zoet.test/p" }; } },
    llm: undefined,
    proberFor: () => ({ ask: async () => ({ status: "answered", answer: botSays, reason: "", latencyMs: 1, screenshot: null }) }),
    transports: { env: {}, log: (l) => logs.push(l), sleep: async () => undefined },
    now: () => now,
    log: (l) => logs.push(l),
  });
  return {
    store, runner, fetches, logs,
    set: (p: string) => (html = page(p)),
    bot: (a: string) => (botSays = a),
    advance: (ms: number) => (now += ms),
  };
}

describe("scheduler", () => {
  it("takes a baseline, then on a change asks the agent and alerts once; re-probes until fixed", async () => {
    const t = setup();
    await t.runner.tick();
    expect(t.fetches).toHaveLength(1);
    t.advance(30 * 60_000);
    await t.runner.tick();
    expect(t.fetches).toHaveLength(1); // not due yet

    t.set("€27,00");
    t.advance(31 * 60_000);
    const [r] = await t.runner.tick();
    expect(r!.changes).toBe(1);
    expect(r!.events.map((e) => e.kind)).toEqual(["stale_opened"]);
    expect(t.logs.filter((l) => l.includes("STALE:"))).toHaveLength(1);

    t.advance(2_000);
    await t.runner.tick(); // second question, same episode: no new alert
    expect(t.logs.filter((l) => l.includes("STALE:"))).toHaveLength(1);

    t.bot("Die kost nu €27,00.");
    t.advance(2 * 3_600_000);
    await t.runner.tick();
    expect(t.logs.some((l) => l.includes("Fixed:"))).toBe(true);
    expect(t.store.listEpisodes({ open: false })).toHaveLength(1);
  });

  it("catches up after downtime: overdue sources are checked once, the summary is sent once", async () => {
    const t = setup();
    await t.runner.tick();
    t.advance(3 * 86_400_000 + 3 * 3_600_000); // back at 09:00, three days later
    await t.runner.tick();
    expect(t.fetches).toHaveLength(2);
    expect(t.logs.filter((l) => l.includes("Daily summary")).length).toBe(1);
    t.advance(60_000);
    await t.runner.tick();
    expect(t.logs.filter((l) => l.includes("Daily summary")).length).toBe(1);
    expect(t.fetches).toHaveLength(2);
  });

  it("backs off a failing source and alerts after three failures in a row", async () => {
    const t = setup();
    const store = t.store;
    let calls = 0;
    let clock = Date.UTC(2026, 11, 3, 5);
    const failing = new Runner({
      settings: { data_dir: "/nonexistent", ollama: { base_url: "", enabled: false, timeout: 1, models: { extraction: "", questions: "", judge: "" } } },
      clients: [client], store, llm: undefined,
      fetcher: { async fetch(): Promise<FetchResult> { calls++; throw new Error("HTTP 503"); } },
      proberFor: () => ({ ask: async () => ({ status: "error", answer: null, reason: "", latencyMs: 0, screenshot: null }) }),
      transports: { env: {}, log: (l) => t.logs.push(l), sleep: async () => undefined },
      now: () => clock,
      log: (l) => t.logs.push(l),
    });
    for (let i = 0; i < 4; i++) {
      await failing.tick();
      clock += 3_600_000;
    }
    expect(calls).toBe(4);
    expect(t.logs.filter((l) => l.includes("cannot be read"))).toHaveLength(1);
  });
});
