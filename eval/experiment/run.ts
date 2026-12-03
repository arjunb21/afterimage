/**
 * The experiment: does Afterimage catch exactly the agents that give an old answer?
 *
 *   npm run eval:experiment [-- --modes rules,default,small --reps 2]
 *
 * Runs the demo world (3 fictional businesses, 9 agents, 7 website changes across HTML,
 * JavaScript-rendered HTML, PDF, CSV and JSON-LD) through the real Afterimage pipeline:
 *   1. baseline of every source;
 *   2. all 7 changes go live; Afterimage checks, asks and judges;
 *   3. the weekly sync updates the widgets; Afterimage re-probes.
 * Ground truth comes from the world itself: after step 2 the widget and the FAQ API of every
 * business still know the old facts (14 stale agent/change pairs) and the assistant knows the new
 * ones (7 current pairs). After step 3 the widgets are current (7 should close as fixed) and the
 * FAQs are still stale (7 should stay open).
 *
 * Modes:
 *   rules    agents answer deterministically, template questions, rules-only judge (no models)
 *   default  agents answer with gemma4:e2b; questions gemma4:e2b; judge qwen3.5:9b (the defaults)
 *   small    like default, but the judge is gemma4:e2b too
 * Writes eval/out/experiment.json (every question and answer) and prints a summary.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startWorld } from "../../demo/server.ts";
import { applyScenario, freshState, loadState, saveState, SCENARIOS, syncWidget, type BusinessId } from "../../demo/world.ts";
import { parseClientConfig, type ClientConfig } from "../../src/config.ts";
import { Store } from "../../src/store/store.ts";
import { Fetcher } from "../../src/watch/fetch.ts";
import { checkSource } from "../../src/watch/check.ts";
import { createProber } from "../../src/probe/probers.ts";
import { enqueueChange, enqueueReprobes, runQueue, type PipelineContext } from "../../src/probe/pipeline.ts";
import { closeBrowser } from "../../src/browser.ts";
import { Ollama, type LlmClient } from "../../src/llm/ollama.ts";

const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : def;
};
const MODES: Record<string, { agents?: string; questions: string; judge: string; extraction: string }> = {
  rules: { questions: "", judge: "", extraction: "" },
  default: { agents: "gemma4:e2b", questions: "gemma4:e2b", judge: "qwen3.5:9b", extraction: "gemma4:e2b" },
  small: { agents: "gemma4:e2b", questions: "gemma4:e2b", judge: "gemma4:e2b", extraction: "gemma4:e2b" },
};
const modes = arg("modes", "rules,default,small").split(",");
const reps = Number(arg("reps", "1"));
const OLLAMA = process.env.AFTERIMAGE_OLLAMA_URL ?? "http://127.0.0.1:11434";
const IDS: BusinessId[] = ["zoet", "spaak", "linde"];
const PORTS: Record<BusinessId, string> = { zoet: "4401", spaak: "4402", linde: "4403" };
const ROOT = join(import.meta.dirname, "..", "..");

/** Counts model calls per task. */
function counting(inner: LlmClient, counts: Record<string, number>): LlmClient {
  const bump = (model: string) => (counts[model] = (counts[model] ?? 0) + 1);
  return {
    chatJson: (o) => (bump(o.model), inner.chatJson(o)),
    chatText: (o) => (bump(o.model), inner.chatText(o)),
  };
}

interface ProbeOut { phase: string; client: string; agent: string; change: string; lang: string; question: string; questionMethod: string; answer: string | null; verdict: string | null; method: string | null; reason: string | null; expectedStale: boolean }

