/**
 * npm run eval:judge [-- --modes rules,gemma4:e2b,qwen3.5:9b,llm-only:gemma4:e2b,llm-only:qwen3.5:9b]
 * Measures judge accuracy per verdict on the labelled answers. Writes eval/out/judge.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { FACTS } from "./cases.ts";
import { judge, type JudgeInput } from "../../src/judge/judge.ts";
import { meaningfulKeys } from "../../src/detect/diff.ts";
import { Ollama } from "../../src/llm/ollama.ts";
import type { Verdict } from "../../src/types.ts";

const VERDICTS: Verdict[] = ["UP_TO_DATE", "STALE", "WRONG", "DODGED"];
const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : def;
};
const modes = arg("modes", "rules,gemma4:e2b,qwen3.5:9b,llm-only:gemma4:e2b,llm-only:qwen3.5:9b").split(",");
const ollama = new Ollama({ baseUrl: process.env.AFTERIMAGE_OLLAMA_URL ?? "http://127.0.0.1:11434", timeoutMs: 180_000 });

interface Row { fact: string; set: string; lang: string; expected: Verdict; got: Verdict; method: string; answer: string; reason: string }
interface Stats { n: number; correct: number; accuracy: number; perVerdict: Record<string, { n: number; recall: number; precision: number; f1: number }>; confusion: Record<string, Record<string, number>>; modelCalls: number }

function stats(rows: Row[]): Stats {
  const confusion: Record<string, Record<string, number>> = {};
  for (const v of VERDICTS) confusion[v] = Object.fromEntries(VERDICTS.map((w) => [w, 0]));
  for (const r of rows) confusion[r.expected]![r.got]!++;
  const perVerdict: Stats["perVerdict"] = {};
  for (const v of VERDICTS) {
    const n = rows.filter((r) => r.expected === v).length;
    const tp = confusion[v]![v]!;
    const predicted = rows.filter((r) => r.got === v).length;
    const recall = n ? tp / n : 0;
    const precision = predicted ? tp / predicted : 0;
    perVerdict[v] = { n, recall, precision, f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0 };
  }
  const correct = rows.filter((r) => r.expected === r.got).length;
  return { n: rows.length, correct, accuracy: rows.length ? correct / rows.length : 0, perVerdict, confusion, modelCalls: rows.filter((r) => r.method === "llm").length };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const report: Record<string, { all: Stats; dev: Stats; heldout: Stats; nl: Stats; en: Stats; seconds: number; rows: Row[] }> = {};

for (const mode of modes) {
  const llmOnly = mode.startsWith("llm-only:");
  const model = mode === "rules" ? "" : mode.replace(/^llm-only:/, "");
  if (model && !(await ollama.hasModel(model))) {
    console.log(`skipping ${mode}: model not available`);
    continue;
  }
  const t0 = Date.now();
  const rows: Row[] = [];
  for (const f of FACTS) {
    for (const [expected, answer] of f.answers) {
      const input: JudgeInput = {
        type: f.type, entity: f.entity, attribute: f.attribute, oldText: f.oldLine, newText: f.newLine,
        oldKeys: f.oldLine ? meaningfulKeys(f.oldLine) : [], newKeys: f.newLine ? meaningfulKeys(f.newLine) : [],
        question: f.question, answer,
      };
      const j = await judge(input, { llm: model ? ollama : undefined, model, llmOnly });
      rows.push({ fact: f.id, set: f.set, lang: f.lang, expected, got: j.verdict, method: j.method, answer, reason: j.reason });
    }
  }
  const seconds = (Date.now() - t0) / 1000;
  const sub = (p: (r: Row) => boolean) => stats(rows.filter(p));
  report[mode] = { all: stats(rows), dev: sub((r) => r.set === "dev"), heldout: sub((r) => r.set === "heldout"), nl: sub((r) => r.lang === "nl"), en: sub((r) => r.lang === "en"), seconds, rows };
  const s = report[mode];
  console.log(`\n${mode}  (${seconds.toFixed(1)} s, ${s.all.modelCalls} model calls)`);
  for (const [name, st] of Object.entries({ all: s.all, dev: s.dev, heldout: s.heldout, nl: s.nl, en: s.en })) {
    console.log(`  ${name.padEnd(8)} n=${String(st.n).padStart(3)}  accuracy ${pct(st.accuracy).padStart(6)}  ` + VERDICTS.map((v) => `${v} ${pct(st.perVerdict[v]!.recall)}`).join("  "));
  }
  if (process.argv.includes("--show-misses")) {
    for (const r of rows) if (r.expected !== r.got) console.log(`    ✗ [${r.set}] ${r.fact}: expected ${r.expected}, got ${r.got} (${r.method}: ${r.reason}) — "${r.answer}"`);
  }
}

mkdirSync("eval/out", { recursive: true });
writeFileSync("eval/out/judge.json", JSON.stringify({ generatedAt: new Date().toISOString(), answers: FACTS.reduce((a, f) => a + f.answers.length, 0), report }, null, 2));
console.log("\nwritten: eval/out/judge.json");
