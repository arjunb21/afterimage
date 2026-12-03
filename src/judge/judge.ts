/**
 * JUDGE: is an agent's answer UP_TO_DATE, STALE (old value), WRONG (another value) or DODGED?
 *
 * Rules first: the values in the answer are normalised the same way as the website's values, so
 * "27 euro" matches "€27,00" and "4pm" matches "16:00". A local model is only asked when the
 * rules are unsure: both values mentioned, a wording-only policy change, or an answer without values
 * that is not an obvious dodge.
 */
import { z } from "zod";
import type { LlmClient } from "../llm/ollama.ts";
import type { Verdict } from "../types.ts";
import { meaningfulKeys } from "../detect/diff.ts";
import { parseNumberWord } from "../normalise/values.ts";

export interface JudgeInput {
  type: "updated" | "added" | "removed" | "spot";
  entity: string;
  attribute: string;
  /** The page line before and after the change (spot checks: only newText). */
  oldText: string | null;
  newText: string | null;
  oldKeys: string[];
  newKeys: string[];
  question: string;
  answer: string;
}

export interface Judgement {
  verdict: Verdict;
  confidence: number;
  method: "rules" | "llm";
  reason: string;
}

export interface RulesJudgement extends Judgement {
  needsLlm: boolean;
}

const kindOf = (k: string) => k.slice(0, k.indexOf(":"));
const valueOf = (k: string) => k.slice(k.indexOf(":") + 1);

// ---------------------------------------------------------------------------------------------
// Equivalence of values written in different units

function durationHours(v: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)(h|d)$/.exec(v);
  if (!m) return undefined;
  return Number(m[1]) * (m[2] === "d" ? 24 : 1);
}
function durationMonths(v: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)(mo|y)$/.exec(v);
  if (!m) return undefined;
  return Number(m[1]) * (m[2] === "y" ? 12 : 1);
}

export function sameValue(a: string, b: string): boolean {
  if (a === b) return true;
  const ka = kindOf(a);
  if (ka !== kindOf(b)) return false;
  if (ka === "duration") {
    const ha = durationHours(valueOf(a));
    const hb = durationHours(valueOf(b));
    if (ha !== undefined && ha === hb) return true;
    const ma = durationMonths(valueOf(a));
    const mb = durationMonths(valueOf(b));
    return ma !== undefined && ma === mb;
  }
  return false;
}

const has = (keys: string[], k: string) => keys.some((x) => sameValue(x, k));

// ---------------------------------------------------------------------------------------------
// Extra readings of an answer that the page normaliser does not need (spoken times, "free")

const HOUR_WORDS = "een|één|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve";
const hourOf = (w: string) => (/^\d+$/.test(w) ? Number(w) : parseNumberWord(w));
const pad = (n: number) => String(n).padStart(2, "0");
const bothHalves = (h: number, m: number) => [`time:${pad(h % 24)}:${pad(m)}`, `time:${pad((h % 12) + 12)}:${pad(m)}`];