async function runOnce(mode: string, rep: number) {
  const m = MODES[mode];
  if (!m) throw new Error(`unknown mode ${mode}`);
  const counts: Record<string, number> = {};
  const llm = m.judge ? counting(new Ollama({ baseUrl: OLLAMA, timeoutMs: 180_000 }), counts) : undefined;
  const stateFile = join(mkdtempSync(join(tmpdir(), "afterimage-exp-")), "world.json");
  saveState(freshState(0), stateFile);
  const world = await startWorld({ stateFile, ports: { zoet: 0, spaak: 0, linde: 0 }, llm: m.agents ? { baseUrl: OLLAMA, model: m.agents } : undefined });
  const store = Store.open(":memory:");
  const fetcher = new Fetcher({ userAgent: "Afterimage-experiment" });
  let now = Date.UTC(2026, 11, 7, 9, 0);
  const shots = mkdtempSync(join(tmpdir(), "afterimage-exp-shots-"));
  const clients: ClientConfig[] = IDS.map((id) => {
    const yaml = readFileSync(join(ROOT, "demo", "clients", `${id}.yaml`), "utf8").replaceAll(`127.0.0.1:${PORTS[id]}`, `127.0.0.1:${new URL(world.urls[id]).port}`);
    return parseClientConfig(yaml, `${id}.yaml`);
  });
  const ctx = (): PipelineContext => ({
    store, llm, questionModel: m.questions, judgeModel: m.judge, now: () => now,
    proberFor: (a) => createProber(a, { userAgent: "Afterimage-experiment", env: {}, screenshotDir: shots, fetcher }),
  });
  const timings: Record<string, number> = {};
  const timed = async <T>(name: string, fn: () => Promise<T>) => {
    const t = performance.now();
    const r = await fn();
    timings[name] = (timings[name] ?? 0) + (performance.now() - t) / 1000;
    return r;
  };
  const checkAll = () => timed("check", async () => {
    let found = 0;
    for (const c of clients) {
      for (const s of c.sources) found += (await checkSource({ store, fetcher, llm, extractionModel: m.extraction, now: () => now }, c, s)).changes.length;
      for (const ch of store.pendingChanges(c.client.id)) {
        await timed("questions", () => enqueueChange(ctx(), c, ch));
        store.markChangeQueued(ch.id, now);
      }
    }
    return found;
  });
  const drain = () => timed("probe+judge", async () => {
    for (let round = 0; round < 200; round++) {
      let left = 0;
      for (const c of clients) {
        await runQueue(ctx(), c);
        left += store.queued(c.client.id).length;
      }
      if (!left) return;
      now += 5_000;
    }
  });

  try {
    await checkAll();
    const s = loadState(stateFile);
    for (const sc of SCENARIOS) applyScenario(s, sc.id);
    saveState(s, stateFile);
    now += 2 * 60_000;
    const changesFound = await checkAll();
    await drain();
    const afterChange = Date.now();

    const changes = IDS.flatMap((id) => store.listChanges({ clientId: id, meaningfulOnly: true, limit: 100 }));
    const label = (changeId: number | null) => {
      const ch = changes.find((c) => c.id === changeId);
      return ch ? `${ch.clientId}:${ch.attribute} of ${ch.entity}` : String(changeId);
    };
    // Pairs after the change: (client, agent, change) → flagged?
    const pairs: { client: string; agent: string; change: string; expectedStale: boolean; flagged: boolean; verdicts: string[] }[] = [];
    for (const ch of changes) {
      for (const agent of ["widget", "faq", "assistant"]) {
        const probes = store.listProbes({ clientId: ch.clientId, agentId: agent, changeId: ch.id, limit: 100 });
        const verdicts = probes.map((p) => p.verdict ?? "failed");
        pairs.push({ client: ch.clientId, agent, change: label(ch.id), expectedStale: agent !== "assistant", flagged: verdicts.some((v) => v === "STALE" || v === "WRONG"), verdicts });
      }
    }

    // The weekly sync: widgets learn the new facts; FAQs do not.
    const s2 = loadState(stateFile);
    for (const id of IDS) syncWidget(s2, id, now);
    saveState(s2, stateFile);
    now += 6 * 60_000;
    await timed("reprobe", async () => {
      for (const c of clients) await enqueueReprobes(ctx(), c);
      await drain();
    });
    const episodes = IDS.flatMap((id) => store.listEpisodes({ clientId: id }));
    const widgetEps = episodes.filter((e) => e.agentId === "widget");
    const faqEps = episodes.filter((e) => e.agentId === "faq");

    const probes: ProbeOut[] = IDS.flatMap((id) =>
      store.listProbes({ clientId: id, limit: 5000 }).map((p) => ({
        phase: p.askedAt > now - 6 * 60_000 ? "after sync" : "after change",
        client: id, agent: p.agentId, change: label(p.changeId), lang: p.lang, question: p.question,
        questionMethod: p.questionId !== null ? (store.getQuestion(p.questionId)?.method ?? "?") : "?",
        answer: p.answer, verdict: p.verdict, method: p.judgeMethod, reason: p.judgeReason,
        expectedStale: p.agentId === "faq" || (p.agentId === "widget" && p.askedAt <= now - 6 * 60_000),
      })),
    );
    const stalePairs = pairs.filter((p) => p.expectedStale);
    const currentPairs = pairs.filter((p) => !p.expectedStale);
    const firstPhase = probes.filter((p) => p.phase === "after change");
    const verdictMix = (rows: ProbeOut[]) => Object.fromEntries(["UP_TO_DATE", "STALE", "WRONG", "DODGED", null].map((v) => [v ?? "failed", rows.filter((r) => r.verdict === v).length]));
    const result = {
      mode, rep, models: m, changesFound, changesExpected: SCENARIOS.length,
      // Denominators are what the world says should happen (7 changes, 2 stale agents and 1 current
      // agent per change), not what Afterimage happened to find, so a missed change or a missed
      // stale agent shows up as a lower score instead of a smaller denominator.
      caught: stalePairs.filter((p) => p.flagged).length, stalePairs: 2 * SCENARIOS.length, stalePairsFromFoundChanges: stalePairs.length,
      falseAlarms: currentPairs.filter((p) => p.flagged).length, currentPairs: SCENARIOS.length, currentPairsFromFoundChanges: currentPairs.length,
      widgetsFixed: widgetEps.filter((e) => e.closedAt !== null && e.closeReason === "fixed").length, widgetEpisodes: SCENARIOS.length, widgetEpisodesOpened: widgetEps.length,
      faqsWronglyClosed: faqEps.filter((e) => e.closedAt !== null).length, faqEpisodes: SCENARIOS.length, faqEpisodesOpened: faqEps.length,
      probes: probes.length,
      verdictsOnStaleAgents: verdictMix(firstPhase.filter((p) => p.expectedStale)),
      verdictsOnCurrentAgents: verdictMix(firstPhase.filter((p) => !p.expectedStale)),
      questionMethods: Object.fromEntries(["llm", "template"].map((k) => [k, IDS.flatMap((id) => store.listProbes({ clientId: id, limit: 5000 })).filter((p) => p.questionId !== null && store.getQuestion(p.questionId)?.method === k).length])),
      modelCalls: counts,
      seconds: Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, Math.round(v)])),
      missed: stalePairs.filter((p) => !p.flagged),
      falseAlarmPairs: currentPairs.filter((p) => p.flagged),
      afterChangeAt: afterChange,
      probeLog: probes,
    };
    return result;
  } finally {
    await world.close();
    store.close();
  }
}

