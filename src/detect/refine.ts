/**
 * LLM fact extraction: turns a detected change into a clean "fact changed" event
 * ({entity, attribute, old value, new value}) using a local model, with the rules as the safety net.
 *
 * What the model may and may not decide:
 * - It names the entity and attribute, and summarises the old and new value in a few words.
 * - For wording-only changes (no value changed), it decides whether the change is meaningful.
 * - It can never drop a change where a value (price, time, period, status) changed: the rules
 *   decide those, because a missed price change is the one failure this tool exists to prevent.
 * - A name that shares no word with the text is treated as made up and ignored.
 */
import { z } from "zod";
import type { DetectedChange } from "./diff.ts";
import type { LlmClient } from "../llm/ollama.ts";
import { displayValue } from "../normalise/values.ts";

export interface RefinedChange extends DetectedChange {
  oldValue: string;
  newValue: string;
  method: "rules" | "llm";
}

export interface RefineOptions {
  llm: LlmClient | undefined;
  model: string;
  /** The business name, as extra context for the model. */
  business?: string;
}

const replySchema = z.object({
  meaningful: z.boolean(),
  entity: z.string().max(120),
  attribute: z.string().max(80),
  old_value: z.string().max(300),
  new_value: z.string().max(300),
});

const SYSTEM = `You help monitor a business's website for changes that matter to customers.
You get one line from the website as it was before and after an edit, with the heading above it.
Answer in JSON:
- meaningful: true if a customer asking about this would now get a different answer (price, opening hours, policy, availability, contact details, conditions). false for typo fixes, reworded slogans, or the same meaning in other words.
- entity: what the line is about (a product, service, day or policy), in the page's own language, max 6 words, taken from the text.
- attribute: which property changed, in English, max 4 words (e.g. "price", "opening hours (monday)", "return period", "payment methods").
- old_value / new_value: the value before and after, in a few words, in the page's language. Empty string if there was none.`;

function valuesText(keys: string[], text: string | null): string {
  const shown = keys.filter((k) => !k.startsWith("number:") || keys.every((x) => x.startsWith("number:")));
  if (shown.length) return shown.map(displayValue).join(", ");
  return text ?? "";
}

function rulesOnly(c: DetectedChange): RefinedChange {
  const oldOnly = c.oldKeys.filter((k) => !c.newKeys.includes(k));
  const newOnly = c.newKeys.filter((k) => !c.oldKeys.includes(k));
  return {
    ...c,
    oldValue: c.type === "added" ? "" : valuesText(oldOnly.length ? oldOnly : c.oldKeys, c.oldText),
    newValue: c.type === "removed" ? "" : valuesText(newOnly.length ? newOnly : c.newKeys, c.newText),
    method: "rules",
  };
}

const wordsOf = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []));

function grounded(name: string, c: DetectedChange, business: string | undefined): boolean {
  const source = wordsOf(`${c.oldText ?? ""} ${c.newText ?? ""} ${c.context ?? ""} ${c.entity} ${business ?? ""}`);
  const mine = [...wordsOf(name)];
  // Shared word stems count ("betaalmethoden" is grounded in "betalen"), invented names do not.
  const stems = new Set([...source].map((w) => w.slice(0, 4)));
  return mine.length === 0 || mine.some((w) => source.has(w) || stems.has(w.slice(0, 4)));
}

export async function refineChanges(changes: DetectedChange[], opts: RefineOptions): Promise<RefinedChange[]> {
  const out: RefinedChange[] = [];
  for (const c of changes) {
    const base = rulesOnly(c);
    if (!opts.llm) {
      out.push(base);
      continue;
    }
    // Rules decide whenever a value is involved; the model decides wording-only changes.
    const hasValues = (keys: string[]) => keys.some((k) => !k.startsWith("number:"));
    const valueInvolved =
      c.type === "updated" ? c.oldKeys.join("|") !== c.newKeys.join("|") : hasValues(c.oldKeys) || hasValues(c.newKeys);
    try {
      const r = await opts.llm.chatJson({
        model: opts.model,
        system: SYSTEM,
        user: [
          opts.business ? `Business: ${opts.business}` : "",
          c.context ? `Heading: ${c.context}` : "",
          `Before: ${c.oldText ?? "(line did not exist)"}`,
          `After: ${c.newText ?? "(line was removed)"}`,
        ]
          .filter(Boolean)
          .join("\n"),
        schema: replySchema,
      });
      const refined: RefinedChange = { ...base, method: "llm" };
      if (r.entity.trim() && grounded(r.entity, c, opts.business)) refined.entity = r.entity.trim();
      if (r.attribute.trim() && !c.attribute.startsWith("opening hours")) refined.attribute = r.attribute.trim();
      if (r.old_value.trim()) refined.oldValue = r.old_value.trim();
      if (r.new_value.trim()) refined.newValue = r.new_value.trim();
      if (!valueInvolved) {
        refined.meaningful = r.meaningful;
        refined.reason = r.meaningful ? "the model judged that this changes what customers are told" : "the model judged the change harmless";
      }
      out.push(refined);
    } catch {
      out.push(base);
    }
  }
  return out;
}
