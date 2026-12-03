import { describe, expect, it } from "vitest";
import { Store } from "../src/store/store.ts";
import { parseClientConfig } from "../src/config.ts";
import { buildDailySummary, dueSummary, manualSummary, summaryDue } from "../src/report/summary.ts";

const client = parseClientConfig(
  `client: { id: zoet, name: Bakkerij Zoet, timezone: Europe/Amsterdam }
sources:
  - { id: prijzen, type: html, url: "http://zoet.test/p", authorized: true, owner_contact: o@zoet.test }
agents:
  - { id: bot, name: Website chat, type: openai, base_url: "http://zoet.test/v1", model: m, authorized: true, owner_contact: o@zoet.test }
  - { id: faq, type: http, url: "http://zoet.test/faq", answer_path: a, authorized: true, owner_contact: o@zoet.test }
alerts: { daily_summary: { at: "08:00" } }
`,
  "zoet.yaml",
);

const H = 3_600_000;
const t0 = Date.UTC(2026, 11, 3, 6, 0); // 07:00 in Amsterdam

describe("daily summary", () => {
  it("is due from 08:00 local time, once per local day", () => {
    expect(summaryDue(client, t0)).toBeNull();
    expect(summaryDue(client, t0 + H)).toBe("summary:zoet:2026-12-03");
  });

  it("lists changes, verdicts per agent, open and fixed episodes", () => {
    const store = Store.open(":memory:");
    const changeId = store.saveChange({
      clientId: "zoet", sourceId: "prijzen", type: "updated", entity: "Grote taart", attribute: "price", oldText: "a", newText: "b", oldValue: "€24.00", newValue: "€27.00",
      oldKeys: [], newKeys: [], factKey: "t", meaningful: true, reason: "", method: "rules", detectedAt: t0 - 10 * H, previousFetchAt: null, snapshotId: null,
    });
    const probe = (agentId: string, verdict: "STALE" | "UP_TO_DATE" | null, at: number, error: string | null = null) =>
      store.saveProbe({ clientId: "zoet", agentId, changeId, factId: null, questionId: null, purpose: "change", lang: "nl", question: "q", answer: verdict ? "a" : null, askedAt: at, durationMs: 1, screenshot: null, error, verdict, confidence: 1, judgeMethod: "rules", judgeReason: "" });
    probe("bot", "STALE", t0 - 9 * H);
    probe("faq", "STALE", t0 - 9 * H);
    probe("faq", "UP_TO_DATE", t0 - 2 * H);
    probe("bot", null, t0 - 1 * H, "the agent answered HTTP 500");
    store.recordStale("zoet", "bot", changeId, "STALE", t0 - 9 * H, 0);
    store.recordStale("zoet", "faq", changeId, "STALE", t0 - 9 * H, 0);
    store.closeEpisode("zoet", "faq", changeId, t0 - 2 * H);

    const { message, data } = buildDailySummary(store, client, t0 - 24 * H, t0 + H);
    const text = message.lines.join("\n");
    expect(message.title).toBe("Daily summary: 1 agent answer is out of date");
    expect(text).toMatch(/price of Grote taart: €24.00 → €27.00/);
    expect(text).toMatch(/Website chat: 0 up to date, 1 stale, 0 wrong, 0 dodged, 1 failed/);
    expect(text).toMatch(/Website chat — price of Grote taart: STALE, for 10 h/);
    expect(text).toMatch(/faq — price of Grote taart: was wrong for 7 h/);
    expect(data).toMatchObject({ changes: 1, probes: 4, openEpisodes: 1, fixed: 1 });
  });

  it("is built once per day, even after a restart", () => {
    const store = Store.open(":memory:");
    const msg = dueSummary(store, client, t0 + 2 * H)!;
    expect(msg.dedupeKey).toBe("summary:zoet:2026-12-03");
    store.claimAlert("zoet", "summary", msg.dedupeKey, t0 + 2 * H, msg.title);
    expect(dueSummary(store, client, t0 + 5 * H)).toBeNull();
    expect(dueSummary(store, client, t0 + 25 * H)?.dedupeKey).toBe("summary:zoet:2026-12-04");
  });

  it("still sends the scheduled summary after someone sent one by hand earlier that day", () => {
    const store = Store.open(":memory:");
    const manual = manualSummary(store, client, t0 + H);
    expect(manual.kind).not.toBe("summary");
    store.claimAlert("zoet", manual.kind, manual.dedupeKey, t0 + H, manual.title);
    expect(dueSummary(store, client, t0 + 2 * H)?.dedupeKey).toBe("summary:zoet:2026-12-03");
  });
});