const results = [];
for (const mode of modes) {
  for (let rep = 1; rep <= (mode === "rules" ? 1 : reps); rep++) {
    process.stderr.write(`running ${mode} #${rep}…\n`);
    const r = await runOnce(mode, rep);
    results.push(r);
    const p = (a: number, b: number) => `${a}/${b} (${((a / b) * 100).toFixed(0)}%)`;
    console.log(`${mode} #${rep}: changes found ${r.changesFound}/${r.changesExpected}; stale agents caught ${p(r.caught, r.stalePairs)}; false alarms ${p(r.falseAlarms, r.currentPairs)}; widgets fixed ${p(r.widgetsFixed, r.widgetEpisodes)}; FAQs wrongly closed ${r.faqsWronglyClosed}/${r.faqEpisodes}; ${r.probes} probes; ${JSON.stringify(r.seconds)} s; model calls ${JSON.stringify(r.modelCalls)}`);
    console.log(`   verdicts on stale agents ${JSON.stringify(r.verdictsOnStaleAgents)}; on current agents ${JSON.stringify(r.verdictsOnCurrentAgents)}; questions ${JSON.stringify(r.questionMethods)}`);
    for (const x of r.missed) console.log(`   missed: ${x.client}/${x.agent} ${x.change} → ${x.verdicts.join(", ")}`);
    for (const x of r.falseAlarmPairs) console.log(`   false alarm: ${x.client}/${x.agent} ${x.change} → ${x.verdicts.join(", ")}`);
  }
}
await closeBrowser();
mkdirSync(join(ROOT, "eval", "out"), { recursive: true });
writeFileSync(join(ROOT, "eval", "out", "experiment.json"), JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
console.log("written eval/out/experiment.json");
