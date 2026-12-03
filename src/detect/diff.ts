/**
 * Meaningful-change detection: compares the records of two snapshots of one source.
 *
 * 1. Drop noise records (cookie notices, ad labels) and mask noise inside records (dates in
 *    "updated" lines, counters, session ids).
 * 2. Pair old and new records: identical text, then the same key (CSV cell, JSON-LD property),
 *    then the same "template" (same words, different values), then similar wording.
 * 3. For each pair whose masked text differs, decide if it is meaningful: did a value change
 *    (price, time, period, status)? If only words changed, was it more than a typo or a reworded
 *    slogan? Unpaired records are additions and removals.
 *
 * Everything here is deterministic. An optional LLM step (refine.ts) can rename entities and
 * overrule the "meaningful" call for wording-only changes.
 */
import type { ContentRecord } from "../types.ts";
import { extractValues, maskValues, valueKeys } from "../normalise/values.ts";
import { isNoiseRecord, maskNoise } from "./noise.ts";

export type ChangeType = "updated" | "added" | "removed";

export interface DetectedChange {
  type: ChangeType;
  entity: string;
  /** The name comes from the page's own structure (a CSV key column, a term, a JSON-LD name), not from a guess. */
  entityFromPage?: boolean;
  attribute: string;
  oldText: string | null;
  newText: string | null;
  oldKeys: string[];
  newKeys: string[];
  context?: string;
  /** Stable identity of the fact, used for version history. */
  factKey: string;
  meaningful: boolean;
  /** Why it is (not) meaningful, for the report and for debugging. */
  reason: string;
}

export interface DetectOptions {
  /** Name to use when a line does not say what it is about, e.g. the business name. */
  defaultEntity?: string;
}

interface Prepared {
  rec: ContentRecord;
  masked: string; // noise-masked, lower case
  template: string; // masked, with values replaced by their kind
  keys: string[];
  fact: string;
  used: boolean;
}

const norm = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** "Sunday: closed" → "sunday"; "Maandag | 08:00" → "maandag". Short labels only. */
function labelOf(text: string): string | undefined {
  const m = /^([^:|]{1,40})\s*[:|]/.exec(text);
  if (!m || !/\p{L}{2,}/u.test(m[1]!)) return undefined;
  return norm(m[1]);
}

/** The value keys of a text, ignoring values that sit inside noise (e.g. the "3" in "nog 3 op voorraad"). */
export function meaningfulKeys(text: string): string[] {
  return valueKeys(extractValues(maskNoise(text)));
}

/**
 * A stable name for the fact a record states: its heading, its row label and its words with the
 * values masked. Weekdays are kept, so "Maandag 09:00-17:00" and "Dinsdag 09:00-17:00" stay two
 * facts instead of one.
 */
export function factKeyOf(rec: ContentRecord): string {
  if (rec.key) return rec.key;
  const masked = maskNoise(rec.text);
  const values = extractValues(masked).filter((v) => v.kind !== "weekday");
  return `${norm(rec.context)}|${norm(rec.entity)}|${maskValues(masked, values)}`;
}

function prepare(records: ContentRecord[]): Prepared[] {
  return records
    .filter((r) => !isNoiseRecord(r.text))
    .map((rec) => {
      const masked = maskNoise(rec.text);
      return { rec, masked, template: maskValues(masked), keys: meaningfulKeys(rec.text), fact: factKeyOf(rec), used: false };
    });
}

const WORD = /[\p{L}\p{N}]+/gu;
const words = (s: string) => s.toLowerCase().match(WORD) ?? [];