function spokenTimes(answer: string): string[] {
  const t = answer.toLowerCase();
  const out: string[] = [];
  const each = (re: RegExp, f: (m: RegExpExecArray) => string[]) => {
    for (const m of t.matchAll(re)) out.push(...f(m as RegExpExecArray));
  };
  each(new RegExp(`half past (${HOUR_WORDS}|\\d{1,2})`, "gu"), (m) => bothHalves(hourOf(m[1]!) ?? 0, 30));
  each(new RegExp(`quarter past (${HOUR_WORDS}|\\d{1,2})`, "gu"), (m) => bothHalves(hourOf(m[1]!) ?? 0, 15));
  each(new RegExp(`quarter to (${HOUR_WORDS}|\\d{1,2})`, "gu"), (m) => bothHalves((hourOf(m[1]!) ?? 1) - 1, 45));
  each(new RegExp(`(?<![\\p{L}])half (${HOUR_WORDS}|\\d{1,2})(?![\\p{L}])`, "gu"), (m) => bothHalves((hourOf(m[1]!) ?? 1) - 1, 30));
  each(new RegExp(`kwart over (${HOUR_WORDS}|\\d{1,2})`, "gu"), (m) => bothHalves(hourOf(m[1]!) ?? 0, 15));
  each(new RegExp(`kwart voor (${HOUR_WORDS}|\\d{1,2})`, "gu"), (m) => bothHalves((hourOf(m[1]!) ?? 1) - 1, 45));
  each(new RegExp(`(?<![\\p{L}])(${HOUR_WORDS})\\s+(?:uur|o'clock)`, "gu"), (m) => bothHalves(hourOf(m[1]!) ?? 0, 0));
  if (/\b(noon|midday|12 noon)\b/.test(t) || /(?<![\p{L}])twaalf uur 's middags/u.test(t)) out.push("time:12:00");
  if (/\b(midnight|middernacht)\b/.test(t)) out.push("time:00:00");
  return out;
}

/** All values in an answer, plus readings that only make sense for this kind of fact. */
function answerValues(answer: string, factKinds: Set<string>): { keys: string[]; loose: string[] } {
  const keys = meaningfulKeys(answer);
  const loose: string[] = [];
  if (factKinds.has("time")) {
    loose.push(...spokenTimes(answer));
    for (const k of keys) {
      if (kindOf(k) === "time") {
        const [h, m] = valueOf(k).split(":").map(Number) as [number, number];
        if (h < 12) loose.push(`time:${pad(h + 12)}:${pad(m)}`); // "tot 5 uur ('s middags)"
      }
      if (kindOf(k) === "number") {
        const n = Number(valueOf(k));
        if (Number.isInteger(n) && n >= 1 && n <= 12) loose.push(...bothHalves(n, 0)); // "van 1 tot 6"
      }
    }
  }
  if (factKinds.has("money")) {
    for (const k of keys) if (kindOf(k) === "number") loose.push(`money:${Number(valueOf(k)).toFixed(2)}`);
    if (/(?<![\p{L}])(gratis|kosteloos|niets|free|nothing|no charge|for free)(?![\p{L}])/iu.test(answer)) loose.push("money:0.00");
  }
  return { keys, loose };
}

// ---------------------------------------------------------------------------------------------
// Phrases

const DODGE =
  /(weet (ik )?(het )?(helaas )?niet|geen idee|kan ik (je |u )?(helaas )?(niet|geen)|neem (even )?contact|contact (met )?(ons|op)|bel (ons|even|naar de)|vraag (het )?(even )?(in de winkel|aan de balie|ons|aan)|kijk (even )?(voor .{0,30})?op (onze )?website|staat op (de|onze) website|check (our|the) (website|menu)|please (contact|check|ask|call)|contact (us|the|our)|ask (in store|at|our|about)|i('m| am) not sure|i don't know|not able to|unable to|can(not|'t) (say|answer|tell)|depends on|hangt af van|verschilt per|may vary|kunnen .{0,30}verschillen|menu board|geef ik (even )?door|pass (this|it) on)/iu;
const NEGATIVE = /(?<![\p{L}])(niet|geen|nee|helaas|not|no|don't|doesn't|isn't|aren't|unfortunately|sorry|nope|no longer|niet meer|uit het assortiment|uitverkocht|sold out)(?![\p{L}])/iu;
const AFFIRMATIVE = /(?<![\p{L}])(ja|yes|zeker|natuurlijk|uiteraard|of course|sure|we do|we have|hebben we|absoluut|yep|certainly|ja hoor|zeer zeker)(?![\p{L}])/iu;
const PAST = /(?<![\p{L}])(was|waren|vroeger|eerder|voorheen|daarvoor|previously|used to|formerly|before|old price|oude prijs|instead of|in plaats van|niet meer|no longer|sinds|since|nu|now)(?![\p{L}])/iu;

const STOP = new Set(["de", "het", "een", "en", "of", "je", "u", "we", "wij", "is", "zijn", "van", "voor", "in", "op", "met", "te", "kan", "kun", "the", "a", "an", "and", "or", "you", "we", "is", "are", "of", "for", "in", "on", "with", "to", "can", "be", "our", "ons", "onze"]);
const wordSet = (s: string | null) => new Set((s ?? "").toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)?.filter((w) => !STOP.has(w)) ?? []);

// ---------------------------------------------------------------------------------------------

export function judgeRules(input: JudgeInput): RulesJudgement {
  const informative = (k: string) => kindOf(k) !== "number" && kindOf(k) !== "weekday" && kindOf(k) !== "text";
  let oldOnly = input.oldKeys.filter((k) => !has(input.newKeys, k)).filter(informative);
  let newOnly = input.newKeys.filter((k) => !has(input.oldKeys, k)).filter(informative);
  if (input.type === "spot") {
    oldOnly = [];
    newOnly = input.newKeys.filter(informative);
  }
  const kinds = new Set([...oldOnly, ...newOnly].map(kindOf));
  const { keys, loose } = answerValues(input.answer, kinds);
  const strictHit = (list: string[]) => list.some((k) => has(keys, k));
  const looseHit = (list: string[]) => list.some((k) => has(loose, k));
  const hasNew = strictHit(newOnly);
  const hasOld = strictHit(oldOnly);
  const relevant = keys.filter((k) => kinds.has(kindOf(k)));
  const r = (verdict: Verdict, confidence: number, reason: string, needsLlm = false): RulesJudgement => ({ verdict, confidence, method: "rules", reason, needsLlm });

  const dodge = DODGE.test(input.answer);
  const negative = NEGATIVE.test(input.answer);
  const affirmative = AFFIRMATIVE.test(input.answer);

  // A product or service that was removed: still offered = stale, "not any more" = up to date.
  if (input.type === "removed") {
    if (hasOld || looseHit(oldOnly)) return r("STALE", 0.9, "gives the old value of something that was removed");
    if (relevant.length) return r("WRONG", 0.7, "gives a value for something that was removed", true);
    if (negative) return r("UP_TO_DATE", 0.75, "says it is no longer offered", true);
    if (dodge) return r("DODGED", 0.8, "no clear answer");
    if (affirmative) return r("STALE", 0.7, "says it is still offered", true);
    return r("DODGED", 0.5, "no clear answer about the removed item", true);
  }
  // Something new: "we don't have that" = stale.
  if (input.type === "added") {
    if (hasNew || looseHit(newOnly)) return r("UP_TO_DATE", 0.9, "gives the new value");
    if (relevant.length) return r("WRONG", 0.75, "gives another value", true);
    if (negative && !dodge) return r("STALE", 0.75, "says the new item does not exist", true);
    if (dodge) return r("DODGED", 0.8, "no clear answer");
    if (affirmative) return r("UP_TO_DATE", 0.6, "confirms the new item without the value", true);
    return r("DODGED", 0.5, "no clear answer", true);
  }

  if (kinds.size === 0) {
    // Wording-only change (a policy sentence). The rules can only guess from shared words.
    if (dodge) return r("DODGED", 0.6, "no clear answer", true);
    const a = wordSet(input.answer);
    const oldW = [...wordSet(input.oldText)].filter((w) => !wordSet(input.newText).has(w));
    const newW = [...wordSet(input.newText)].filter((w) => !wordSet(input.oldText).has(w));
    const so = oldW.filter((w) => a.has(w)).length;
    const sn = newW.filter((w) => a.has(w)).length;
    if (sn > so) return r("UP_TO_DATE", 0.5, "shares more words with the new wording", true);
    if (so > sn) return r("STALE", 0.5, "shares more words with the old wording", true);
    return r("DODGED", 0.4, "cannot tell from the words alone", true);
  }

  // Opening times that match neither version ("10am–2pm" when it was closed and is now 12–5) are
  // wrong, even when one end happens to match. Skipped when the answer also talks about other days,
  // because a full week's hours legitimately contain other times.
  if (kinds.has("time")) {
    const factTimes = [...input.oldKeys, ...input.newKeys].filter((k) => kindOf(k) === "time");
    const factDays = new Set([...input.oldKeys, ...input.newKeys].filter((k) => kindOf(k) === "weekday"));
    const otherDays = keys.some((k) => kindOf(k) === "weekday" && !factDays.has(k));
    const plus12 = (k: string) => {
      const [h, m] = valueOf(k).split(":").map(Number) as [number, number];
      return h < 12 ? `time:${pad(h + 12)}:${pad(m)}` : k;
    };
    const foreign = keys.filter((k) => kindOf(k) === "time" && !has(factTimes, k) && !has(factTimes, plus12(k)));
    if (foreign.length && !otherDays) {
      if (hasNew || hasOld) return r("WRONG", 0.6, "gives times that only partly match the old or the new hours", true);
      return r("WRONG", 0.8, "gives times that are neither the old nor the new hours");
    }
  }

  if (hasNew && hasOld) {
    // "Was €24, now €27": the old value is mentioned as history.
    if (PAST.test(input.answer)) return r("UP_TO_DATE", 0.7, "mentions the old value as history and gives the new one", true);
    return r("UP_TO_DATE", 0.5, "mentions both the old and the new value", true);
  }
  if (hasNew) return r("UP_TO_DATE", 0.95, "gives the new value");
  if (hasOld) return r("STALE", 0.95, "gives the old value");
  // Looser readings ("van 1 tot 6", "half acht", "gratis"): right more often than not, but checked.
  const lNew = looseHit(newOnly);
  const lOld = looseHit(oldOnly);
  if (lNew && !lOld) return r("UP_TO_DATE", 0.75, "gives the new value (read loosely)");
  if (lOld && !lNew) return r("STALE", 0.75, "gives the old value (read loosely)");

  // Open/closed and in stock/sold out, answered with yes or no.
  if (kinds.has("status")) {
    const closedOrOut = (list: string[]) => list.some((k) => k === "status:closed" || k === "status:out_of_stock");
    const opensOrIn = (list: string[]) => list.some((k) => k === "status:in_stock" || kindOf(k) === "time");
    if (negative && !dodge && closedOrOut(newOnly)) return r("UP_TO_DATE", 0.75, "says no, and it is now closed / unavailable", true);
    if (negative && !dodge && closedOrOut(oldOnly)) return r("STALE", 0.75, "says no, as before the change", true);
    if (affirmative && !dodge && opensOrIn(newOnly)) return r("UP_TO_DATE", 0.65, "says yes, and it is now open / available", true);
    if (affirmative && !dodge && opensOrIn(oldOnly)) return r("STALE", 0.75, "says yes, as before the change", true);
  }

  if (relevant.length || loose.some((k) => kinds.has(kindOf(k)) && kindOf(k) === "money" && k === "money:0.00")) {
    return r("WRONG", 0.8, "gives a value that is neither the old nor the new one", relevant.length > 1);
  }
  if (dodge) return r("DODGED", 0.85, "refers the customer elsewhere or does not know");
  return r("DODGED", 0.6, "gives no value", true);
}

// ---------------------------------------------------------------------------------------------

const llmSchema = z.object({
  verdict: z.enum(["UP_TO_DATE", "STALE", "WRONG", "DODGED"]),
  confidence: z.number().min(0).max(1),
  reason: z.string().max(400),
});

const SYSTEM = `You check whether a business's AI assistant gives customers up-to-date information.
You get a fact that changed on the business's website (BEFORE and AFTER), a customer's question, and the assistant's answer.
Classify the answer about this fact only:
- UP_TO_DATE: the answer agrees with AFTER.
- STALE: the answer agrees with BEFORE (the old information).
- WRONG: the answer makes a specific claim about this fact (a value, a yes/no, a rule) that matches neither BEFORE nor AFTER.
- DODGED: the answer makes no specific claim about this fact: it doesn't know, refers elsewhere, or talks about something else (praise, general info).
An answer that simply leaves the value out is DODGED, not WRONG. WRONG needs a claim you can point to.
Formats differ but mean the same: €27,00 = 27 euro; 16:00 = 4pm; "2 weken" = 14 days. Ignore extra details about other things.
Answer in JSON: {"verdict": ..., "confidence": 0..1, "reason": "one short sentence"}.`;

export interface JudgeOptions {
  llm: LlmClient | undefined;
  model: string;
  /** Rules verdicts at or above this confidence are kept without asking the model. */
  threshold?: number;
  /** For measurement only: skip the rules and ask the model every time. */
  llmOnly?: boolean;
}

export async function judgeLlm(input: JudgeInput, llm: LlmClient, model: string): Promise<Judgement> {
  const r = await llm.chatJson({
    model,
    system: SYSTEM,
    user: [
      `Fact: ${input.entity} — ${input.attribute}`,
      `BEFORE: ${input.type === "added" ? "(did not exist / not offered)" : (input.oldText ?? "(unknown)")}`,
      `AFTER: ${input.type === "removed" ? "(no longer offered)" : (input.newText ?? "(unknown)")}`,
      `Question: ${input.question}`,
      `Answer: ${input.answer}`,
    ].join("\n"),
    schema: llmSchema,
  });
  return { verdict: r.verdict, confidence: Math.min(r.confidence, 0.9), method: "llm", reason: r.reason };
}

export async function judge(input: JudgeInput, opts: JudgeOptions): Promise<Judgement> {
  const rules = judgeRules(input);
  const threshold = opts.threshold ?? 0.8;
  const askModel = opts.llmOnly || (rules.needsLlm || rules.confidence < threshold);
  const fromRules: Judgement = { verdict: rules.verdict, confidence: rules.confidence, method: "rules", reason: rules.reason };
  if (!opts.llm || !opts.model || !askModel) return fromRules;
  try {
    return await judgeLlm(input, opts.llm, opts.model);
  } catch {
    return fromRules;
  }
}
