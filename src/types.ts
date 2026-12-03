/** One unit of content from a source: a line, a table row, a CSV cell, a JSON-LD property. */
export interface ContentRecord {
  /** Stable identity when the source provides one (CSV row and column, JSON-LD path, a definition term). */
  key?: string;
  /** What the record is about, when the source says so: "Grote slagroomtaart". */
  entity?: string;
  /** Which property of the entity: "price", "opening hours (monday)". */
  attribute?: string;
  /** The nearest heading above it, used to name things that have no name of their own. */
  context?: string;
  text: string;
}

export type Language = "nl" | "en";

export type Verdict = "UP_TO_DATE" | "STALE" | "WRONG" | "DODGED";
