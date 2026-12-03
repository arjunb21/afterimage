/**
 * npm run eval:detection [-- --llm none,gemma4:e2b,qwen3.5:9b]
 * Measures change-detection precision and recall on the labelled page edits, with the rules alone
 * and with each local model doing fact extraction. Writes eval/out/detection.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { CASES } from "./cases.ts";
import { BLIND } from "./blind.ts";
import { runAll, summarise, type CaseResult, type Score } from "./score.ts";
import { Ollama } from "../../src/llm/ollama.ts";

const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : def;
};
const modes = arg("llm", "none,gemma4:e2b,qwen3.5:9b").split(",");
const ollama = new Ollama({ baseUrl: process.env.AFTERIMAGE_OLLAMA_URL ?? "http://127.0.0.1:11434", timeoutMs: 180_000 });

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const report: Record<string, { all: Score; dev: Score; heldout: Score; blind: Score; seconds: number; results: CaseResult[] }> = {};
const ALL = [...CASES, ...BLIND];

for (const mode of modes) {
  const llm = mode === "none" ? undefined : ollama;
  if (llm && !(await ollama.hasModel(mode))) {
    console.log(`skipping ${mode}: not available in Ollama`);
    continue;
  }
  const t0 = Date.now();
  const results = await runAll(llm, mode, ALL);
  const seconds = (Date.now() - t0) / 1000;
  const all = summarise(results);
  const by = (set: string) => summarise(results.filter((r) => r.set === set));
  report[mode] = { all, dev: by("dev"), heldout: by("heldout"), blind: by("blind"), seconds, results };
  console.log(`\n${mode === "none" ? "rules only" : `rules + ${mode}`}  (${seconds.toFixed(1)} s)`);
  for (const [name, s] of Object.entries({ all, dev: report[mode].dev, heldout: report[mode].heldout, blind: report[mode].blind })) {
    console.log(`  ${name.padEnd(8)} cases ${String(s.cases).padStart(3)}  precision ${pct(s.precision).padStart(6)}  recall ${pct(s.recall).padStart(6)}  F1 ${pct(s.f1).padStart(6)}  false alarms on noise ${s.noiseCasesAlerted}/${s.noiseCases}`);
  }
  for (const r of results) {
    if (r.found < r.expected || r.wrongPredictions > 0) {
      console.log(`    ✗ [${r.set}] ${r.id}: found ${r.found}/${r.expected}, wrong ${r.wrongPredictions}${r.wrongPredictions ? ` → ${r.predictions.map((p) => `${p.type} "${(p.new ?? p.old ?? "").slice(0, 50)}" (${p.reason})`).join("; ")}` : ""}`);
    }
  }
}

mkdirSync("eval/out", { recursive: true });
writeFileSync("eval/out/detection.json", JSON.stringify({ generatedAt: new Date().toISOString(), cases: ALL.length, report }, null, 2));
console.log("\nwritten: eval/out/detection.json");
