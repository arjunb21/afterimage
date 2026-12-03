/**
 * Finds the "values" in a piece of Dutch or English text (prices, times, weekdays, dates, durations,
 * percentages, phone numbers, status words) and writes each one in a single canonical form, so that
 * "€24,00", "24 euro" and "twenty-four euros" all become `money:24.00`.
 *
 * Both change detection and the judge use this: a change is "the values in this line changed", and an
 * answer is "up to date" when it contains the new value. Everything here is deterministic.
 */

export type ValueKind =
  | "money"
  | "time"
  | "weekday"
  | "date"
  | "duration"
  | "percent"
  | "phone"
  | "status"
  | "number";

export interface ExtractedValue {
  kind: ValueKind;
  /** Canonical form, e.g. "24.00", "14:00", "mon", "12-24", "30d", "closed". */
  canonical: string;
  /** The text as it appeared. */
  raw: string;
  index: number;
  end: number;
}

// Letters or digits on either side mean we are inside a longer word or number.
const B = "(?<![\\p{L}\\p{N}])";
const E = "(?![\\p{L}\\p{N}])";

// ---------------------------------------------------------------------------------------------
// Number words (only used next to a unit such as "euro" or "dagen": "een taart" is not the number 1)

const NL_UNITS: Record<string, number> = {
  nul: 0, een: 1, één: 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, negen: 9,
};
const NL_TEENS: Record<string, number> = {
  tien: 10, elf: 11, twaalf: 12, dertien: 13, veertien: 14, vijftien: 15, zestien: 16, zeventien: 17,
  achttien: 18, negentien: 19,
};
const NL_TENS: Record<string, number> = {
  twintig: 20, dertig: 30, veertig: 40, vijftig: 50, zestig: 60, zeventig: 70, tachtig: 80, negentig: 90,
};
const EN_UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
};
const EN_TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19,
};
const EN_TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

export function parseNumberWord(input: string): number | undefined {
  const w = input.toLowerCase().trim().replace(/\s+/g, " ");
  if (w === "honderd" || w === "hundred" || w === "a hundred" || w === "one hundred") return 100;
  const simple = NL_UNITS[w] ?? NL_TEENS[w] ?? NL_TENS[w] ?? EN_UNITS[w] ?? EN_TEENS[w] ?? EN_TENS[w];
  if (simple !== undefined) return simple;
  // Dutch compounds: "zevenentwintig", "tweeëntwintig".
  const nl = /^(een|één|twee|drie|vier|vijf|zes|zeven|acht|negen)(?:en|ën)(twintig|dertig|veertig|vijftig|zestig|zeventig|tachtig|negentig)$/u.exec(w);
  if (nl) return (NL_TENS[nl[2]!] ?? 0) + (NL_UNITS[nl[1]!] ?? 0);
  // English compounds: "twenty-seven", "twenty seven".
  const en = /^(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ](one|two|three|four|five|six|seven|eight|nine)$/.exec(w);
  if (en) return (EN_TENS[en[1]!] ?? 0) + (EN_UNITS[en[2]!] ?? 0);
  return undefined;
}

const NUM_WORD_SRC = (() => {
  const nlUnit = "een|één|twee|drie|vier|vijf|zes|zeven|acht|negen";
  const nlTens = "twintig|dertig|veertig|vijftig|zestig|zeventig|tachtig|negentig";
  const enUnit = "one|two|three|four|five|six|seven|eight|nine";
  const enTens = "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety";
  return [
    `(?:${nlUnit})(?:en|ën)(?:${nlTens})`,
    `(?:${enTens})[- ](?:${enUnit})`,
    "honderd|hundred",
    nlTens, enTens,
    "tien|elf|twaalf|dertien|veertien|vijftien|zestien|zeventien|achttien|negentien",
    "ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen",
    "twee|drie|vier|vijf|zes|zeven|acht|negen",
    "one|two|three|four|five|six|seven|eight|nine",
  ].join("|");
})();

