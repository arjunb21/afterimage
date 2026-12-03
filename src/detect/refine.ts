/**
 * LLM fact extraction: turns a detected change into a clean "fact changed" event
 * ({entity, attribute, old value, new value}) using a local model, with the rules as the safety net.
 *
 * What the model may and may not decide:
 * - It names the entity and attribute, and summarises the old and new value in a few words.
 * - It does not decide whether a change is meaningful: the rules do. When the model was allowed to
 *   overrule them on wording-only changes, the small model dropped two real changes and the 9B
 *   model flagged two re-formatted prices (eval/results/detection-model-overrule.json, D8).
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

/** Words that name a property, not a thing: they belong in the attribute, never in the name. */
const PROPERTY_WORDS = /\b(?:prijs|prijzen|price|prices|kosten|costs?|tarief|tarieven|status|voorraad|stock|beschikbaarheid|availability|policy|beleid|openingstijden|openingstijd|opening ?hours|uren)\b/giu;

/**
 * The model's name for the fact, if it is better than the rules' name. The model is good at naming
 * a line that the rules could only label by its heading, but it likes to tack the property onto the
 * name ("Slagroomtaart prijs", "Pendel 500 status"). Property words are stripped, and the rules'
 * name is kept whenever the model's adds nothing to it, whenever it comes from the page's own
 * structure (a CSV key column, a term, a JSON-LD name), and always for opening hours (where the
 * rules name the business).
 */
function betterEntity(modelName: string, c: DetectedChange, business: string | undefined): string | undefined {
  if (c.entityFromPage || c.attribute.startsWith("opening hours") || c.attribute === "opening status") return undefined;
  const cleaned = modelName.replace(PROPERTY_WORDS, " ").replace(/\s+/g, " ").replace(/^[\s,.:;–-]+|[\s,.:;–-]+$/g, "").trim();
  if (!cleaned || !grounded(cleaned, c, business)) return undefined;
  const rules = wordsOf(c.entity);
  const mine = [...wordsOf(cleaned)];
  if (mine.length && mine.every((w) => rules.has(w))) return undefined; // adds nothing to the rules' name
  return cleaned;
}

export async function refineChanges(changes: DetectedChange[], opts: RefineOptions): Promise<RefinedChange[]> {
  const out: RefinedChange[] = [];
  for (const c of changes) {
    const base = rulesOnly(c);
    if (!opts.llm || !opts.model) {
      out.push(base);
      continue;
    }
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
      const entity = betterEntity(r.entity, c, opts.business);
      if (entity) refined.entity = entity;
      if (r.attribute.trim() && !c.attribute.startsWith("opening hours")) refined.attribute = r.attribute.trim();
      if (r.old_value.trim()) refined.oldValue = r.old_value.trim();
      if (r.new_value.trim()) refined.newValue = r.new_value.trim();
      out.push(refined);
    } catch {
      out.push(base);
    }
  }
  return out;
}
