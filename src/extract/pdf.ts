/** PDF (e.g. a price list) → one record per line of text, with the last heading-like line as context. */
import { extractText, getDocumentProxy } from "unpdf";
import type { ContentRecord } from "../types.ts";
import { cleanText } from "./html.ts";
import { extractValues } from "../normalise/values.ts";

function looksLikeHeading(line: string): boolean {
  if (line.length > 60 || /[.:;]$/.test(line)) return false;
  return extractValues(line).every((v) => v.kind === "number") && /\p{L}{3,}/u.test(line);
}

export async function extractPdf(bytes: Uint8Array | ArrayBuffer): Promise<ContentRecord[]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = Array.isArray(text) ? text : [text];
  const out: ContentRecord[] = [];
  let context: string | undefined;
  for (const page of pages) {
    for (const raw of page.split(/\r?\n/)) {
      const line = cleanText(raw);
      if (!line) continue;
      const rec: ContentRecord = { text: line };
      if (context !== undefined) rec.context = context;
      out.push(rec);
      if (looksLikeHeading(line)) context = line;
    }
  }
  return out;
}
