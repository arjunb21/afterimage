/**
 * Alerts: turn pipeline events into short messages and send them to the console, webhooks
 * (Slack, Microsoft Teams, or any URL that takes JSON) and e-mail.
 *
 * - Every alert has a dedupe key and is claimed in the database first, so a restart or a second
 *   scheduler never sends the same alert twice.
 * - Webhook URLs and SMTP credentials are read from environment variables at send time. They are
 *   never logged: a failure names the environment variable, not its value.
 * - Text from an agent's answer is escaped for Slack, so an answer cannot ping a whole channel.
 */
import nodemailer from "nodemailer";
import type { ClientConfig } from "../config.ts";
import type { Store } from "../store/store.ts";
import type { PipelineEvent } from "../probe/pipeline.ts";

export interface AlertMessage {
  kind: string;
  clientId: string;
  clientName: string;
  title: string;
  lines: string[];
  dedupeKey: string;
  at: number;
}

export interface MailMessage {
  from: string;
  to: string[];
  subject: string;
  text: string;
}

export interface Transports {
  env: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  /** Sends one e-mail; the default uses nodemailer with the client's SMTP settings. */
  sendMail?: (smtp: NonNullable<ClientConfig["alerts"]["email"]>["smtp"], msg: MailMessage, auth: { user: string; pass: string } | undefined) => Promise<void>;
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

export interface Delivery {
  duplicate: boolean;
  sent: string[];
  skipped: string[];
  failed: string[];
}

/** "3 h 20 min", "2 d 4 h", "45 s". */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

export function formatLocal(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(at);
}

const clip = (s: string | null | undefined, n = 300) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function agentName(client: ClientConfig, id: string): string {
  const a = client.agents.find((x) => x.id === id);
  return a?.name ?? id;
}

/** The alert for a pipeline event, with the evidence a person needs to act on it. */
export function alertFromEvent(store: Store, client: ClientConfig, e: PipelineEvent, now: number): AlertMessage | null {
  const tz = client.client.timezone;
  const base = { clientId: client.client.id, clientName: client.client.name, at: now };
  const probe = e.probeId !== null ? store.getProbe(e.probeId) : undefined;
  const change = e.changeId !== null ? store.getChange(e.changeId) : undefined;
  const agent = agentName(client, e.agentId);
  const evidence = probe
    ? [`Asked (${probe.lang}): "${clip(probe.question)}"`, `Answer: "${clip(probe.answer)}"`, probe.verdict ? `Verdict: ${probe.verdict} (confidence ${probe.confidence?.toFixed(2)}, ${probe.judgeMethod}: ${probe.judgeReason})` : ""]
    : [];
  const what = change ? `${change.attribute} of ${change.entity}` : "a fact";
  const changeLine = change
    ? change.type === "removed"
      ? `Website: "${clip(change.oldText, 120)}" was removed (${formatLocal(change.detectedAt, tz)}, source ${change.sourceId}).`
      : change.type === "added"
        ? `Website: new "${clip(change.newText, 120)}" (${formatLocal(change.detectedAt, tz)}, source ${change.sourceId}).`
        : `Website now: ${change.newValue || clip(change.newText, 120)} (was ${change.oldValue || clip(change.oldText, 120)}), changed ${formatLocal(change.detectedAt, tz)}, source ${change.sourceId}.`
    : "";

  switch (e.kind) {
    case "stale_opened": {
      const ep = change ? store.getEpisode(client.client.id, e.agentId, change.id) : undefined;
      const label = e.verdict === "WRONG" ? "WRONG" : "STALE";
      return {
        ...base,
        kind: "stale",
        title: `${label}: ${agent} ${e.verdict === "WRONG" ? "gives a wrong" : "still gives the old"} ${what}`,
        lines: [changeLine, ...evidence, `Afterimage asks again every ${formatDuration(client.schedule.reprobe_stale_every)} until it is fixed.`].filter(Boolean),
        dedupeKey: `stale:${client.client.id}:${e.agentId}:${e.changeId}:${ep?.openedAt ?? now}`,
      };
    }
    case "stale_fixed":
      return {
        ...base,
        kind: "fixed",
        title: `Fixed: ${agent} now gives the current ${what}`,
        lines: [changeLine, `It gave the old or a wrong answer for ${formatDuration(e.staleMs ?? 0)}.`, ...evidence].filter(Boolean),
        dedupeKey: `fixed:${client.client.id}:${e.agentId}:${e.changeId}:${probe?.askedAt ?? now}`,
      };
    case "cannot_probe":
      return {
        ...base,
        kind: "cannot_probe",
        title: `Can't probe ${agent} automatically`,
        lines: [e.reason, "Afterimage never bypasses a CAPTCHA or login. Please check this agent by hand, or ask the owner for a test endpoint.", probe?.screenshot ? `Screenshot: ${probe.screenshot}` : ""].filter(Boolean),
        dedupeKey: `cannot_probe:${client.client.id}:${e.agentId}:${new Date(now).toISOString().slice(0, 10)}`,
      };
    case "agent_error":
      return {
        ...base,
        kind: "agent_error",
        title: `${agent} keeps failing`,
        lines: [`Last error: ${e.reason}`, "Afterimage backs off and keeps trying."],
        dedupeKey: `agent_error:${client.client.id}:${e.agentId}:${new Date(now).toISOString().slice(0, 10)}`,
      };
    case "spot_failed": {
      const fact = e.factId !== null ? store.getFact(e.factId) : undefined;
      return {
        ...base,
        kind: "spot_check",
        title: `Spot check: ${agent} gives a ${e.verdict === "STALE" ? "stale" : "wrong"} answer about ${fact ? `${fact.attribute} of ${fact.entity}` : "an unchanged fact"}`,
        lines: [fact ? `Website says: "${clip(fact.valueText, 160)}" (unchanged)` : "", ...evidence].filter(Boolean),
        dedupeKey: `spot:${client.client.id}:${e.agentId}:${e.factId}:${e.probeId}`,
      };
    }
  }
}

/** Escapes text for Slack mrkdwn: no <!channel>, no fake links. */
export function slackEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Escapes Markdown for Teams Adaptive Card text (CommonMark backslash escapes), so an agent's answer
 * or a website line cannot render as a link or heading in the alert.
 */
export function markdownEscape(s: string): string {
  return s.replace(/([\\`*_{}[\]()#+\-.!|>~<])/g, "\\$1");
}

export function webhookPayload(type: "slack" | "teams" | "generic", msg: AlertMessage): unknown {
  if (type === "slack") return { text: slackEscape(`*${msg.title}* (${msg.clientName})\n${msg.lines.map((l) => `• ${l}`).join("\n")}`) };
  if (type === "teams") {
    return {
      type: "message",
      attachments: [
        {
          contentType: "application/vnd.microsoft.card.adaptive",
          content: {
            $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
            type: "AdaptiveCard",
            version: "1.4",
            body: [
              { type: "TextBlock", text: markdownEscape(msg.title), weight: "Bolder", size: "Medium", wrap: true },
              { type: "TextBlock", text: markdownEscape(msg.clientName), isSubtle: true, spacing: "None", wrap: true },
              ...msg.lines.map((l) => ({ type: "TextBlock", text: markdownEscape(l), wrap: true })),
            ],
          },
        },
      ],
    };
  }
  return { source: "afterimage", kind: msg.kind, client: msg.clientId, title: msg.title, lines: msg.lines, at: new Date(msg.at).toISOString() };
}

async function withRetries(fn: () => Promise<void>, sleep: (ms: number) => Promise<void>): Promise<void> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      await fn();
      return;
    } catch (e) {
      last = e;
      if (i < 2) await sleep(1000 * 2 ** i);
    }
  }
  throw last;
}

const defaultSendMail: NonNullable<Transports["sendMail"]> = async (smtp, msg, auth) => {
  const t = nodemailer.createTransport({ host: smtp.host, port: smtp.port, secure: smtp.secure, ...(auth ? { auth } : {}) });
  await t.sendMail({ from: msg.from, to: msg.to.join(", "), subject: msg.subject, text: msg.text });
};

/** Claims the alert (once only) and sends it to every configured channel. */
export async function deliver(store: Store, client: ClientConfig, msg: AlertMessage, t: Transports): Promise<Delivery> {
  const out: Delivery = { duplicate: false, sent: [], skipped: [], failed: [] };
  if (!store.claimAlert(msg.clientId, msg.kind, msg.dedupeKey, msg.at, msg.title)) return { ...out, duplicate: true };
  const log = t.log ?? ((l: string) => process.stdout.write(`${l}\n`));
  const sleep = t.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const fetchImpl = t.fetchImpl ?? fetch;
  const a = client.alerts;

  if (a.console) {
    log(`[afterimage] ${msg.clientName}: ${msg.title}\n${msg.lines.map((l) => `  - ${l}`).join("\n")}`);
    out.sent.push("console");
  }

  for (const w of a.webhooks) {
    const name = `${w.type} webhook (${w.url_env})`;
    const url = t.env[w.url_env];
    if (!url) {
      out.skipped.push(`${name}: environment variable not set`);
      continue;
    }
    try {
      await withRetries(async () => {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(webhookPayload(w.type, msg)),
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }, sleep);
      out.sent.push(name);
    } catch (e) {
      // Never include the URL: for Slack and Teams the URL itself is the secret.
      out.failed.push(`${name}: ${e instanceof Error && /^HTTP \d+$/.test(e.message) ? e.message : "request failed"}`);
    }
  }

  if (a.email) {
    const { smtp } = a.email;
    const user = smtp.user_env ? t.env[smtp.user_env] : undefined;
    const pass = smtp.password_env ? t.env[smtp.password_env] : undefined;
    if ((smtp.user_env && !user) || (smtp.password_env && !pass)) {
      out.skipped.push(`e-mail: ${[smtp.user_env, smtp.password_env].filter(Boolean).join(" / ")} not set`);
    } else {
      const text = `${msg.title}\n${msg.clientName}\n\n${msg.lines.map((l) => `- ${l}`).join("\n")}\n\n-- Afterimage`;
      try {
        await withRetries(() => (t.sendMail ?? defaultSendMail)(smtp, { from: a.email!.from, to: a.email!.to, subject: `[Afterimage] ${msg.title}`, text }, user && pass ? { user, pass } : undefined), sleep);
        out.sent.push("e-mail");
      } catch {
        out.failed.push("e-mail: sending failed");
      }
    }
  }
  for (const f of [...out.failed, ...out.skipped]) log(`[afterimage] alert channel problem: ${f}`);
  return out;
}
