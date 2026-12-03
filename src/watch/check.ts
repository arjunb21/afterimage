/**
 * WATCH: check one source. Fetch → extract records → compare with the last snapshot → store the
 * snapshot, the change events and the new fact versions. A failure is recorded with a backoff and
 * returned, never thrown, so one broken source never stops the others.
 */
import { createHash } from "node:crypto";
import type { ClientConfig, SourceConfig } from "../config.ts";
import type { ContentRecord } from "../types.ts";
import type { FetchResult } from "./fetch.ts";
import type { LlmClient } from "../llm/ollama.ts";
import type { ChangeRow, Store } from "../store/store.ts";
import { extractHtml } from "../extract/html.ts";
import { extractJsonLd } from "../extract/jsonld.ts";
import { extractCsv } from "../extract/csv.ts";
import { extractPdf } from "../extract/pdf.ts";
import { detectChanges, recordFacts } from "../detect/diff.ts";
import { refineChanges } from "../detect/refine.ts";

export interface SourceFetcher {
  fetch(source: SourceConfig, opts?: { preferBrowser?: boolean }): Promise<FetchResult>;
}

export interface WatchContext {
  store: Store;
  fetcher: SourceFetcher;
  llm: LlmClient | undefined;
  extractionModel: string;
  now: () => number;
}

export interface CheckResult {
  clientId: string;
  sourceId: string;
  status: "baseline" | "unchanged" | "changed" | "failed";
  /** Meaningful change events (already stored). */
  changes: ChangeRow[];
  /** Candidate changes that were judged not meaningful (kept for the record). */
  ignored: number;
  render?: "fetch" | "browser";
  error?: string;
}

export async function extractRecords(source: SourceConfig, fetched: Pick<FetchResult, "body">): Promise<ContentRecord[]> {
  const { body } = fetched;
  const asText = () => (typeof body === "string" ? body : new TextDecoder().decode(body));
  switch (source.type) {
    case "html":
      return extractHtml(asText(), { includeSelector: source.include_selector, ignoreSelectors: source.ignore_selectors });
    case "jsonld":
      return extractJsonLd(asText());
    case "csv":
      return extractCsv(asText(), { keyColumn: source.key_column });
    case "pdf":
      if (typeof body === "string") throw new Error("expected a PDF but the server sent text");
      return extractPdf(body);
  }
}

export function backoffMs(failures: number, intervalMs: number): number {
  return Math.min(intervalMs, 60_000 * 2 ** Math.max(0, failures - 1));
}

const hashRecords = (records: ContentRecord[]) => createHash("sha256").update(JSON.stringify(records)).digest("hex");

export async function checkSource(ctx: WatchContext, client: ClientConfig, source: SourceConfig): Promise<CheckResult> {
  const { store } = ctx;
  const clientId = client.client.id;
  const state = store.sourceState(clientId, source.id);
  const base = { clientId, sourceId: source.id, changes: [] as ChangeRow[], ignored: 0 };

  let fetched: FetchResult;
  let records: ContentRecord[];
  try {
    fetched = await ctx.fetcher.fetch(source, { preferBrowser: state?.lastRender === "browser" });
    records = await extractRecords(source, fetched);
    if (records.length === 0) throw new Error("no content found on the page (empty page, or a selector that matches nothing)");
  } catch (e) {
    const at = ctx.now();
    const failures = (state?.consecutiveFailures ?? 0) + 1;
    const message = (e as Error).message.split("\n")[0] ?? "unknown error";
    store.markSourceFailure(clientId, source.id, at, message, at + backoffMs(failures, source.check_every_ms));
    return { ...base, status: "failed", error: message };
  }

  const at = ctx.now();
  const hash = hashRecords(records);
  const prev = store.latestSnapshot(clientId, source.id);
  const defaultEntity = source.entity ?? client.client.name;

  if (prev && prev.hash === hash) {
    store.markSourceSuccess(clientId, source.id, at, fetched.render);
    return { ...base, status: "unchanged", render: fetched.render };
  }

  const facts = recordFacts(records, { defaultEntity });

  if (!prev) {
    store.transaction(() => {
      const snapshotId = store.saveSnapshot({ clientId, sourceId: source.id, fetchedAt: at, hash, render: fetched.render, records });
      store.syncFacts(clientId, source.id, facts, at, snapshotId);
      store.markSourceSuccess(clientId, source.id, at, fetched.render);
    });
    return { ...base, status: "baseline", render: fetched.render };
  }

  // The slow part (the model names each change) runs before anything is written. Then the new
  // snapshot, the changes and the facts are saved in one transaction: if the process dies halfway,
  // nothing is saved, and the next check finds the same change again instead of losing it.
  const candidates = detectChanges(prev.records, records, { defaultEntity });
  const refined = await refineChanges(candidates, { llm: ctx.llm, model: ctx.extractionModel, business: client.client.name });
  const previousFetchAt = state?.lastSuccessAt ?? prev.fetchedAt;
  const saved: ChangeRow[] = [];
  store.transaction(() => {
    const snapshotId = store.saveSnapshot({ clientId, sourceId: source.id, fetchedAt: at, hash, render: fetched.render, records });
    for (const c of refined) {
      const input = {
        clientId,
        sourceId: source.id,
        type: c.type,
        entity: c.entity,
        attribute: c.attribute,
        oldText: c.oldText,
        newText: c.newText,
        oldValue: c.oldValue,
        newValue: c.newValue,
        oldKeys: c.oldKeys,
        newKeys: c.newKeys,
        factKey: c.factKey,
        context: c.context,
        meaningful: c.meaningful,
        reason: c.reason,
        method: c.method,
        detectedAt: at,
        previousFetchAt,
        snapshotId,
      };
      const id = store.saveChange(input);
      if (c.meaningful) saved.push({ ...input, id });
    }
    store.syncFacts(clientId, source.id, facts, at, snapshotId);
    store.markSourceSuccess(clientId, source.id, at, fetched.render);
  });
  return {
    ...base,
    status: saved.length ? "changed" : "unchanged",
    changes: saved,
    ignored: refined.length - saved.length,
    render: fetched.render,
  };
}
