/**
 * HTML → content records. Removes what is never a fact (scripts, navigation, cookie banners, ads,
 * hidden elements, form controls) and turns the rest into one record per visible line, table row
 * or definition, each with the nearest heading as context.
 */
import * as cheerio from "cheerio";
import type { ContentRecord } from "../types.ts";

export interface HtmlOptions {
  /** Only look inside elements matching this selector. */
  includeSelector?: string | undefined;
  /** Extra selectors to drop (per source, from the config). */
  ignoreSelectors?: string[] | undefined;
}

const REMOVE = [
  "head", "script", "style", "noscript", "template", "svg", "canvas", "iframe", "object", "embed", "video", "audio",
  "nav", "[role=navigation]", "[hidden]", "[aria-hidden=true]", "[data-afterimage-ignore]",
  "button", "select", "input", "textarea", "dialog:not([open])",
].join(",");

// Class or id tokens that mark ads, consent banners and live counters. Matched per token, so
// "product-head" or "shadow-lg" are not mistaken for ads.
const NOISE_TOKEN =
  /^(ad|ads|adv|advert|adverts|advertisement|advertentie|advertenties|advertising|sponsor|sponsored|gesponsord|banner-ad)$|^ads?[-_]|[-_]ads?$|cookie|consent|gdpr|^cmp[-_]|newsletter-popup|popup-newsletter|visitor-count|view-count|live-counter|live-visitors/i;

const HEADING = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const BLOCK = new Set([
  "p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "dt", "dd", "blockquote", "figcaption", "figure",
  "address", "pre", "caption", "label", "div", "section", "article", "aside", "header", "footer", "main", "ul", "ol",
  "dl", "table", "tr", "tbody", "thead", "tfoot", "form", "fieldset", "details", "summary", "body", "html", "br", "hr",
  "legend", "menu", "hgroup", "search",
]);

interface Node {
  type: string;
  name?: string;
  data?: string;
  children?: Node[];
  attribs?: Record<string, string>;
}

export function cleanText(s: string): string {
  return s.replace(/[\u00a0\u2000-\u200b\u202f\u205f\u3000]/g, " ").replace(/\s+/g, " ").trim();
}

function isBlock(n: Node): boolean {
  return n.type === "tag" && n.name !== undefined && BLOCK.has(n.name);
}

function hasBlockDescendant(n: Node): boolean {
  return (n.children ?? []).some((c) => isBlock(c) || hasBlockDescendant(c));
}

/** Text of a node, with block children separated by spaces. */
function textOf(n: Node): string {
  if (n.type === "text") return n.data ?? "";
  if (n.type !== "tag" && n.type !== "root") return "";
  if (n.name === "br") return " ";
  const inner = (n.children ?? []).map(textOf).join("");
  return isBlock(n) ? ` ${inner} ` : inner;
}

/** Text of the inline (non-block) children only. */
function directText(n: Node): string {
  return (n.children ?? []).filter((c) => !isBlock(c)).map(textOf).join("");
}

export function extractHtml(html: string, opts: HtmlOptions = {}): ContentRecord[] {
  const $ = cheerio.load(html);
  $(REMOVE).remove();
  for (const sel of opts.ignoreSelectors ?? []) $(sel).remove();
  $("[class],[id]").each((_, el) => {
    const attribs = (el as unknown as Node).attribs ?? {};
    const tokens = `${attribs.class ?? ""} ${attribs.id ?? ""}`.split(/\s+/).filter(Boolean);
    if (tokens.some((t) => NOISE_TOKEN.test(t))) $(el).remove();
  });

  const roots: Node[] = opts.includeSelector
    ? ($(opts.includeSelector).toArray() as unknown as Node[])
    : [$.root()[0] as unknown as Node];

  const out: ContentRecord[] = [];
  let context: string | undefined;

  const emit = (text: string, extra: Partial<ContentRecord> = {}) => {
    const t = cleanText(text);
    if (!t) return;
    const last = out.at(-1);
    if (last && last.text === t) return;
    const rec: ContentRecord = { text: t, ...extra };
    if (context !== undefined && rec.context === undefined) rec.context = context;
    out.push(rec);
  };

  const walk = (n: Node): void => {
    if (n.type !== "tag" && n.type !== "root") return;
    const name = n.name ?? "";
    if (HEADING.has(name)) {
      const t = cleanText(textOf(n));
      if (t) {
        emit(t);
        context = t;
      }
      return;
    }
    if (name === "tr") {
      const cells = (n.children ?? []).filter((c) => c.type === "tag" && (c.name === "td" || c.name === "th"));
      if (cells.length && cells.every((c) => c.name === "th")) return; // header row
      const parts = cells.map((c) => cleanText(textOf(c))).filter(Boolean);
      if (parts.length) emit(parts.join(" | "), { entity: parts[0]! });
      return;
    }
    if (name === "dl") {
      let term: string | undefined;
      for (const c of n.children ?? []) {
        if (c.type !== "tag") continue;
        // <dl><div><dt/><dd/></div></dl> is allowed too.
        const items = c.name === "div" ? (c.children ?? []).filter((x) => x.type === "tag") : [c];
        for (const it of items) {
          if (it.name === "dt") term = cleanText(textOf(it));
          else if (it.name === "dd") {
            const desc = cleanText(textOf(it));
            if (term) emit(`${term}: ${desc}`, { entity: term, key: `dl:${(context ?? "").toLowerCase()}:${term.toLowerCase()}` });
            else emit(desc);
          }
        }
      }
      return;
    }
    if (!hasBlockDescendant(n)) {
      if (name !== "root") emit(textOf(n));
      else for (const c of n.children ?? []) walk(c);
      return;
    }
    // Mixed content: the element's own inline text is one record, then its block children.
    const own = directText(n);
    if (cleanText(own)) emit(own);
    for (const c of n.children ?? []) if (isBlock(c) || hasBlockDescendant(c)) walk(c);
  };

  for (const r of roots) walk(r);
  return out;
}
