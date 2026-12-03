/** CSV / spreadsheet export → one record per cell, named by the row's key column. */
import { parse } from "csv-parse/sync";
import type { ContentRecord } from "../types.ts";
import { cleanText } from "./html.ts";

export interface CsvOptions {
  /** Column that names each row; default: the first column. */
  keyColumn?: string | undefined;
}

function guessDelimiter(firstLine: string): string {
  const counts: [string, number][] = [";", ",", "\t", "|"].map((d) => [d, firstLine.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![1] > 0 ? counts[0]![0] : ",";
}

export function extractCsv(text: string, opts: CsvOptions = {}): ContentRecord[] {
  const body = text.replace(/^\uFEFF/, "");
  const firstLine = body.split(/\r?\n/, 1)[0] ?? "";
  const rows = parse(body, {
    delimiter: guessDelimiter(firstLine),
    columns: true,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  }) as Record<string, string>[];
  if (rows.length === 0) return [];
  const columns = Object.keys(rows[0]!);
  const keyColumn = opts.keyColumn && columns.includes(opts.keyColumn) ? opts.keyColumn : columns[0]!;
  const out: ContentRecord[] = [];
  for (const row of rows) {
    const entity = cleanText(row[keyColumn] ?? "");
    if (!entity) continue;
    for (const col of columns) {
      if (col === keyColumn) continue;
      const value = cleanText(row[col] ?? "");
      out.push({
        key: `csv:${entity.toLowerCase()}:${col.toLowerCase()}`,
        entity,
        attribute: col,
        text: `${entity} — ${col}: ${value}`,
      });
    }
  }
  return out;
}
