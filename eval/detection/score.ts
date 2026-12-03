/** Runs the labelled page edits through extraction + change detection and scores the result. */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { CASES, type Case } from "./cases.ts";
import { extractHtml } from "../../src/extract/html.ts";
import { extractJsonLd } from "../../src/extract/jsonld.ts";
import { extractCsv } from "../../src/extract/csv.ts";
import { extractPdf } from "../../src/extract/pdf.ts";
import { detectChanges } from "../../src/detect/diff.ts";
import { refineChanges, type RefinedChange } from "../../src/detect/refine.ts";
import type { LlmClient } from "../../src/llm/ollama.ts";
import type { ContentRecord } from "../../src/types.ts";

export function applyEdits(c: Case): string {
  let out = c.base;
  for (const [from, to] of c.edits) {
    const before = out;
    out = typeof from === "string" ? out.split(from).join(to) : out.replace(from, to);
    if (out === before) throw new Error(`case ${c.id}: edit did not apply (${String(from).slice(0, 60)})`);
  }
  return out;
}

async function pdfBytes(text: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  text.split("\n").forEach((line, i) => page.drawText(line, { x: 50, y: 790 - i * 20, size: i === 0 ? 14 : 11, font }));
  return doc.save();
}

async function records(format: Case["format"], content: string): Promise<ContentRecord[]> {
  switch (format) {
    case "html":
      return extractHtml(content);
    case "jsonld":
      return extractJsonLd(content);
    case "csv":
      return extractCsv(content);
    case "pdf":
      return extractPdf(await pdfBytes(content));
  }
}

export interface CaseResult {
  id: string;
  set: Case["set"];
  label: Case["label"];
  description: string;
  expected: number;
  found: number;
  correctPredictions: number;
  wrongPredictions: number;
  predictions: { type: string; entity: string; attribute: string; old: string | null; new: string | null; reason: string; method: string }[];
}

export interface Score {
  cases: number;
  meaningfulCases: number;
  noiseCases: number;
  expected: number;
  found: number;
  predicted: number;
  correct: number;
  precision: number;
  recall: number;
  f1: number;
  /** Noise cases that raised at least one (false) alert. */
  noiseCasesAlerted: number;
  falseAlarmRate: number;
}

export function summarise(results: CaseResult[]): Score {
  const expected = results.reduce((a, r) => a + r.expected, 0);
  const found = results.reduce((a, r) => a + r.found, 0);
  const correct = results.reduce((a, r) => a + r.correctPredictions, 0);
  const predicted = correct + results.reduce((a, r) => a + r.wrongPredictions, 0);
  const noise = results.filter((r) => r.label === "noise");
  const noiseCasesAlerted = noise.filter((r) => r.wrongPredictions > 0).length;
  const precision = predicted ? correct / predicted : 1;
  const recall = expected ? found / expected : 1;
  return {
    cases: results.length,
    meaningfulCases: results.length - noise.length,
    noiseCases: noise.length,
    expected,
    found,
    predicted,
    correct,
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    noiseCasesAlerted,
    falseAlarmRate: noise.length ? noiseCasesAlerted / noise.length : 0,
  };
}

export async function runCase(c: Case, llm: LlmClient | undefined, model: string): Promise<CaseResult> {
  const before = await records(c.format, c.base);
  const after = await records(c.format, applyEdits(c));
  const candidates = detectChanges(before, after, { defaultEntity: "the business" });
  const refined: RefinedChange[] = await refineChanges(candidates, { llm, model });
  const predicted = refined.filter((x) => x.meaningful);
  const matches = (p: RefinedChange, e: Case["expect"][number]) =>
    (e.new !== undefined && (p.newText ?? "").includes(e.new)) || (e.old !== undefined && (p.oldText ?? "").includes(e.old));
  const found = c.expect.filter((e) => predicted.some((p) => matches(p, e))).length;
  const correct = c.label === "noise" ? 0 : predicted.filter((p) => c.expect.some((e) => matches(p, e))).length;
  return {
    id: c.id,
    set: c.set,
    label: c.label,
    description: c.description,
    expected: c.expect.length,
    found,
    correctPredictions: correct,
    wrongPredictions: predicted.length - correct,
    predictions: predicted.map((p) => ({ type: p.type, entity: p.entity, attribute: p.attribute, old: p.oldText, new: p.newText, reason: p.reason, method: p.method })),
  };
}

export async function runAll(llm: LlmClient | undefined, model: string, cases = CASES): Promise<CaseResult[]> {
  const out: CaseResult[] = [];
  for (const c of cases) out.push(await runCase(c, llm, model));
  return out;
}
