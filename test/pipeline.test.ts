import { describe, expect, it } from "vitest";
import { Store, type ChangeInput } from "../src/store/store.ts";
import { parseClientConfig, type AgentConfig } from "../src/config.ts";
import { enqueueChange, enqueueReprobes, enqueueSpotChecks, runQueue, type PipelineContext } from "../src/probe/pipeline.ts";
import type { ProbeResult, Prober } from "../src/probe/probers.ts";

const yaml = `client: { id: zoet, name: Bakkerij Zoet, languages: [nl, en] }
sources:
  - { id: prijzen, type: html, url: "http://zoet.test/prijzen", authorized: true, owner_contact: o@zoet.test, check_every: 1m }
  - { id: uren, type: html, url: "http://zoet.test/uren", authorized: true, owner_contact: o@zoet.test, check_every: 1m }
agents:
  - { id: bot, type: openai, base_url: "http://zoet.test/v1", model: m, authorized: true, owner_contact: o@zoet.test }
  - { id: faq, type: http, url: "http://zoet.test/faq", answer_path: a, authorized: true, owner_contact: o@zoet.test, languages: [nl], covers: [prijzen] }
  - { id: hours-only, type: http, url: "http://zoet.test/h", answer_path: a, authorized: true, owner_contact: o@zoet.test, covers: [uren] }
  - { id: off, type: http, url: "http://zoet.test/off", answer_path: a, authorized: true, owner_contact: o@zoet.test, enabled: false }
schedule: { reprobe_stale_every: 1h, spot_checks: { every: 1d, facts: 2 } }
probing: { questions_per_change: 4, min_seconds_between_questions: 20, max_questions_per_agent_per_day: 6 }
`;
const client = parseClientConfig(yaml, "zoet.yaml");

const change: ChangeInput = {
  clientId: "zoet", sourceId: "prijzen", type: "updated", entity: "Grote taart", attribute: "price",
  oldText: "Grote taart €24,00", newText: "Grote taart €27,00", oldValue: "€24.00", newValue: "€27.00",
  oldKeys: ["money:24.00"], newKeys: ["money:27.00"], factKey: "grote taart", meaningful: true, reason: "a value changed",
  method: "rules", detectedAt: 1_000, previousFetchAt: 500, snapshotId: null,
};

type Answerer = (q: string, agent: AgentConfig) => Partial<ProbeResult> | string;

function setup(answer: Answerer) {
  const store = Store.open(":memory:");
  let now = 10_000;
  const asked: { agent: string; q: string }[] = [];
  const ctx: PipelineContext = {
    store, llm: undefined, questionModel: "", judgeModel: "", now: () => now,
    proberFor: (agent): Prober => ({
      async ask(q) {
        asked.push({ agent: agent.id, q });
        const a = answer(q, agent);
        return typeof a === "string"
          ? { status: "answered", answer: a, reason: "", latencyMs: 5, screenshot: null }
          : { status: "answered", answer: null, reason: "", latencyMs: 5, screenshot: null, ...a };
      },
    }),
  };
  const saved = store.saveChange(change);
  return { store, ctx, asked, change: { ...change, id: saved }, tick: (ms: number) => (now += ms), at: () => now };
}

describe("queueing questions for a change", () => {
  it("asks every enabled agent that covers the source, in its own languages, and generates the questions once", async () => {
    const t = setup(() => "€27");
    const n = await enqueueChange(t.ctx, client, t.change);
    const q = t.store.queued("zoet");
    expect(t.store.questionsForChange(t.change.id)).toHaveLength(4);
    expect(q.filter((x) => x.agentId === "bot")).toHaveLength(4);
    expect(q.filter((x) => x.agentId === "faq")).toHaveLength(2); // Dutch only
    expect(q.some((x) => x.agentId === "hours-only" || x.agentId === "off")).toBe(false);
    expect(n).toBe(6);
    await enqueueChange(t.ctx, client, t.change);
    expect(t.store.questionsForChange(t.change.id)).toHaveLength(4);
    expect(t.store.queued("zoet")).toHaveLength(6);
  });
});

