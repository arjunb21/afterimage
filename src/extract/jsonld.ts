/**
 * schema.org JSON-LD → content records. Reads products (price, availability), businesses
 * (opening hours, telephone, address) and FAQ pages. Each record has a stable key, so a price change
 * is matched to the same product even when the page around it is rebuilt.
 */
import * as cheerio from "cheerio";
import type { ContentRecord } from "../types.ts";
import { cleanText } from "./html.ts";

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
type Obj = Record<string, Json>;

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const SHORT_DAYS: Record<string, string> = { mo: "Monday", tu: "Tuesday", we: "Wednesday", th: "Thursday", fr: "Friday", sa: "Saturday", su: "Sunday" };

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const asArray = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const str = (v: Json | undefined): string | undefined => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);
const keyPart = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const tail = (v: string) => v.replace(/^https?:\/\/schema\.org\//i, "").replace(/^schema:/i, "");

function types(o: Obj): string[] {
  return asArray(o["@type"]).map((t) => tail(String(t)));
}

function formatPrice(price: Json | undefined, currency: Json | undefined): string | undefined {
  const p = str(price);
  if (p === undefined) return undefined;
  const n = Number(p.replace(",", "."));
  const cur = str(currency)?.toUpperCase() ?? "EUR";
  if (!Number.isFinite(n)) return p;
  return cur === "EUR" ? `€${n.toFixed(2)}` : `${cur} ${n.toFixed(2)}`;
}

function availabilityText(v: Json | undefined): string | undefined {
  const s = str(v);
  if (!s) return undefined;
  return tail(s)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace("sold out", "sold out");
}

const hhmm = (s: string | undefined) => (s ? s.slice(0, 5) : undefined);

function hoursText(day: string, opens: string | undefined, closes: string | undefined): string {
  if (!opens || !closes || (opens.startsWith("00:00") && closes.startsWith("00:00"))) return `${day}: closed`;
  return `${day}: ${hhmm(opens)} - ${hhmm(closes)}`;
}

function expandDayToken(token: string): string[] {
  const t = token.trim().toLowerCase();
  const range = /^([a-z]{2})\s*-\s*([a-z]{2})$/.exec(t);
  if (range) {
    const a = DAYS.indexOf(SHORT_DAYS[range[1]!] ?? "");
    const b = DAYS.indexOf(SHORT_DAYS[range[2]!] ?? "");
    if (a < 0 || b < 0) return [];
    const out: string[] = [];
    for (let i = a; ; i = (i + 1) % 7) {
      out.push(DAYS[i]!);
      if (i === b || out.length > 7) break;
    }
    return out;
  }
  const one = SHORT_DAYS[t.slice(0, 2)];
  return one ? [one] : [];
}

function collectObjects(node: Json, out: Obj[]): void {
  if (Array.isArray(node)) {
    for (const n of node) collectObjects(n, out);
    return;
  }
  if (!isObj(node)) return;
  if (node["@graph"]) collectObjects(node["@graph"], out);
  if (node["@type"]) out.push(node);
}

export function extractJsonLd(input: string): ContentRecord[] {
  const blocks: string[] = [];
  const trimmed = input.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) blocks.push(trimmed);
  else {
    const $ = cheerio.load(input);
    $('script[type="application/ld+json"]').each((_, el) => {
      blocks.push($(el).text());
    });
  }

  const objects: Obj[] = [];
  for (const b of blocks) {
    try {
      collectObjects(JSON.parse(b) as Json, objects);
    } catch {
      // A broken block on someone else's page is not our error; skip it.
    }
  }

  const out: ContentRecord[] = [];
  const seen = new Set<string>();
  const push = (r: ContentRecord) => {
    if (r.key && seen.has(r.key)) return;
    if (r.key) seen.add(r.key);
    out.push(r);
  };

  for (const o of objects) {
    const t = types(o);
    const name = str(o.name) ?? "";

    if (t.includes("Product") || (o.offers !== undefined && !t.includes("Event"))) {
      for (const offer of asArray(o.offers).filter(isObj)) {
        const price =
          formatPrice(offer.price, offer.priceCurrency) ??
          (offer.lowPrice !== undefined
            ? `${formatPrice(offer.lowPrice, offer.priceCurrency)} - ${formatPrice(offer.highPrice ?? offer.lowPrice, offer.priceCurrency)}`
            : undefined);
        if (price) push({ key: `jsonld:product:${keyPart(name)}:price`, entity: name, attribute: "price", text: price });
        const avail = availabilityText(offer.availability);
        if (avail) push({ key: `jsonld:product:${keyPart(name)}:availability`, entity: name, attribute: "availability", text: avail });
      }
    }

    if (t.includes("FAQPage")) {
      for (const q of asArray(o.mainEntity).filter(isObj)) {
        const question = str(q.name);
        const answer = isObj(q.acceptedAnswer) ? str(q.acceptedAnswer.text) : undefined;
        if (question && answer) {
          push({ key: `jsonld:faq:${keyPart(question)}`, entity: question, attribute: "answer", text: cleanText(cheerio.load(answer).text()) });
        }
      }
    }

    const isBusiness = o.openingHoursSpecification !== undefined || o.openingHours !== undefined || o.telephone !== undefined || o.address !== undefined;
    if (isBusiness && !t.includes("Product")) {
      const base = `jsonld:business:${keyPart(name)}`;
      const tel = str(o.telephone);
      if (tel) push({ key: `${base}:telephone`, entity: name, attribute: "telephone", text: tel });
      if (isObj(o.address)) {
        const a = o.address;
        const text = [str(a.streetAddress), [str(a.postalCode), str(a.addressLocality)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
        if (text) push({ key: `${base}:address`, entity: name, attribute: "address", text });
      }
      for (const spec of asArray(o.openingHoursSpecification).filter(isObj)) {
        const days = asArray(spec.dayOfWeek).map((d) => tail(String(d)));
        const from = str(spec.validFrom);
        for (const day of days) {
          if (!DAYS.includes(day)) continue;
          const suffix = from ? ` from ${from}` : "";
          push({
            key: `${base}:hours:${day.toLowerCase()}${from ? `:${from}` : ""}`,
            entity: name,
            attribute: `opening hours (${day.toLowerCase()})${suffix}`,
            text: hoursText(day, str(spec.opens), str(spec.closes)),
          });
        }
      }
      for (const line of asArray(o.openingHours).map((x) => str(x)).filter((x): x is string => !!x)) {
        // "Mo-Fr 09:00-18:00" or "Sa 10:00-16:00"
        const m = /^([A-Za-z,\s-]+?)\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(line.trim());
        if (!m) continue;
        for (const tok of m[1]!.split(",")) {
          for (const day of expandDayToken(tok)) {
            push({ key: `${base}:hours:${day.toLowerCase()}`, entity: name, attribute: `opening hours (${day.toLowerCase()})`, text: hoursText(day, m[2], m[3]) });
          }
        }
      }
    }
  }
  return out;
}
