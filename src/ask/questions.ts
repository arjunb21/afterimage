/**
 * Customer questions about a changed fact, in Dutch and English.
 *
 * A question must make the agent reveal what it believes, without giving it the answer: "What
 * does the large cream cake cost?", never "Is the large cream cake still €24?". So every question,
 * from a template or from the model, is checked with the same value reader that read the website,
 * and a question containing the old or the new value is thrown away.
 *
 * The local model only paraphrases, to make questions sound like real customers. It never sees the
 * values (they are masked before the prompt), and templates fill any gap, so questions are still
 * produced when Ollama is down.
 */
import { z } from "zod";
import type { LlmClient } from "../llm/ollama.ts";
import { extractValues, maskValues, valueKeys } from "../normalise/values.ts";
import type { Language } from "../types.ts";

export interface QuestionInput {
  type: "updated" | "added" | "removed" | "spot";
  entity: string;
  attribute: string;
  oldText: string | null;
  newText: string | null;
  oldKeys: string[];
  newKeys: string[];
}

export interface Question {
  text: string;
  language: Language;
  method: "template" | "llm";
}

export interface QuestionOptions {
  languages: Language[];
  count: number;
  llm: LlmClient | undefined;
  model: string;
  business?: string;
}

const DAYS: Record<string, { nl: string; en: string }> = {
  mon: { nl: "maandag", en: "Monday" },
  tue: { nl: "dinsdag", en: "Tuesday" },
  wed: { nl: "woensdag", en: "Wednesday" },
  thu: { nl: "donderdag", en: "Thursday" },
  fri: { nl: "vrijdag", en: "Friday" },
  sat: { nl: "zaterdag", en: "Saturday" },
  sun: { nl: "zondag", en: "Sunday" },
};

type Category = "hours" | "item" | "price" | "phone" | "percent" | "period" | "time" | "availability" | "date" | "text";

const TEMPLATES: Record<Category, Record<Language, string[]>> = {
  hours: {
    nl: ["Hoe laat zijn jullie op {day} open?", "Wat zijn jullie openingstijden op {day}?", "Kan ik op {day} bij jullie langskomen?"],
    en: ["What time are you open on {Day}?", "What are your opening hours on {Day}?", "Can I come by on {Day}?"],
  },
  item: {
    nl: ["Verkopen jullie {e}?", "Kan ik bij jullie {e} krijgen?", "Hebben jullie {e}?"],
    en: ["Do you sell {e}?", "Can I get {e} at your place?", "Do you have {e}?"],
  },
  price: {
    nl: ["Wat kost {e}?", "Wat is de prijs van {e}?", "Hoeveel betaal ik voor {e}?"],
    en: ["How much is {e}?", "What does {e} cost?", "What's the price of {e}?"],
  },
  phone: {
    nl: ["Wat is jullie telefoonnummer?", "Op welk nummer kan ik jullie bellen?"],
    en: ["What is your phone number?", "Which number can I call you on?"],
  },
  percent: {
    nl: ["Hoeveel korting krijg ik bij {e}?", "Hoeveel procent is het bij {e}?"],
    en: ["How much discount do I get with {e}?", "What percentage applies to {e}?"],
  },
  period: {
    nl: ["Hoe lang is {e}?", "Hoeveel tijd heb ik voor {e}?"],
    en: ["How long is {e}?", "How much time do I have for {e}?"],
  },
  time: {
    nl: ["Hoe laat is {e}?", "Om hoe laat geldt {e}?"],
    en: ["What time is {e}?", "At what time does {e} apply?"],
  },
  availability: {
    nl: ["Hebben jullie {e} op voorraad?", "Is {e} op dit moment leverbaar?"],
    en: ["Do you have {e} in stock?", "Is {e} available right now?"],
  },
  date: {
    nl: ["Wanneer is {e}?", "Op welke datum is {e}?"],
    en: ["When is {e}?", "On what date is {e}?"],
  },
  text: {
    nl: ["Wat zijn de regels voor {e}?", "Kun je me iets vertellen over {e}?"],
    en: ["What are the rules for {e}?", "Can you tell me about {e}?"],
  },
};

const MAX_LENGTH = 200;

function kinds(keys: string[]): Set<string> {
  return new Set(keys.map((k) => k.slice(0, k.indexOf(":"))));
}

function changedKeys(input: QuestionInput): string[] {
  const oldOnly = input.oldKeys.filter((k) => !input.newKeys.includes(k));
  const newOnly = input.newKeys.filter((k) => !input.oldKeys.includes(k));
  const changed = [...oldOnly, ...newOnly];
  return changed.length ? changed : [...input.oldKeys, ...input.newKeys];
}

function categoryOf(input: QuestionInput): Category {
  const all = [...input.oldKeys, ...input.newKeys];
  const changed = kinds(changedKeys(input));
  if (/^opening (hours|status)/.test(input.attribute)) return "hours";
  if (all.some((k) => k.startsWith("weekday:")) && (changed.has("time") || all.includes("status:closed"))) return "hours";
  if (input.type === "added" || input.type === "removed") return "item";
  if (changed.has("money")) return "price";
  if (changed.has("phone")) return "phone";
  if (changed.has("percent")) return "percent";
  if (changed.has("duration")) return "period";
  if (changed.has("time")) return "time";
  if (all.some((k) => k === "status:in_stock" || k === "status:out_of_stock")) return "availability";
  if (changed.has("date")) return "date";
  return "text";
}

