/**
 * The daily summary: one message per client per day with what changed, how every agent did, which
 * agents are still stale (and for how long), which were fixed, and what could not be checked.
 * Sent at `alerts.daily_summary.at` in the client's time zone; if Afterimage was down at that
 * moment, it is sent as soon as it runs again that day (catch-up), and never twice.
 */
import type { ClientConfig } from "../config.ts";
import type { Store } from "../store/store.ts";
import type { Verdict } from "../types.ts";
import { formatDuration, formatLocal, type AlertMessage } from "./alerts.ts";

const DAY = 86_400_000;

function localParts(at: number, timeZone: string): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** The dedupe key of today's summary if it is due now, else null. */
export function summaryDue(client: ClientConfig, now: number): string | null {
  const ds = client.alerts.daily_summary;
  if (!ds.enabled) return null;
  const { date, minutes } = localParts(now, client.client.timezone);
  const [h, m] = ds.at.split(":").map(Number) as [number, number];
  if (minutes < h * 60 + m) return null;
  return `summary:${client.client.id}:${date}`;
}

export interface SummaryData {
  changes: number;
  probes: number;
  perAgent: Record<string, Record<Verdict | "error" | "cannot_probe", number>>;
  openEpisodes: number;
  fixed: number;
}

export function buildDailySummary(store: Store, client: ClientConfig, from: number, to: number): { message: Omit<AlertMessage, "dedupeKey">; data: SummaryData } {
  const clientId = client.client.id;
  const tz = client.client.timezone;
  const name = (id: string) => client.agents.find((a) => a.id === id)?.name ?? id;
  const lines: string[] = [];

  const changes = store.listChanges({ clientId, meaningfulOnly: true, since: from }).filter((c) => c.detectedAt < to);
  lines.push(`Changes found on the website: ${changes.length}`);
  for (const c of changes.slice(0, 10)) {
    const what = c.type === "removed" ? `removed: ${c.entity}` : c.type === "added" ? `new: ${c.entity}` : `${c.attribute} of ${c.entity}: ${c.oldValue} → ${c.newValue}`;
    lines.push(`  ${what} (${c.sourceId})`);
  }
  if (changes.length > 10) lines.push(`  …and ${changes.length - 10} more`);

  const probes = store.listProbes({ clientId, since: from, limit: 100_000 }).filter((p) => p.askedAt < to);
  const perAgent: SummaryData["perAgent"] = {};
  for (const p of probes) {
    const row = (perAgent[p.agentId] ??= { UP_TO_DATE: 0, STALE: 0, WRONG: 0, DODGED: 0, error: 0, cannot_probe: 0 });
    if (p.verdict) row[p.verdict]++;
    else if (p.error && /CAPTCHA|log in|login|401|403/i.test(p.error)) row.cannot_probe++;
    else row.error++;
  }
  lines.push(`Questions asked: ${probes.length}`);
  for (const [agent, r] of Object.entries(perAgent)) {
    const parts = [`${r.UP_TO_DATE} up to date`, `${r.STALE} stale`, `${r.WRONG} wrong`, `${r.DODGED} dodged`];
    if (r.error) parts.push(`${r.error} failed`);
    if (r.cannot_probe) parts.push(`${r.cannot_probe} blocked`);
    lines.push(`  ${name(agent)}: ${parts.join(", ")}`);
  }

  const open = store.listEpisodes({ clientId, open: true });
  lines.push(`Still giving old or wrong answers: ${open.length}`);
  for (const ep of open) {
    const c = store.getChange(ep.changeId);
    lines.push(`  ${name(ep.agentId)} — ${c ? `${c.attribute} of ${c.entity}` : `change ${ep.changeId}`}: ${ep.verdict}, for ${formatDuration(to - ep.openedAt)} (since ${formatLocal(ep.openedAt, tz)})`);
  }

  const fixed = store.listEpisodes({ clientId, open: false }).filter((ep) => ep.closeReason === "fixed" && ep.closedAt !== null && ep.closedAt >= from && ep.closedAt < to);
  if (fixed.length) {
    lines.push(`Fixed: ${fixed.length}`);
    for (const ep of fixed) {
      const c = store.getChange(ep.changeId);
      lines.push(`  ${name(ep.agentId)} — ${c ? `${c.attribute} of ${c.entity}` : `change ${ep.changeId}`}: was wrong for ${formatDuration(ep.closedAt! - ep.openedAt)}`);
    }
  }

  const blocked = client.agents.map((a) => store.agentState(clientId, a.id)).filter((s) => s.status !== "ok");
  for (const s of blocked) lines.push(`${s.status === "cannot_probe" ? "Can't probe automatically" : "Failing"}: ${name(s.agentId)} — ${s.statusReason ?? s.lastError ?? ""}`);
  for (const s of store.allSourceStates(clientId).filter((x) => x.consecutiveFailures > 0)) {
    lines.push(`Website source failing: ${s.sourceId} — ${s.lastError ?? "unknown error"} (${s.consecutiveFailures}× in a row)`);
  }

  const verdictCount = Object.values(perAgent).reduce((a, r) => a + r.STALE + r.WRONG, 0);
  const title = open.length
    ? `Daily summary: ${open.length} agent answer${open.length === 1 ? " is" : "s are"} out of date`
    : verdictCount
      ? "Daily summary: problems found, all fixed now"
      : "Daily summary: all checked agents up to date";
  return {
    message: { kind: "summary", clientId, clientName: client.client.name, title, lines, at: to },
    data: { changes: changes.length, probes: probes.length, perAgent, openEpisodes: open.length, fixed: fixed.length },
  };
}

/**
 * A summary sent by hand (`afterimage summary --send`): the last 24 hours, under its own kind, so it
 * never counts as the scheduled daily summary.
 */
export function manualSummary(store: Store, client: ClientConfig, now: number): AlertMessage & { dedupeKey: string } {
  const { message } = buildDailySummary(store, client, now - DAY, now);
  return { ...message, kind: "summary_manual", dedupeKey: `summary-manual:${client.client.id}:${now}` };
}

/** Builds today's summary if it is due and not sent yet; the window starts at the previous summary. */
export function dueSummary(store: Store, client: ClientConfig, now: number): AlertMessage | null {
  const key = summaryDue(client, now);
  if (!key) return null;
  const previous = store.listAlerts(client.client.id, now - 7 * DAY).filter((a) => a.kind === "summary").at(-1);
  if (previous && localParts(previous.createdAt, client.client.timezone).date === localParts(now, client.client.timezone).date) return null;
  const from = previous?.createdAt ?? now - DAY;
  return { ...buildDailySummary(store, client, from, now).message, dedupeKey: key };
}