function jaccard(a: string, b: string): number {
  const A = new Set(words(a));
  const B = new Set(words(b));
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

// Words whose appearance or disappearance flips the meaning of a sentence.
const NEGATION = new Set([
  "niet", "geen", "nooit", "zonder", "alleen", "uitsluitend", "enkel", "behalve", "niets",
  "not", "no", "never", "without", "only", "except", "cannot", "can't", "don't", "doesn't", "won't", "longer", "nothing",
]);

const STOPWORDS = new Set([
  "de", "het", "een", "en", "of", "je", "jij", "u", "uw", "jouw", "we", "wij", "ons", "onze", "is", "zijn", "van", "voor",
  "in", "op", "aan", "bij", "met", "te", "dat", "die", "dit", "deze", "er", "ook", "nog", "wel", "dan", "als", "om", "tot",
  "the", "a", "an", "and", "or", "you", "your", "we", "our", "us", "is", "are", "of", "for", "in", "on", "at", "with", "to",
  "that", "this", "these", "it", "its", "be", "also", "as", "by", "from", "can", "kan", "kunt", "kun", "will", "zal",
]);

// Topics where a reworded sentence usually changes what a customer is told.
const POLICY_STEMS = [
  "retour", "terug", "return", "refund", "ruil", "exchang", "annuler", "cancel", "betal", "pay", "pin", "contant", "cash",
  "betaal", "creditcard", "credit card", "card", "kaart", "ideal", "tikkie", "bezorg", "lever", "deliver", "verzend", "ship", "ophaal", "ophalen",
  "pick up", "pickup", "collect", "garantie", "warrant", "reserv", "booking", "afspraak", "appointment", "open", "gesloten",
  "closed", "allergi", "gluten", "lactose", "noten", "nuts", "vegan", "vegetar", "halal", "hond", "dog", "huisdier", "pet",
  "parkeer", "parking", "rolstoel", "wheelchair", "toegankelijk", "accessib", "adres", "address", "telefoon", "phone",
  "e-mail", "email", "kosten", "cost", "prijs", "price", "tarief", "rate", "fee", "gratis", "free", "korting", "discount",
  "voorwaard", "condition", "policy", "beleid", "verplicht", "required", "mandatory", "minimaal", "minimum", "maximaal",
  "maximum", "vooraf", "advance", "aanbetaling", "deposit", "cadeaubon", "gift card", "giftcard", "verzeker", "insur",
  "vergoed", "reimburs", "eigen risico", "deductible", "spoed", "emergency", "inschrijv", "regist", "wachttijd", "waiting",
  "huur", "rent", "leen", "loan", "proefrit", "test ride", "abonnement", "subscription", "opzeg", "terminat", "geldig",
  "valid", "leeftijd", "minimum age", "kinderen", "children", "student", "bestel", "order", "voorraad", "stock", "uitverkocht",
  "sold out", "beschikbaar", "available", "verkrijgbaar", "assortiment", "range",
];

// Stems match at the start of a word: "retourbeleid" and "bezorgkosten" count, "coffee" is not a "fee".
const POLICY_RE = new RegExp(`(?<![\\p{L}])(?:${POLICY_STEMS.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "iu");

function hasPolicyTopic(text: string): boolean {
  return POLICY_RE.test(text);
}

/** Words that changed between two texts, ignoring stopwords. */
function changedWords(a: string, b: string): { removed: string[]; added: string[] } {
  const count = (ws: string[]) => {
    const m = new Map<string, number>();
    for (const w of ws) m.set(w, (m.get(w) ?? 0) + 1);
    return m;
  };
  const A = count(words(a));
  const B = count(words(b));
  const removed: string[] = [];
  const added: string[] = [];
  for (const [w, n] of A) for (let i = 0; i < n - (B.get(w) ?? 0); i++) removed.push(w);
  for (const [w, n] of B) for (let i = 0; i < n - (A.get(w) ?? 0); i++) added.push(w);
  return { removed, added };
}

function wordingVerdict(oldText: string, newText: string): { meaningful: boolean; reason: string } {
  const { removed, added } = changedWords(maskNoise(oldText), maskNoise(newText));
  const negFlip = [...removed, ...added].some((w) => NEGATION.has(w));
  if (negFlip) return { meaningful: true, reason: "a negation or restriction word changed" };
  const r = removed.filter((w) => !STOPWORDS.has(w));
  const a = added.filter((w) => !STOPWORDS.has(w));
  if (r.length === 0 && a.length === 0) return { meaningful: false, reason: "only small words, case or punctuation changed" };
  // Typo fixes: every changed word has a near twin on the other side.
  const typo = (x: string, ys: string[]) => x.length >= 4 && ys.some((y) => levenshtein(x, y) <= Math.max(1, Math.floor(x.length / 4)));
  if (r.length === a.length && r.every((x) => typo(x, a)) && a.every((y) => typo(y, r))) {
    return { meaningful: false, reason: "spelling fix" };
  }
  // Look for the topic in the words that changed: "vertrouwd adres" in a reworded slogan is not an address change.
  if (hasPolicyTopic([...r, ...a].join(" "))) return { meaningful: true, reason: "wording of a policy changed" };
  return { meaningful: false, reason: "wording changed, but no value or policy topic (e.g. a slogan)" };
}

const DAY_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function attributeFor(changedKinds: Set<string>, allKeys: string[]): string {
  const days = allKeys.filter((k) => k.startsWith("weekday:")).map((k) => k.slice(8));
  const hoursLike = changedKinds.has("time") || allKeys.includes("status:closed") || changedKinds.has("status") && allKeys.some((k) => k === "status:closed");
  if (days.length && hoursLike) {
    const sorted = [...new Set(days)].sort((x, y) => DAY_ORDER.indexOf(x) - DAY_ORDER.indexOf(y));
    const label = sorted.length > 2 && DAY_ORDER.indexOf(sorted.at(-1)!) - DAY_ORDER.indexOf(sorted[0]!) === sorted.length - 1 ? `${sorted[0]}-${sorted.at(-1)}` : sorted.join(", ");
    return `opening hours (${label})`;
  }
  if (changedKinds.has("money")) return "price";
  if (changedKinds.has("time")) return "time";
  if (changedKinds.has("duration")) return "period";
  if (changedKinds.has("percent")) return "percentage";
  if (changedKinds.has("date")) return "date";
  if (changedKinds.has("phone")) return "phone number";
  if (changedKinds.has("status")) return allKeys.includes("status:closed") ? "opening status" : "availability";
  if (changedKinds.has("weekday")) return "days";
  if (changedKinds.has("number")) return "number";
  return "text";
}

/** What a record is about: its own entity, else its words minus the values, else its heading. */
function entityFor(p: Prepared, opts: DetectOptions, attribute: string): string {
  if (attribute.startsWith("opening hours") || attribute === "opening status") {
    return p.rec.entity && !/^\p{L}+dag$|day$/iu.test(p.rec.entity) ? p.rec.entity : (opts.defaultEntity ?? p.rec.context ?? "the business");
  }
  if (p.rec.entity) return p.rec.entity;
  const stripped = maskValues(p.rec.text)
    // A bracketed detail that holds a value ("(8–10 personen)", "(per 5 minuten)") is not part of the name.
    .replace(/\([^()]*\{[a-z]+\}[^()]*\)/g, " ")
    .replace(/\{[a-z]+\}/g, " ")
    .replace(/\.{2,}|…/g, " ")
    .replace(/[|:;–—•·()[\]]/g, " ")
    .replace(/\s-\s/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const letters = (stripped.match(/\p{L}/gu) ?? []).length;
  // A whole sentence is not a name; prefer the heading for those.
  if (letters >= 2 && stripped.split(" ").length <= 6) return stripped;
  return p.rec.context ?? opts.defaultEntity ?? (stripped.slice(0, 80) || "the page");
}

function setDiff(a: string[], b: string[]): string[] {
  const B = new Set(b);
  return a.filter((x) => !B.has(x));
}

export function detectChanges(oldRecords: ContentRecord[], newRecords: ContentRecord[], opts: DetectOptions = {}): DetectedChange[] {
  const olds = prepare(oldRecords);
  const news = prepare(newRecords);
  const pairs: [Prepared, Prepared][] = [];

  const pairUp = (match: (o: Prepared, n: Prepared) => boolean, keep: boolean) => {
    for (const o of olds) {
      if (o.used) continue;
      const n = news.find((x) => !x.used && match(o, x));
      if (n) {
        o.used = true;
        n.used = true;
        if (keep) pairs.push([o, n]);
      }
    }
  };

  // Identical after masking noise: nothing changed (also catches moved and re-wrapped content).
  pairUp((o, n) => o.masked === n.masked && norm(o.rec.context) === norm(n.rec.context), false);
  pairUp((o, n) => o.masked === n.masked, false);
  // Same stable key (CSV cell, JSON-LD property, definition term).
  pairUp((o, n) => !!o.rec.key && o.rec.key === n.rec.key, true);
  // Same fact: same heading, row label and words, different values.
  pairUp((o, n) => !o.rec.key && !n.rec.key && o.fact === n.fact, true);
  // Same row label under the same heading (a table row "Zondag | Gesloten" → "Zondag | 10:00 - 14:00").
  // Before the template stage: rows of different days share a template once values are masked.
  pairUp((o, n) => !!o.rec.entity && norm(o.rec.entity) === norm(n.rec.entity) && norm(o.rec.context) === norm(n.rec.context), true);
  // Same label before a colon ("Sunday: closed" → "Sunday: 12pm–5pm").
  pairUp((o, n) => !o.rec.key && !n.rec.key && labelOf(o.rec.text) !== undefined && labelOf(o.rec.text) === labelOf(n.rec.text) && norm(o.rec.context) === norm(n.rec.context), true);
  // Same template: same words, different values.
  pairUp((o, n) => !o.rec.key && !n.rec.key && o.template === n.template, true);
  // Similar wording, preferring the same heading.
  const remainingOld = olds.filter((o) => !o.used);
  const candidates: [number, Prepared, Prepared][] = [];
  for (const o of remainingOld) {
    for (const n of news) {
      if (n.used || !!o.rec.key !== !!n.rec.key) continue;
      const sim = jaccard(o.template, n.template) + (norm(o.rec.context) === norm(n.rec.context) ? 0.1 : 0);
      if (sim >= 0.5) candidates.push([sim, o, n]);
    }
  }
  candidates.sort((a, b) => b[0] - a[0]);
  for (const [, o, n] of candidates) {
    if (o.used || n.used) continue;
    o.used = true;
    n.used = true;
    pairs.push([o, n]);
  }

  // The only changed line under a heading, on both sides: a rewrite of the same line.
  const byContext = (list: Prepared[]) => {
    const m = new Map<string, Prepared[]>();
    for (const p of list) {
      if (p.used || p.rec.key || !p.rec.context) continue;
      const k = norm(p.rec.context);
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return m;
  };
  const oldCtx = byContext(olds);
  const newCtx = byContext(news);
  for (const [ctx, os] of oldCtx) {
    const ns = newCtx.get(ctx);
    if (os.length === 1 && ns?.length === 1) {
      os[0]!.used = true;
      ns[0]!.used = true;
      pairs.push([os[0]!, ns[0]!]);
    }
  }

  const out: DetectedChange[] = [];
  for (const [o, n] of pairs) {
    if (o.masked === n.masked) continue;
    const removedKeys = setDiff(o.keys, n.keys);
    const addedKeys = setDiff(n.keys, o.keys);
    let meaningful: boolean;
    let reason: string;
    const changedKinds = new Set([...removedKeys, ...addedKeys].map((k) => k.slice(0, k.indexOf(":"))));
    if (removedKeys.length || addedKeys.length) {
      meaningful = true;
      reason = "a value changed";
    } else {
      ({ meaningful, reason } = wordingVerdict(o.rec.text, n.rec.text));
    }
    const attribute = n.rec.attribute ?? o.rec.attribute ?? attributeFor(changedKinds, [...o.keys, ...n.keys]);
    const change: DetectedChange = {
      type: "updated",
      entity: entityFor(n, opts, attribute),
      entityFromPage: !!n.rec.entity,
      attribute,
      oldText: o.rec.text,
      newText: n.rec.text,
      oldKeys: o.keys,
      newKeys: n.keys,
      factKey: n.fact,
      meaningful,
      reason,
    };
    const ctx = n.rec.context ?? o.rec.context;
    if (ctx !== undefined) change.context = ctx;
    out.push(change);
  }

  const single = (p: Prepared, type: "added" | "removed"): DetectedChange => {
    const kinds = new Set(p.keys.filter((k) => !k.startsWith("number:")).map((k) => k.slice(0, k.indexOf(":"))));
    const attribute = p.rec.attribute ?? attributeFor(kinds, p.keys);
    const hasValue = kinds.size > 0;
    const meaningful = hasValue || hasPolicyTopic(p.rec.text);
    const change: DetectedChange = {
      type,
      entity: entityFor(p, opts, attribute),
      entityFromPage: !!p.rec.entity,
      attribute,
      oldText: type === "removed" ? p.rec.text : null,
      newText: type === "added" ? p.rec.text : null,
      oldKeys: type === "removed" ? p.keys : [],
      newKeys: type === "added" ? p.keys : [],
      factKey: p.fact,
      meaningful,
      reason: meaningful ? (hasValue ? `a line with a value was ${type}` : `a policy line was ${type}`) : `a line without values or policy topic was ${type}`,
    };
    if (p.rec.context !== undefined) change.context = p.rec.context;
    return change;
  };
  // A product card that appears or disappears as a whole (its heading and the lines under it) is one change.
  const emitLeftovers = (list: Prepared[], type: "added" | "removed") => {
    const left = list.filter((p) => !p.used);
    const consumed = new Set<Prepared>();
    for (const heading of left) {
      const members = left.filter((p) => p !== heading && p.rec.context !== undefined && p.rec.context === heading.rec.text);
      if (members.length === 0) continue;
      consumed.add(heading);
      for (const m of members) consumed.add(m);
      const keys = [...new Set(members.flatMap((m) => m.keys))];
      const merged: Prepared = {
        rec: { text: members.map((m) => m.rec.text).join(" · "), context: heading.rec.text, entity: heading.rec.text },
        masked: members.map((m) => m.masked).join(" · "),
        template: members.map((m) => m.template).join(" · "),
        keys,
        fact: `${norm(heading.rec.text)}|card`,
        used: true,
      };
      out.push(single(merged, type));
    }
    for (const p of left) if (!consumed.has(p)) out.push(single(p, type));
  };
  emitLeftovers(olds, "removed");
  emitLeftovers(news, "added");
  return out;
}

export interface RecordFact {
  factKey: string;
  entity: string;
  attribute: string;
  valueText: string;
  valueKeys: string[];
}

/**
 * The facts on a page right now: every line that holds a value (price, time, period, status...)
 * plus every keyed record (CSV cell, JSON-LD property, FAQ answer). Used for the version history
 * and for spot checks of facts that did not change.
 */
export function recordFacts(records: ContentRecord[], opts: DetectOptions = {}): RecordFact[] {
  const out: RecordFact[] = [];
  for (const p of prepare(records)) {
    const kinds = new Set(p.keys.filter((k) => !k.startsWith("number:")).map((k) => k.slice(0, k.indexOf(":"))));
    if (kinds.size === 0 && !p.rec.key) continue;
    const attribute = p.rec.attribute ?? attributeFor(kinds, p.keys);
    out.push({
      factKey: p.fact,
      entity: entityFor(p, opts, attribute),
      attribute,
      valueText: p.rec.text,
      valueKeys: kinds.size ? p.keys : [`text:${p.masked}`],
    });
  }
  return out;
}
