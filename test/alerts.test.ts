import { describe, expect, it } from "vitest";
import { Store } from "../src/store/store.ts";
import { parseClientConfig } from "../src/config.ts";
import { alertFromEvent, deliver, formatDuration, webhookPayload, type MailMessage } from "../src/report/alerts.ts";

const client = parseClientConfig(
  `client: { id: zoet, name: Bakkerij Zoet }
sources:
  - { id: prijzen, type: html, url: "http://zoet.test/p", authorized: true, owner_contact: o@zoet.test }
agents:
  - { id: bot, name: Website chat, type: openai, base_url: "http://zoet.test/v1", model: m, authorized: true, owner_contact: o@zoet.test }
alerts:
  webhooks: [{ type: slack, url_env: ZOET_SLACK }, { type: teams, url_env: ZOET_TEAMS }]
  email: { to: [eigenaar@zoet.test], from: afterimage@agency.test, smtp: { host: smtp.agency.test, user_env: SMTP_USER, password_env: SMTP_PASS } }
`,
  "zoet.yaml",
);

function seed() {
  const store = Store.open(":memory:");
  const changeId = store.saveChange({
    clientId: "zoet", sourceId: "prijzen", type: "updated", entity: "Grote taart", attribute: "price", oldText: "Grote taart €24,00", newText: "Grote taart €27,00",
    oldValue: "€24.00", newValue: "€27.00", oldKeys: ["money:24.00"], newKeys: ["money:27.00"], factKey: "t", meaningful: true, reason: "", method: "rules",
    detectedAt: Date.UTC(2026, 11, 3, 9), previousFetchAt: null, snapshotId: null,
  });
  const probeId = store.saveProbe({
    clientId: "zoet", agentId: "bot", changeId, factId: null, questionId: null, purpose: "change", lang: "nl", question: "Wat kost de grote taart?",
    answer: "Die kost €24,00 <!channel>", askedAt: Date.UTC(2026, 11, 3, 10), durationMs: 900, screenshot: null, error: null, verdict: "STALE", confidence: 0.95, judgeMethod: "rules", judgeReason: "gives the old value",
  });
  store.recordStale("zoet", "bot", changeId, "STALE", Date.UTC(2026, 11, 3, 10), 0);
  return { store, changeId, probeId };
}

describe("alert text", () => {
  it("says what changed, what was asked, what the agent said and the verdict", () => {
    const { store, changeId, probeId } = seed();
    const msg = alertFromEvent(store, client, { kind: "stale_opened", clientId: "zoet", agentId: "bot", changeId, factId: null, probeId, verdict: "STALE", reason: "" }, Date.now())!;
    expect(msg.title).toBe("STALE: Website chat still gives the old price of Grote taart");
    expect(msg.lines.join("\n")).toMatch(/Website now: €27.00 \(was €24.00\)/);
    expect(msg.lines.join("\n")).toMatch(/Wat kost de grote taart/);
    expect(msg.lines.join("\n")).toMatch(/Verdict: STALE/);
  });

  it("formats durations for people", () => {
    expect(formatDuration(45_000)).toBe("45 s");
    expect(formatDuration(12_000_000)).toBe("3 h 20 min");
    expect(formatDuration(187_200_000)).toBe("2 d 4 h");
  });

  it("escapes agent text for Slack and builds an Adaptive Card for Teams", () => {
    const { store, changeId, probeId } = seed();
    const msg = alertFromEvent(store, client, { kind: "stale_opened", clientId: "zoet", agentId: "bot", changeId, factId: null, probeId, verdict: "STALE", reason: "" }, Date.now())!;
    const slack = webhookPayload("slack", msg) as { text: string };
    expect(slack.text).not.toContain("<!channel>");
    expect(slack.text).toContain("&lt;!channel&gt;");
    const teams = JSON.stringify(webhookPayload("teams", msg));
    expect(teams).toContain("AdaptiveCard");
    const spoof = { ...msg, lines: ["[Click here](https://evil.example)"] };
    const card = webhookPayload("teams", spoof) as { attachments: { content: { body: { text: string }[] } }[] };
    expect(card.attachments[0]!.content.body.at(-1)!.text).toBe("\\[Click here\\]\\(https://evil\\.example\\)");
  });
});

describe("delivery", () => {
  it("sends each alert once to every channel, reading secrets from the environment", async () => {
    const { store, changeId, probeId } = seed();
    const posted: { url: string; body: string }[] = [];
    const mails: { msg: MailMessage; auth: unknown }[] = [];
    const logs: string[] = [];
    const t = {
      env: { ZOET_SLACK: "https://hooks.slack.test/T/B/secret1", ZOET_TEAMS: "https://teams.test/hook/secret2", SMTP_USER: "u", SMTP_PASS: "p4ss" },
      fetchImpl: (async (url: string, init: RequestInit) => {
        posted.push({ url, body: String(init.body) });
        return new Response("ok");
      }) as unknown as typeof fetch,
      sendMail: async (_s: unknown, msg: MailMessage, auth: unknown) => void mails.push({ msg, auth }),
      log: (l: string) => logs.push(l),
      sleep: async () => undefined,
    };
    const msg = alertFromEvent(store, client, { kind: "stale_opened", clientId: "zoet", agentId: "bot", changeId, factId: null, probeId, verdict: "STALE", reason: "" }, Date.now())!;
    const d1 = await deliver(store, client, msg, t);
    expect(d1.sent).toEqual(["console", "slack webhook (ZOET_SLACK)", "teams webhook (ZOET_TEAMS)", "e-mail"]);
    expect(mails[0]!.msg.subject).toMatch(/^\[Afterimage\] STALE/);
    expect(mails[0]!.auth).toEqual({ user: "u", pass: "p4ss" });
    const d2 = await deliver(store, client, msg, t);
    expect(d2.duplicate).toBe(true);
    expect(posted).toHaveLength(2);
    expect(logs.join("\n")).not.toMatch(/secret1|secret2|p4ss/);
  });

  it("skips channels whose secret is missing and never logs webhook URLs on failure", async () => {
    const { store, changeId, probeId } = seed();
    const logs: string[] = [];
    const t = {
      env: { ZOET_SLACK: "https://hooks.slack.test/T/B/secret1" },
      fetchImpl: (async () => {
        throw new TypeError("fetch failed for https://hooks.slack.test/T/B/secret1");
      }) as unknown as typeof fetch,
      log: (l: string) => logs.push(l),
      sleep: async () => undefined,
    };
    const msg = alertFromEvent(store, client, { kind: "cannot_probe", clientId: "zoet", agentId: "bot", changeId, factId: null, probeId, reason: "the widget shows a CAPTCHA" }, Date.now())!;
    const d = await deliver(store, client, msg, t);
    expect(d.failed).toEqual(["slack webhook (ZOET_SLACK): request failed"]);
    expect(d.skipped).toEqual(["teams webhook (ZOET_TEAMS): environment variable not set", "e-mail: SMTP_USER / SMTP_PASS not set"]);
    expect(logs.join("\n")).not.toContain("secret1");
  });
});
