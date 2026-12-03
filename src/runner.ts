/**
 * The scheduler. Every tick (15 s by default) it looks at what is due, for every client:
 *
 *   1. sources whose check interval has passed (or whose back-off ended) are checked; changes are
 *      queued for probing;
 *   2. stale episodes that are due get a re-probe; spot checks are queued on their schedule;
 *   3. the probe queue runs, within each agent's rate limits; events become alerts;
 *   4. the daily summary goes out once a day; retention cleanup runs once a day.
 *
 * Everything "due" is computed from timestamps in the database, never from timers in memory. After
 * downtime, the first tick finds every overdue source and job and runs each once (catch-up), and
 * the probe queue continues where it stopped.
 */
import { rmSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { ClientConfig, Settings } from "./config.ts";
import type { Store } from "./store/store.ts";
import type { LlmClient } from "./llm/ollama.ts";
import { checkSource, type SourceFetcher } from "./watch/check.ts";
import { enqueueChange, enqueueReprobes, enqueueSpotChecks, runQueue, type PipelineEvent } from "./probe/pipeline.ts";
import type { Prober } from "./probe/probers.ts";
import { alertFromEvent, deliver, type AlertMessage, type Transports } from "./report/alerts.ts";
import { dueSummary } from "./report/summary.ts";
import type { AgentConfig } from "./config.ts";

const DAY = 86_400_000;

export interface RunnerDeps {
  settings: Pick<Settings, "data_dir" | "ollama">;
  clients: ClientConfig[];
  store: Store;
  fetcher: SourceFetcher;
  llm: LlmClient | undefined;
  proberFor: (client: ClientConfig, agent: AgentConfig) => Prober;
  transports: Transports;
  now: () => number;
  log: (line: string) => void;
}

export interface TickReport {
  checked: number;
  changes: number;
  queued: number;
  events: PipelineEvent[];
  alerts: number;
}

export class Runner {
  readonly #d: RunnerDeps;
  #running = false;

  constructor(deps: RunnerDeps) {
    this.#d = deps;
  }

  /** Sources of a client that are due now. */
  dueSources(client: ClientConfig, now: number): ClientConfig["sources"] {
    return client.sources.filter((s) => {
      const st = this.#d.store.sourceState(client.client.id, s.id);
      if (!st || st.lastAttemptAt === null) return true;
      if (st.consecutiveFailures > 0 && st.nextAttemptAt !== null) return st.nextAttemptAt <= now;
      return st.lastAttemptAt + s.check_every_ms <= now;
    });
  }

  async #send(client: ClientConfig, msg: AlertMessage): Promise<boolean> {
    const d = await deliver(this.#d.store, client, msg, { ...this.#d.transports, log: this.#d.transports.log ?? this.#d.log });
    return !d.duplicate;
  }

  async tickClient(client: ClientConfig, opts: { sourcesOnly?: string[] } = {}): Promise<TickReport> {
    const { store } = this.#d;
    const report: TickReport = { checked: 0, changes: 0, queued: 0, events: [], alerts: 0 };
    const ctx = {
      store,
      llm: this.#d.llm,
      questionModel: this.#d.settings.ollama.models.questions,
      judgeModel: this.#d.settings.ollama.models.judge,
      now: this.#d.now,
      proberFor: (a: AgentConfig) => this.#d.proberFor(client, a),
    };

    for (const source of this.dueSources(client, this.#d.now())) {
      if (opts.sourcesOnly && !opts.sourcesOnly.includes(source.id)) continue;
      const r = await checkSource({ store, fetcher: this.#d.fetcher, llm: this.#d.llm, extractionModel: this.#d.settings.ollama.models.extraction, now: this.#d.now }, client, source);
      report.checked++;
      if (r.status === "failed") {
        this.#d.log(`[${client.client.id}] source ${source.id} failed: ${r.error}`);
        const st = store.sourceState(client.client.id, source.id);
        if (st && st.consecutiveFailures === 3) {
          const now = this.#d.now();
          if (await this.#send(client, { kind: "source_error", clientId: client.client.id, clientName: client.client.name, at: now, title: `Website source ${source.id} cannot be read`, lines: [r.error ?? "", "Afterimage backs off and keeps trying."], dedupeKey: `source_error:${client.client.id}:${source.id}:${new Date(now).toISOString().slice(0, 10)}` })) report.alerts++;
        }
        continue;
      }
      if (r.status !== "unchanged") this.#d.log(`[${client.client.id}] source ${source.id}: ${r.status}${r.changes.length ? ` (${r.changes.length} change${r.changes.length === 1 ? "" : "s"})` : ""}`);
      report.changes += r.changes.length;
    }

    // Queue every saved change that is not queued yet, read from the database rather than from the
    // check results, so a change saved just before a crash is still probed after the restart.
    for (const c of store.pendingChanges(client.client.id)) {
      report.queued += await enqueueChange(ctx, client, c);
      store.markChangeQueued(c.id, this.#d.now());
    }

    report.queued += await enqueueReprobes(ctx, client);
    report.queued += await enqueueSpotChecks(ctx, client);
    report.events = await runQueue(ctx, client);
    for (const e of report.events) {
      const msg = alertFromEvent(store, client, e, this.#d.now());
      if (msg && (await this.#send(client, msg))) report.alerts++;
    }

    const summary = dueSummary(store, client, this.#d.now());
    if (summary && (await this.#send(client, summary))) report.alerts++;

    this.cleanupIfDue(client);
    return report;
  }

  /** Retention: once a day, delete what is older than the client's limits (and the screenshot files). */
  cleanupIfDue(client: ClientConfig, force = false): { snapshots: number; probes: number; screenshots: number } | null {
    const { store } = this.#d;
    const now = this.#d.now();
    const last = store.jobLastRun(client.client.id, "cleanup");
    if (!force && last !== null && now - last < DAY) return null;
    const r = client.retention;
    const res = store.purge(client.client.id, {
      snapshotsBefore: now - r.snapshots_days * DAY,
      answersBefore: now - r.answers_days * DAY,
      screenshotsBefore: now - r.screenshots_days * DAY,
    });
    const shotsDir = resolve(this.#d.settings.data_dir, "screenshots");
    let removed = 0;
    for (const p of res.screenshots) {
      const abs = resolve(p);
      const rel = relative(shotsDir, abs);
      // Only ever delete files inside our own screenshots folder.
      if (rel.startsWith("..") || isAbsolute(rel)) continue;
      rmSync(abs, { force: true });
      removed++;
    }
    store.setJobRun(client.client.id, "cleanup", now);
    return { snapshots: res.snapshots, probes: res.probes, screenshots: removed };
  }

  /** One pass over all clients; overlapping ticks are skipped. */
  async tick(): Promise<TickReport[]> {
    if (this.#running) return [];
    this.#running = true;
    try {
      const out: TickReport[] = [];
      for (const client of this.#d.clients) {
        try {
          out.push(await this.tickClient(client));
        } catch (e) {
          this.#d.log(`[${client.client.id}] tick failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
        }
      }
      return out;
    } finally {
      this.#running = false;
    }
  }

  static screenshotDir(dataDir: string, clientId: string): string {
    return join(resolve(dataDir), "screenshots", clientId);
  }
}