describe("running the queue", () => {
  it("asks at most one question per agent per interval", async () => {
    const t = setup(() => "De grote taart kost €27,00.");
    await enqueueChange(t.ctx, client, t.change);
    await runQueue(t.ctx, client);
    expect(t.asked.map((a) => a.agent).sort()).toEqual(["bot", "faq"]);
    await runQueue(t.ctx, client);
    expect(t.asked).toHaveLength(2);
    t.tick(20_000);
    await runQueue(t.ctx, client);
    expect(t.asked).toHaveLength(4);
  });

  it("stores the evidence and opens a stale episode once", async () => {
    const t = setup(() => "Die kost €24,00.");
    await enqueueChange(t.ctx, client, t.change);
    const e1 = await runQueue(t.ctx, client);
    expect(e1.filter((e) => e.kind === "stale_opened").map((e) => e.agentId).sort()).toEqual(["bot", "faq"]);
    t.tick(20_000);
    const e2 = await runQueue(t.ctx, client);
    expect(e2.filter((e) => e.kind === "stale_opened")).toEqual([]);
    const probes = t.store.listProbes({ clientId: "zoet", agentId: "bot" });
    expect(probes[0]).toMatchObject({ verdict: "STALE", answer: "Die kost €24,00.", purpose: "change", judgeMethod: "rules" });
    expect(t.store.listEpisodes({ open: true })).toHaveLength(2);
  });

  it("re-probes a stale agent until it is fixed, and records how long it was stale", async () => {
    let fixed = false;
    const t = setup(() => (fixed ? "Nu €27,00." : "€24,00"));
    await enqueueChange(t.ctx, client, t.change);
    await runQueue(t.ctx, client);
    expect(await enqueueReprobes(t.ctx, client)).toBe(0); // not due yet
    t.tick(3_600_000);
    // The rest of the change questions go first; then re-probes are queued.
    for (let i = 0; i < 4; i++) {
      await runQueue(t.ctx, client);
      t.tick(20_000);
    }
    t.tick(3_600_000); // every stale answer pushes the next re-probe an hour ahead
    expect(await enqueueReprobes(t.ctx, client)).toBe(2);
    fixed = true;
    const events = await runQueue(t.ctx, client);
    const fixedEvents = events.filter((e) => e.kind === "stale_fixed");
    expect(fixedEvents).toHaveLength(2);
    expect(fixedEvents[0]!.staleMs).toBeGreaterThanOrEqual(3_600_000);
    expect(t.store.listEpisodes({ open: true })).toEqual([]);
  });

  it("does not reopen an episode that a newer change superseded, when an old re-probe is still queued", async () => {
    const t = setup(() => "€24,00");
    await enqueueChange(t.ctx, client, t.change);
    for (let i = 0; i < 4; i++) {
      await runQueue(t.ctx, client);
      t.tick(20_000);
    }
    t.tick(3_600_000);
    expect(await enqueueReprobes(t.ctx, client)).toBeGreaterThan(0); // re-probes of the first change are queued
    // The price changes again before those re-probes run.
    const second = { ...change, oldText: change.newText, newText: "Grote taart €29,00", oldValue: "€27.00", newValue: "€29.00", oldKeys: ["money:27.00"], newKeys: ["money:29.00"], detectedAt: t.at() };
    await enqueueChange(t.ctx, client, { ...second, id: t.store.saveChange(second) });
    const firstEpisodes = () => t.store.listEpisodes({}).filter((e) => e.changeId === t.change.id);
    expect(firstEpisodes().every((e) => e.closeReason === "superseded")).toBe(true);
    for (let i = 0; i < 12; i++) {
      await runQueue(t.ctx, client);
      t.tick(20_000);
    }
    expect(firstEpisodes().every((e) => e.closedAt !== null && e.closeReason === "superseded")).toBe(true);
  });

  it("keeps to the daily limit", async () => {
    const t = setup(() => "€27,00");
    await enqueueChange(t.ctx, client, t.change);
    const change2 = { ...change, entity: "Appeltaart", oldText: "Appeltaart €12,00", newText: "Appeltaart €13,00", oldKeys: ["money:12.00"], newKeys: ["money:13.00"], factKey: "appeltaart" };
    await enqueueChange(t.ctx, client, { ...change2, id: t.store.saveChange(change2) });
    for (let i = 0; i < 12; i++) {
      await runQueue(t.ctx, client);
      t.tick(20_000);
    }
    expect(t.asked.filter((a) => a.agent === "bot")).toHaveLength(6);
    expect(t.store.queued("zoet").filter((q) => q.agentId === "bot")).toHaveLength(2);
  });

  it("stops asking an agent behind a CAPTCHA and reports it once", async () => {
    const t = setup((_q, agent) => (agent.id === "bot" ? { status: "cannot_probe", reason: "the widget shows a CAPTCHA" } : "€27"));
    await enqueueChange(t.ctx, client, t.change);
    const e1 = await runQueue(t.ctx, client);
    expect(e1.filter((e) => e.kind === "cannot_probe")).toHaveLength(1);
    expect(t.store.agentState("zoet", "bot")).toMatchObject({ status: "cannot_probe", statusReason: "the widget shows a CAPTCHA" });
    t.tick(60_000);
    await runQueue(t.ctx, client);
    expect(t.asked.filter((a) => a.agent === "bot")).toHaveLength(1);
    expect(t.store.queued("zoet").filter((q) => q.agentId === "bot")).toHaveLength(4);
  });

  it("backs off after errors and drops a question after 5 failed attempts", async () => {
    const t = setup(() => ({ status: "error", reason: "HTTP 500" }));
    await enqueueChange(t.ctx, client, t.change);
    for (let i = 0; i < 40; i++) {
      await runQueue(t.ctx, client);
      t.tick(3_600_000);
    }
    const faqAsks = t.asked.filter((a) => a.agent === "faq").length;
    expect(faqAsks).toBe(10); // 2 questions × 5 attempts
    expect(t.store.queued("zoet").filter((q) => q.agentId === "faq")).toEqual([]);
    expect(t.store.agentState("zoet", "faq").status).toBe("error");
  });
});

describe("spot checks", () => {
  it("asks about the least recently checked unchanged facts and flags wrong answers", async () => {
    const t = setup(() => "Die kost €99.");
    t.store.syncFacts("zoet", "prijzen", [
      { factKey: "brood", entity: "Brood", attribute: "price", valueText: "Brood €3,20", valueKeys: ["money:3.20"] },
      { factKey: "taart", entity: "Taart", attribute: "price", valueText: "Taart €18,00", valueKeys: ["money:18.00"] },
      { factKey: "koek", entity: "Koek", attribute: "price", valueText: "Koek €1,10", valueKeys: ["money:1.10"] },
    ], 1, null);
    const n = await enqueueSpotChecks(t.ctx, client);
    expect(n).toBeGreaterThan(0);
    const spotFacts = new Set(t.store.queued("zoet").map((q) => q.factId));
    expect(spotFacts.size).toBe(2);
    const events = await runQueue(t.ctx, client);
    expect(events.some((e) => e.kind === "spot_failed")).toBe(true);
    expect(await enqueueSpotChecks(t.ctx, client)).toBe(0); // not due again for a day
  });
});
