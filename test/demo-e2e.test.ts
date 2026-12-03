/**
 * End to end over the demo world: three fictional businesses, nine agents, every source type.
 * Rules only (no Ollama), deterministic agents, a virtual clock for the schedule.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startWorld, type RunningWorld } from "../demo/server.ts";
import { applyScenario, freshState, loadState, saveState, SCENARIOS, syncWidget, type BusinessId } from "../demo/world.ts";
import { parseClientConfig, type ClientConfig } from "../src/config.ts";
import { Store } from "../src/store/store.ts";
import { Fetcher } from "../src/watch/fetch.ts";
import { checkSource } from "../src/watch/check.ts";
import { createProber } from "../src/probe/probers.ts";
import { enqueueChange, enqueueReprobes, runQueue, type PipelineContext, type PipelineEvent } from "../src/probe/pipeline.ts";
import { closeBrowser } from "../src/browser.ts";

const IDS: BusinessId[] = ["zoet", "spaak", "linde"];
const PORTS: Record<BusinessId, string> = { zoet: "4401", spaak: "4402", linde: "4403" };

let world: RunningWorld;
let stateFile: string;
let clients: ClientConfig[];
const store = Store.open(":memory:");
let now = Date.UTC(2026, 11, 7, 9, 0);
const shots = mkdtempSync(join(tmpdir(), "afterimage-e2e-shots-"));
const fetcher = new Fetcher({ userAgent: "Afterimage-test" });

function ctxFor(_client: ClientConfig): PipelineContext {
  return {
    store,
    llm: undefined,
    questionModel: "",
    judgeModel: "",
    now: () => now,
    proberFor: (a) => createProber(a, { userAgent: "Afterimage-test", env: {}, screenshotDir: shots, fetcher }),
  };
}

async function checkAll(): Promise<number> {
  let changes = 0;
  for (const c of clients) {
    for (const s of c.sources) {
      const r = await checkSource({ store, fetcher, llm: undefined, extractionModel: "", now: () => now }, c, s);
      expect(r.status, `${c.client.id}/${s.id}: ${r.error ?? ""}`).not.toBe("error");
      changes += r.changes.length;
    }
    for (const ch of store.pendingChanges(c.client.id)) {
      await enqueueChange(ctxFor(c), c, ch);
      store.markChangeQueued(ch.id, now);
    }
  }
  return changes;
}

async function drain(): Promise<PipelineEvent[]> {
  const events: PipelineEvent[] = [];
  for (let round = 0; round < 60; round++) {
    let left = 0;
    for (const c of clients) {
      events.push(...(await runQueue(ctxFor(c), c)));
      left += store.queued(c.client.id).length;
    }
    if (!left) break;
    now += 5_000; // past the 2 s between questions
  }
  return events;
}

const openFor = (client: string, agent: string) => store.listEpisodes({ clientId: client, open: true }).filter((e) => e.agentId === agent);

beforeAll(async () => {
  stateFile = join(mkdtempSync(join(tmpdir(), "afterimage-world-")), "world.json");
  saveState(freshState(0), stateFile);
  world = await startWorld({ stateFile, ports: { zoet: 0, spaak: 0, linde: 0 } });
  clients = IDS.map((id) => {
    const port = new URL(world.urls[id]).port;
    const yaml = readFileSync(join(import.meta.dirname, "..", "demo", "clients", `${id}.yaml`), "utf8").replaceAll(`127.0.0.1:${PORTS[id]}`, `127.0.0.1:${port}`);
    return parseClientConfig(yaml, `${id}.yaml`);
  });
}, 60_000);

afterAll(async () => {
  await closeBrowser();
  await world?.close();
  store.close();
});

describe("demo world end to end", () => {
  it("takes a baseline of every source type, including the JavaScript price list", async () => {
    expect(await checkAll()).toBe(0);
    const zoet = clients.find((c) => c.client.id === "zoet")!;
    expect(store.sourceState("zoet", "prijzen")?.lastRender).toBe("browser");
    expect(store.currentFacts(zoet.client.id, "prijzen").some((f) => /slagroomtaart groot/i.test(f.valueText) && /22/.test(f.valueText))).toBe(true);
  }, 120_000);

  it("finds every scenario's change, and only the agents that did not learn it are stale", async () => {
    const s = loadState(stateFile);
    for (const sc of SCENARIOS) applyScenario(s, sc.id);
    saveState(s, stateFile);
    now += 2 * 60_000;
    expect(await checkAll()).toBe(SCENARIOS.length);

    const events = await drain();
    for (const id of IDS) {
      expect(openFor(id, "widget").length, `${id} widget`).toBeGreaterThan(0);
      expect(openFor(id, "faq").length, `${id} faq`).toBeGreaterThan(0);
      expect(openFor(id, "assistant"), `${id} assistant`).toEqual([]);
    }
    // One stale alert per agent and change; every change reached both stale agents.
    const opened = events.filter((e) => e.kind === "stale_opened");
    expect(new Set(opened.map((e) => `${e.clientId}:${e.agentId}:${e.changeId}`)).size).toBe(opened.length);
    expect(opened).toHaveLength(SCENARIOS.length * 2);
    // Widget answers come with a screenshot as evidence.
    const widgetProbe = store.listProbes({ clientId: "spaak", agentId: "widget", limit: 1 })[0]!;
    expect(widgetProbe.screenshot).toMatch(/\.png$/);
  }, 300_000);

  it("after the weekly sync the widgets are fixed on re-probe, with the time stale recorded; the FAQs stay stale", async () => {
    const s = loadState(stateFile);
    for (const id of IDS) syncWidget(s, id, now);
    saveState(s, stateFile);
    now += 6 * 60_000; // past reprobe_stale_every (5m)
    for (const c of clients) await enqueueReprobes(ctxFor(c), c);
    const events = await drain();

    const fixed = events.filter((e) => e.kind === "stale_fixed");
    expect(new Set(fixed.map((e) => e.agentId))).toEqual(new Set(["widget"]));
    expect(fixed).toHaveLength(SCENARIOS.length);
    for (const e of fixed) expect(e.staleMs).toBeGreaterThan(6 * 60_000);
    for (const id of IDS) {
      expect(openFor(id, "widget"), `${id} widget`).toEqual([]);
      expect(openFor(id, "faq").length, `${id} faq`).toBeGreaterThan(0);
    }
  }, 300_000);
});
