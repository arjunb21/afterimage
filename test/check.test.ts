import { describe, expect, it } from "vitest";
import { checkSource } from "../src/watch/check.ts";
import { Store } from "../src/store/store.ts";
import { SourceFetchError, type FetchResult } from "../src/watch/fetch.ts";
import { parseClientConfig } from "../src/config.ts";

const client = parseClientConfig(
  `client: { id: zoet, name: Bakkerij Zoet }
sources:
  - { id: prijzen, type: html, url: "http://localhost:1/p", authorized: true, owner_contact: o@x.example, check_every: 10m, render: fetch }
`,
  "t.yaml",
);
const source = client.sources[0]!;

function fakeFetcher(pages: (string | Error)[]) {
  let i = 0;
  return {
    calls: 0,
    async fetch(): Promise<FetchResult> {
      this.calls++;
      const p = pages[Math.min(i++, pages.length - 1)]!;
      if (p instanceof Error) throw p;
      return { body: p, contentType: "text/html", render: "fetch", finalUrl: source.url };
    },
  };
}

const v1 = `<main><h3>Grote taart</h3><p>€24,00</p><p>Laatst bijgewerkt: 1 december 2026</p></main>`;
const v1noise = v1.replace("1 december", "2 december");
const v2 = v1.replace("€24,00", "€27,00");

describe("checking a source", () => {
  it("takes a baseline first, ignores noise, then reports a real change", async () => {
    const store = Store.open(":memory:");
    const fetcher = fakeFetcher([v1, v1noise, v2]);
    let now = 1_000;
    const ctx = { store, fetcher, llm: undefined, extractionModel: "m", now: () => now };

    const a = await checkSource(ctx, client, source);
    expect(a.status).toBe("baseline");
    expect(store.currentFacts("zoet").map((f) => f.valueText)).toEqual(["€24,00"]);

    now = 2_000;
    const b = await checkSource(ctx, client, source);
    expect(b.status).toBe("unchanged");
    expect(b.changes).toEqual([]);

    now = 3_000;
    const c = await checkSource(ctx, client, source);
    expect(c.status).toBe("changed");
    expect(c.changes).toHaveLength(1);
    expect(c.changes[0]).toMatchObject({ entity: "Grote taart", oldValue: "€24.00", newValue: "€27.00", detectedAt: 3_000, previousFetchAt: 2_000 });
    expect(store.factHistory("zoet", "prijzen", store.currentFacts("zoet")[0]!.factKey).map((f) => f.valueText)).toEqual(["€24,00", "€27,00"]);
  });

  it("records a failure with backoff and does not throw", async () => {
    const store = Store.open(":memory:");
    const fetcher = fakeFetcher([new SourceFetchError("HTTP 503 from x"), new SourceFetchError("HTTP 503 from x")]);
    const ctx = { store, fetcher, llm: undefined, extractionModel: "m", now: () => 10_000 };
    const r = await checkSource(ctx, client, source);
    expect(r.status).toBe("failed");
    expect(r.error).toMatch(/503/);
    const s1 = store.sourceState("zoet", "prijzen")!;
    await checkSource(ctx, client, source);
    const s2 = store.sourceState("zoet", "prijzen")!;
    expect(s2.consecutiveFailures).toBe(2);
    expect(s2.nextAttemptAt! - 10_000).toBeGreaterThan(s1.nextAttemptAt! - 10_000);
    expect(s2.nextAttemptAt! - 10_000).toBeLessThanOrEqual(source.check_every_ms);
  });
});