/** "1.250,00" / "1,250.00" / "24,50" / "24.5" / "24,-" → number. */
export function parseAmount(raw: string): number | undefined {
  let s = raw.replace(/\s/g, "").replace(/,-$|\.-$/, "");
  if (s === "") return undefined;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? "," : ".";
    const thousands = decimal === "," ? "." : ",";
    s = s.split(thousands).join("").replace(decimal, ".");
  } else if (lastComma >= 0) {
    // "1,250" with a group of exactly three digits is a thousands separator; "24,50" is a decimal.
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (lastDot >= 0) {
    // "1.250" is Dutch for 1250 (amounts never have three decimals); "24.50" is a decimal.
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function amountOrWord(raw: string): number | undefined {
  return /\d/.test(raw) ? parseAmount(raw) : parseNumberWord(raw);
}

// ---------------------------------------------------------------------------------------------
// Names

const WEEKDAYS: [canonical: string, full: string[], abbr: string[]][] = [
  ["mon", ["maandag", "maandagen", "monday", "mondays"], ["ma", "mon"]],
  ["tue", ["dinsdag", "dinsdagen", "tuesday", "tuesdays"], ["di", "tue", "tues"]],
  ["wed", ["woensdag", "woensdagen", "wednesday", "wednesdays"], ["wo", "wed"]],
  ["thu", ["donderdag", "donderdagen", "thursday", "thursdays"], ["do", "thu", "thur", "thurs"]],
  ["fri", ["vrijdag", "vrijdagen", "friday", "fridays"], ["vr", "fri"]],
  ["sat", ["zaterdag", "zaterdagen", "saturday", "saturdays"], ["za", "sat"]],
  ["sun", ["zondag", "zondagen", "sunday", "sundays"], ["zo", "sun"]],
];
const DAY_ORDER = WEEKDAYS.map((d) => d[0]);
const FULL_DAY = new Map<string, string>();
const ABBR_DAY = new Map<string, string>();
for (const [c, full, abbr] of WEEKDAYS) {
  for (const f of full) FULL_DAY.set(f, c);
  for (const a of abbr) ABBR_DAY.set(a, c);
}
const FULL_DAY_SRC = [...FULL_DAY.keys()].sort((a, b) => b.length - a.length).join("|");
const ABBR_DAY_SRC = [...ABBR_DAY.keys()].sort((a, b) => b.length - a.length).join("|");

const MONTHS: Record<string, number> = {
  januari: 1, january: 1, jan: 1,
  februari: 2, february: 2, feb: 2,
  maart: 3, march: 3, mrt: 3, mar: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, june: 6, jun: 6,
  juli: 7, july: 7, jul: 7,
  augustus: 8, august: 8, aug: 8,
  september: 9, sept: 9, sep: 9,
  oktober: 10, october: 10, okt: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};
const MONTH_SRC = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");

function dayFromToken(token: string): string | undefined {
  const t = token.toLowerCase().replace(/\.$/, "");
  return FULL_DAY.get(t) ?? ABBR_DAY.get(t);
}

function dayRange(from: string, to: string): string[] {
  const a = DAY_ORDER.indexOf(from);
  const b = DAY_ORDER.indexOf(to);
  if (a < 0 || b < 0) return [];
  const out: string[] = [];
  for (let i = a; ; i = (i + 1) % 7) {
    out.push(DAY_ORDER[i]!);
    if (i === b || out.length > 7) break;
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");
const money = (n: number) => n.toFixed(2);
const plainNumber = (n: number) => String(Number(n.toFixed(4)));

// ---------------------------------------------------------------------------------------------
// The scanner: rules run in priority order, and a span claimed by an earlier rule is not re-read.

interface Rule {
  re: RegExp;
  emit: (m: RegExpExecArray) => { kind: ValueKind; canonical: string }[] | undefined;
}

const AMOUNT = "\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?(?:,-)?";
const CURRENCY_AFTER = "euros?|eur|€";

const RULES: Rule[] = [
  // Phone numbers (Dutch): +31 20 123 4567, 020-123 4567, 06-12345678.
  {
    re: new RegExp(`${B}(\\+31|0031|0)[\\s-]?(?:\\(0\\))?(\\d(?:[\\s-]?\\d){8})${E}`, "gu"),
    emit: (m) => [{ kind: "phone", canonical: "+31" + m[2]!.replace(/\D/g, "") }],
  },
  // Money with the currency first: €24, € 24,00, EUR 24.50, € 24,-
  {
    re: new RegExp(`(?:€|${B}eur${E}|${B}euro${E})\\s?(${AMOUNT})`, "giu"),
    emit: (m) => {
      const n = parseAmount(m[1]!);
      return n === undefined ? undefined : [{ kind: "money", canonical: money(n) }];
    },
  },
  // Money with the currency after: 24 euro, 24,- euro, zevenentwintig euro, twenty-seven euros
  {
    re: new RegExp(`${B}(${AMOUNT}|${NUM_WORD_SRC})\\s?(?:${CURRENCY_AFTER})${E}`, "giu"),
    emit: (m) => {
      const n = amountOrWord(m[1]!);
      return n === undefined ? undefined : [{ kind: "money", canonical: money(n) }];
    },
  },
  // Dates: 2026-12-24
  {
    re: new RegExp(`${B}(\\d{4})-(\\d{1,2})-(\\d{1,2})${E}`, "gu"),
    emit: (m) => date(Number(m[2]), Number(m[3])),
  },
  // Dates: 24-12-2026, 24/12/2026, 24.12.2026
  {
    re: new RegExp(`${B}(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{4}|\\d{2})${E}`, "gu"),
    emit: (m) => date(Number(m[2]), Number(m[1])),
  },
  // Dates: 24 december, 24th of December, 1e januari
  {
    re: new RegExp(`${B}(\\d{1,2})(?:st|nd|rd|th|e|ste|de)?(?:\\s+of)?\\s+(${MONTH_SRC})\\.?${E}`, "giu"),
    emit: (m) => date(MONTHS[m[2]!.toLowerCase()] ?? 0, Number(m[1])),
  },
  // Dates: December 24th
  {
    re: new RegExp(`${B}(${MONTH_SRC})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?${E}`, "giu"),
    emit: (m) => date(MONTHS[m[1]!.toLowerCase()] ?? 0, Number(m[2])),
  },
  // Durations: binnen 48 uur, within 30 days, 2 weken, two weeks, 14 werkdagen
  {
    re: new RegExp(
      `${B}(?:(binnen|within|in|maximaal|minimaal|max\\.?|min\\.?|ruim|uiterlijk)\\s+)?(\\d+|${NUM_WORD_SRC})\\s?(werkdagen|business days|working days|dagen|dag|days?|weken|week|weeks|maanden|maand|months?|jaren|jaar|years?|uur|hours?)${E}(?=\\s+(voor\\s+(?:je\\s+|jouw\\s+|uw\\s+|de\\s+)?(?:afspraak|behandeling|aanvang|aankomst|vertrek|levering|start|begin)|van\\s+tevoren|vooraf|tevoren|ervoor)${E}|)`,
      "giu",
    ),
    emit: (m) => {
      const n = amountOrWord(m[2]!);
      if (n === undefined) return undefined;
      const unit = m[3]!.toLowerCase();
      if (unit === "uur" || unit.startsWith("hour")) {
        // "17 uur" is a time of day in Dutch. "binnen 48 uur", "tot 24 uur voor je afspraak" and
        // numbers above 24 are durations.
        if (!m[1] && !m[4] && n <= 24 && unit === "uur") return undefined;
        return [{ kind: "duration", canonical: `${n}h` }];
      }
      if (unit.includes("werk") || unit.includes("business") || unit.includes("working")) {
        return [{ kind: "duration", canonical: `${n}wd` }];
      }
      if (unit.startsWith("dag") || unit.startsWith("day")) return [{ kind: "duration", canonical: `${n}d` }];
      if (unit.startsWith("we")) return [{ kind: "duration", canonical: `${n * 7}d` }];
      if (unit.startsWith("maand") || unit.startsWith("month")) return [{ kind: "duration", canonical: `${n}mo` }];
      return [{ kind: "duration", canonical: `${n}y` }];
    },
  },
  // "een jaar", "a month", "één dag": one unit, written with an article. Not "once a week" or
  // "twee keer per dag", which are frequencies.
  {
    re: new RegExp(`(?<!(?:once|twice|times|keer|per|elke|every|each)\\s+)${B}(een|één|a|an)\\s+(jaar|maand|week|dag|year|month|week|day)${E}`, "giu"),
    emit: (m) => {
      const unit = m[2]!.toLowerCase();
      if (unit === "jaar" || unit === "year") return [{ kind: "duration", canonical: "1y" }];
      if (unit === "maand" || unit === "month") return [{ kind: "duration", canonical: "1mo" }];
      if (unit === "week") return [{ kind: "duration", canonical: "7d" }];
      return [{ kind: "duration", canonical: "1d" }];
    },
  },
  // Percentages: 10%, 15 procent, fifteen percent
  {
    re: new RegExp(`${B}(\\d+(?:[.,]\\d+)?|${NUM_WORD_SRC})\\s?(%|procent|percent|pct)(?![\\p{L}])`, "giu"),
    emit: (m) => {
      const n = amountOrWord(m[1]!);
      return n === undefined ? undefined : [{ kind: "percent", canonical: plainNumber(n) }];
    },
  },
  // Times with am/pm: 2pm, 2 p.m., 5:30 PM, 9 am
  {
    re: new RegExp(`${B}(\\d{1,2})(?:[:.](\\d{2}))?\\s?(a\\.?\\s?m|p\\.?\\s?m)\\.?(?![\\p{L}])`, "giu"),
    emit: (m) => {
      let h = Number(m[1]);
      const min = Number(m[2] ?? 0);
      if (h < 1 || h > 12 || min > 59) return undefined;
      const pm = m[3]!.toLowerCase().startsWith("p");
      if (h === 12) h = pm ? 12 : 0;
      else if (pm) h += 12;
      return [{ kind: "time", canonical: `${pad(h)}:${pad(min)}` }];
    },
  },
  // Dotted time ranges: 09.00 - 17.00, 9.30–17.30
  {
    re: new RegExp(`${B}([01]?\\d|2[0-3])\\.([0-5]\\d)\\s*(?:-|–|—|tot|to|until|till)\\s*([01]?\\d|2[0-3])\\.([0-5]\\d)${E}`, "giu"),
    emit: (m) => [
      { kind: "time", canonical: `${pad(Number(m[1]))}:${m[2]}` },
      { kind: "time", canonical: `${pad(Number(m[3]))}:${m[4]}` },
    ],
  },
  // Colon times: 14:00, 9:30
  {
    re: new RegExp(`${B}([01]?\\d|2[0-3]):([0-5]\\d)${E}`, "gu"),
    emit: (m) => [{ kind: "time", canonical: `${pad(Number(m[1]))}:${m[2]}` }],
  },
  // 14h00, 9h, 9u, 14u30
  {
    re: new RegExp(`${B}([01]?\\d|2[0-3])[hu]([0-5]\\d)?${E}`, "giu"),
    emit: (m) => [{ kind: "time", canonical: `${pad(Number(m[1]))}:${m[2] ?? "00"}` }],
  },
  // Dotted times with a hint around them: "om 14.00", "14.00 uur", "from 9.30"
  {
    re: new RegExp(
      `(?:${B}(?:om|tot|vanaf|van|na|from|at|until|till|opens?|closes?|sluit|sluiten|opent|open)\\s+)([01]?\\d|2[0-3])\\.([0-5]\\d)${E}|${B}([01]?\\d|2[0-3])\\.([0-5]\\d)(?=\\s?(?:uur|u|h|hrs|hours)${E})`,
      "giu",
    ),
    emit: (m) => {
      const h = Number(m[1] ?? m[3]);
      const min = m[2] ?? m[4]!;
      return [{ kind: "time", canonical: `${pad(h)}:${min}` }];
    },
  },
  // "17 uur" (Dutch for 5 pm); durations such as "binnen 48 uur" were claimed above.
  {
    re: new RegExp(`${B}([01]?\\d|2[0-4])\\s?uur${E}`, "giu"),
    emit: (m) => [{ kind: "time", canonical: `${pad(Number(m[1]) % 24)}:00` }],
  },
  // Weekday ranges: ma t/m vr, Mon–Fri, maandag tot en met woensdag
  {
    re: new RegExp(
      `${B}(${FULL_DAY_SRC}|${ABBR_DAY_SRC})\\.?\\s*(?:-|–|—|t/m|tot en met|tot|through|thru|to|until|till)\\s*(${FULL_DAY_SRC}|${ABBR_DAY_SRC})\\.?(?![\\p{L}])`,
      "giu",
    ),
    emit: (m) => {
      const a = dayFromToken(m[1]!);
      const b = dayFromToken(m[2]!);
      if (!a || !b) return undefined;
      return dayRange(a, b).map((d) => ({ kind: "weekday" as const, canonical: d }));
    },
  },
  // Full weekday names
  {
    re: new RegExp(`${B}(${FULL_DAY_SRC})${E}`, "giu"),
    emit: (m) => [{ kind: "weekday", canonical: FULL_DAY.get(m[1]!.toLowerCase())! }],
  },
  // Abbreviated weekdays only when they look like a schedule: "Za. 10:00", "Sun: closed", "ma 9-17".
  {
    re: new RegExp(`${B}(${ABBR_DAY_SRC})(?=\\.?\\s*:|\\.?\\s+\\d|\\.\\s)`, "giu"),
    emit: (m) => [{ kind: "weekday", canonical: ABBR_DAY.get(m[1]!.toLowerCase())! }],
  },
  // Status words. "niet op voorraad" must be read before "op voorraad".
  {
    re: new RegExp(
      `${B}(?:uitverkocht|sold out|out of stock|niet (?:meer )?(?:op voorraad|leverbaar|beschikbaar|verkrijgbaar)|not (?:in stock|available)|unavailable|no longer available)${E}`,
      "giu",
    ),
    emit: () => [{ kind: "status", canonical: "out_of_stock" }],
  },
  {
    re: new RegExp(`${B}(?:op voorraad|in stock|leverbaar|available|beschikbaar)${E}`, "giu"),
    emit: () => [{ kind: "status", canonical: "in_stock" }],
  },
  {
    re: new RegExp(`${B}(?:gesloten|closed|dicht)${E}`, "giu"),
    emit: () => [{ kind: "status", canonical: "closed" }],
  },
  // Every other number.
  {
    re: new RegExp(`${B}(\\d+(?:[.,]\\d+)?)${E}`, "gu"),
    emit: (m) => {
      const n = parseAmount(m[1]!);
      return n === undefined ? undefined : [{ kind: "number", canonical: plainNumber(n) }];
    },
  },
];

function date(month: number, day: number): { kind: ValueKind; canonical: string }[] | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  return [{ kind: "date", canonical: `${pad(month)}-${pad(day)}` }];
}

export function extractValues(input: string): ExtractedValue[] {
  const text = input.normalize("NFKC");
  const claimed: [number, number][] = [];
  const out: ExtractedValue[] = [];
  const overlaps = (s: number, e: number) => claimed.some(([a, b]) => s < b && e > a);

  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(text)) !== null) {
      if (m[0].length === 0) {
        rule.re.lastIndex++;
        continue;
      }
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(start, end)) continue;
      const values = rule.emit(m);
      if (!values || values.length === 0) continue;
      claimed.push([start, end]);
      for (const v of values) out.push({ ...v, raw: m[0], index: start, end });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

/** `kind:canonical` strings in text order, without duplicates. */
export function valueKeys(values: ExtractedValue[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const k = `${v.kind}:${v.canonical}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

/** The text with every value replaced by a marker of its kind, e.g. "Groot {money}". */
export function maskValues(text: string, values = extractValues(text)): string {
  const norm = text.normalize("NFKC");
  let out = "";
  let pos = 0;
  const spans = [...new Map(values.map((v) => [v.index, v])).values()].sort((a, b) => a.index - b.index);
  for (const v of spans) {
    if (v.index < pos) continue;
    out += norm.slice(pos, v.index) + `{${v.kind}}`;
    pos = v.end;
  }
  return out + norm.slice(pos);
}

/** Human-friendly rendering of a value key, for reports: "money:27.00" → "€27.00". */
export function displayValue(key: string): string {
  const i = key.indexOf(":");
  const kind = key.slice(0, i);
  const v = key.slice(i + 1);
  switch (kind) {
    case "money":
      return `€${v}`;
    case "percent":
      return `${v}%`;
    case "duration":
      return v.replace(/(\d+)d$/, "$1 days").replace(/(\d+)wd$/, "$1 working days").replace(/(\d+)h$/, "$1 hours").replace(/(\d+)mo$/, "$1 months").replace(/(\d+)y$/, "$1 years");
    case "status":
      return v.replace(/_/g, " ");
    case "weekday":
      return v.charAt(0).toUpperCase() + v.slice(1);
    default:
      return v;
  }
}