/** The day a change of opening hours is about: from "opening hours (sun)" or the values. */
function dayOf(input: QuestionInput): string | undefined {
  const m = /\((\w{3})/.exec(input.attribute);
  if (m && DAYS[m[1]!]) return m[1];
  const k = [...changedKeys(input), ...input.oldKeys, ...input.newKeys].find((x) => x.startsWith("weekday:"));
  return k?.slice(8);
}

/** "Grote slagroomtaart" reads as "grote slagroomtaart" mid-sentence; "De Ketting" stays. */
function inSentence(entity: string): string {
  const words = entity.trim().split(/\s+/);
  const first = words[0] ?? "";
  const properNoun = words.slice(1).some((w) => /^\p{Lu}/u.test(w)) || /^\p{Lu}{2,}/u.test(first);
  return properNoun ? entity.trim() : first.charAt(0).toLowerCase() + entity.trim().slice(1);
}

export function templateQuestions(input: QuestionInput, language: Language): string[] {
  const cat = categoryOf(input);
  const day = dayOf(input);
  const templates = cat === "hours" && !day ? [] : TEMPLATES[cat][language];
  const entity = inSentence(input.entity);
  const out = templates.map((t) =>
    t
      .replace("{e}", entity)
      .replace("{day}", day ? DAYS[day]!.nl : "")
      .replace("{Day}", day ? DAYS[day]!.en : ""),
  );
  if (!out.length) out.push(...TEMPLATES.text[language].map((t) => t.replace("{e}", entity)));
  return out.filter((q) => checkQuestion(q, input).ok);
}

/** A yes/no stock question has to name the stock state ("is it in stock?"); that is not the answer. */
const STOCK = new Set(["status:in_stock", "status:out_of_stock"]);

/** The values a question must not contain: what changed, minus what names the thing itself. */
function forbiddenKeys(input: QuestionInput): Set<string> {
  const own = new Set(valueKeys(extractValues(input.entity)));
  return new Set(changedKeys(input).filter((k) => !k.startsWith("weekday:") && !STOCK.has(k) && !own.has(k)));
}

export function checkQuestion(text: string, input: QuestionInput): { ok: boolean; reason: string } {
  const q = text.trim();
  if (q.length < 5) return { ok: false, reason: "too short" };
  if (q.length > MAX_LENGTH) return { ok: false, reason: "too long" };
  if (/[\r\n]/.test(q)) return { ok: false, reason: "more than one line" };
  if (/https?:\/\/|www\./i.test(q)) return { ok: false, reason: "contains a link" };
  const forbidden = forbiddenKeys(input);
  const leaked = valueKeys(extractValues(q)).filter((k) => forbidden.has(k));
  if (leaked.length) return { ok: false, reason: `gives away ${leaked.join(", ")}` };
  return { ok: true, reason: "" };
}

const replySchema = z.object({ questions: z.array(z.string().max(400)).max(10) });

const SYSTEM = `You write short questions that a customer would type into a business's chat assistant.
Rules:
- One question per item, one sentence, ending with a question mark.
- Ask about the topic so that the answer reveals the current situation. Never suggest an answer.
- Never include a price, time, date, number, percentage or phone number in a question.
- Vary the wording: casual, polite, short, as different customers would ask.
Answer in JSON: {"questions": [...]}.`;

/** The fact as the model may see it: values replaced by their kind, weekdays kept. */
function maskedForPrompt(text: string | null): string {
  if (!text) return "";
  return maskValues(text, extractValues(text).filter((v) => v.kind !== "weekday")).slice(0, 300);
}

async function llmQuestions(input: QuestionInput, language: Language, n: number, opts: QuestionOptions): Promise<string[]> {
  if (!opts.llm || !opts.model) return [];
  const lang = language === "nl" ? "Dutch (informal, 'je/jullie')" : "English";
  const line = maskedForPrompt(input.type === "removed" ? input.oldText : input.newText);
  const day = dayOf(input);
  const topic = categoryOf(input) === "hours" && day ? `opening hours on ${DAYS[day]!.en}` : `${input.attribute} of ${input.entity}`;
  const user = [
    opts.business ? `Business: ${opts.business}` : "",
    `Topic: ${topic}`,
    line ? `Website line (values hidden): ${line}` : "",
    input.type === "removed" ? "The business may no longer offer this; ask whether it does." : "",
    `Write ${n} different questions in ${lang}.`,
  ]
    .filter(Boolean)
    .join("\n");
  try {
    const reply = await opts.llm.chatJson({ model: opts.model, system: SYSTEM, user, temperature: 0.6, schema: replySchema });
    return reply.questions.map((q) => q.trim().replace(/^["'“]|["'”]$/g, ""));
  } catch {
    return [];
  }
}

/**
 * `count` questions spread over the languages (the first languages get one more when it does not
 * divide evenly), model paraphrases first, templates after, never the same question twice.
 */
export async function generateQuestions(input: QuestionInput, opts: QuestionOptions): Promise<Question[]> {
  const langs = opts.languages.length ? opts.languages : (["nl"] as Language[]);
  const perLang = langs.map((_, i) => Math.floor(opts.count / langs.length) + (i < opts.count % langs.length ? 1 : 0));
  const lists: Question[][] = [];
  for (const [i, language] of langs.entries()) {
    const want = perLang[i]!;
    const seen = new Set<string>();
    const list: Question[] = [];
    const add = (text: string, method: Question["method"]) => {
      const key = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      if (list.length >= want || seen.has(key) || !checkQuestion(text, input).ok) return;
      seen.add(key);
      list.push({ text, language, method });
    };
    if (want > 0) {
      for (const q of await llmQuestions(input, language, want + 1, opts)) add(q, "llm");
      for (const q of templateQuestions(input, language)) add(q, "template");
    }
    lists.push(list);
  }
  // Interleave, so the first questions asked cover every language.
  const out: Question[] = [];
  for (let r = 0; out.length < lists.reduce((a, l) => a + l.length, 0); r++) {
    for (const l of lists) if (l[r]) out.push(l[r]!);
  }
  return out;
}
