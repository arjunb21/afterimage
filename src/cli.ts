/**
 * The Afterimage command line. Run `afterimage --help` for the commands.
 */
import { Command } from "commander";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createApp, findSettingsFile, type App } from "./app.ts";
import { loadClients, loadSettings, type ClientConfig } from "./config.ts";
import { closeBrowser } from "./browser.ts";
import { checkSource } from "./watch/check.ts";
import { enqueueChange, enqueueReprobes, enqueueSpotChecks, runQueue } from "./probe/pipeline.ts";
import { alertFromEvent, deliver, formatDuration, formatLocal } from "./report/alerts.ts";
import { manualSummary } from "./report/summary.ts";

const out = (line = "") => process.stdout.write(`${line}\n`);

interface GlobalOpts {
  settings?: string;
  clients?: string;
}

const program = new Command()
  .name("afterimage")
  .description("Catches AI agents that still give customers old answers after a business changes its prices, hours or policies.")
  .option("-s, --settings <file>", "settings file (default: ./afterimage.yaml if present)")
  .option("-c, --clients <dir>", "folder with one YAML file per client (default from settings: ./clients)")
  .showHelpAfterError();

async function withApp<T>(fn: (app: App) => Promise<T>): Promise<T> {
  const g = program.opts<GlobalOpts>();
  const app = await createApp({ settingsPath: g.settings, clientsDir: g.clients });
  for (const e of app.configErrors) process.stderr.write(`Config problem in ${e.message}\n`);
  try {
    return await fn(app);
  } finally {
    await closeBrowser();
    app.close();
  }
}

function pickClients(app: App, id: string | undefined): ClientConfig[] {
  if (!id) return app.clients;
  const c = app.clients.find((x) => x.client.id === id);
  if (!c) throw new Error(`no client with id "${id}" (known: ${app.clients.map((x) => x.client.id).join(", ") || "none"})`);
  return [c];
}

program
  .command("validate")
  .description("check every client file (authorization, owner contacts, no inline secrets, polite limits)")
  .action(() => {
    const g = program.opts<GlobalOpts>();
    const settings = loadSettings(findSettingsFile(g.settings));
    const dir = resolve(g.clients ?? settings.clients_dir);
    const { clients, errors } = loadClients(dir);
    for (const c of clients) out(`ok   ${c.client.id}: ${c.sources.length} source(s), ${c.agents.length} agent(s)`);
    for (const e of errors) out(`FAIL ${e.message}`);
    if (!clients.length && !errors.length) out(`no client files in ${dir}`);
    process.exitCode = errors.length ? 1 : 0;
  });

const TEMPLATE = (id: string) => `# Afterimage client file. Every source and agent must be authorized by the owner.
# Secrets never go in this file: name the environment variable that holds them (…_env).
client:
  id: ${id}
  name: "Business name"
  languages: [nl, en]
  timezone: Europe/Amsterdam

sources:
  - id: prices
    type: html            # html | pdf | csv | jsonld
    url: https://example.com/prices
    render: auto          # fetch | browser | auto (browser when the page needs JavaScript)
    authorized: false     # set to true only once the owner agreed that Afterimage reads this page
    owner_contact: owner@example.com

agents:
  - id: website-chat
    type: widget          # widget | http | openai
    url: https://example.com/
    selectors: { open: ".chat-launcher", input: ".chat-input", send: ".chat-send", reply: ".chat-message.bot" }
    authorized: false     # set to true only once the owner agreed that Afterimage asks this agent questions
    owner_contact: owner@example.com

schedule: { check_sources_every: 6h, reprobe_stale_every: 2h, spot_checks: { every: 7d, facts: 2 } }
probing: { questions_per_change: 4, min_seconds_between_questions: 20, max_questions_per_agent_per_day: 40 }
alerts:
  console: true
  webhooks: []            # e.g. [{ type: slack, url_env: ${id.toUpperCase().replace(/-/g, "_")}_SLACK_WEBHOOK }]
  daily_summary: { enabled: true, at: "08:00" }
retention: { snapshots_days: 30, answers_days: 90, screenshots_days: 14 }
`;

program
  .command("init <client-id>")
  .description("write a commented example client file to the clients folder")
  .action((id: string) => {
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(id)) throw new Error("client id: lowercase letters, digits and dashes");
    const g = program.opts<GlobalOpts>();
    const dir = resolve(g.clients ?? loadSettings(findSettingsFile(g.settings)).clients_dir);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${id}.yaml`);
    if (existsSync(file)) throw new Error(`${file} already exists`);
    writeFileSync(file, TEMPLATE(id));
    out(`written: ${file}`);
    out("Edit it (it stays invalid until you set authorized: true for what the owner agreed to), then run: afterimage validate");
  });

program
  .command("check [client]")
  .description("check the website sources now (ignores the schedule) and queue questions for changes")
  .option("--source <id>", "only this source")
  .action((clientId: string | undefined, o: { source?: string }) =>
    withApp(async (app) => {
      for (const client of pickClients(app, clientId)) {
        for (const source of client.sources) {
          if (o.source && source.id !== o.source) continue;
          const r = await checkSource({ store: app.store, fetcher: app.fetcher, llm: app.llm, extractionModel: app.settings.ollama.models.extraction, now: Date.now }, client, source);
          out(`${client.client.id}/${source.id}: ${r.status}${r.render ? ` (${r.render})` : ""}${r.error ? ` — ${r.error}` : ""}${r.ignored ? `, ${r.ignored} change(s) ignored as not meaningful` : ""}`);
          for (const c of r.changes) {
            out(`  ${c.type}: ${c.attribute} of ${c.entity}: ${c.oldValue || "—"} → ${c.newValue || "—"}`);
          }
        }
        for (const c of app.store.pendingChanges(client.client.id)) {
          const n = await enqueueChange(app.pipeline(client), client, c);
          app.store.markChangeQueued(c.id, Date.now());
          if (n) out(`  queued ${n} question(s) for change ${c.id}`);
        }
      }
    }),
  );

program
  .command("probe [client]")
  .description("ask the queued questions now, within the rate limits")
  .option("--drain", "keep going (waiting for the rate limits) until the queue is empty")
  .option("--max-minutes <n>", "stop draining after this long", "30")
  .action((clientId: string | undefined, o: { drain?: boolean; maxMinutes: string }) =>
    withApp(async (app) => {
      const until = Date.now() + Number(o.maxMinutes) * 60_000;
      for (const client of pickClients(app, clientId)) {
        const ctx = app.pipeline(client);
        await enqueueReprobes(ctx, client);
        do {
          const since = Date.now();
          const events = await runQueue(ctx, client);
          for (const p of app.store.listProbes({ clientId: client.client.id, since, limit: 50 }).reverse()) {
            out(`  ${p.agentId} [${p.lang}] "${p.question}" → ${p.verdict ?? p.error ?? "?"}${p.answer ? `: "${p.answer.slice(0, 120)}"` : ""}`);
          }
          for (const e of events) {
            const msg = alertFromEvent(app.store, client, e, Date.now());
            if (msg) await deliver(app.store, client, msg, { env: process.env });
          }
          const left = app.store.queued(client.client.id).filter((q) => q.dueAt <= Date.now());
          if (!o.drain || !left.length || Date.now() > until) {
            out(`${client.client.id}: ${app.store.queued(client.client.id).length} question(s) still queued`);
            break;
          }
          await new Promise((r) => setTimeout(r, 1_000));
        } while (Date.now() < until);
      }
    }),
  );

program
  .command("spot-check [client]")
  .description("queue spot checks of unchanged facts now (ignores the schedule)")
  .action((clientId: string | undefined) =>
    withApp(async (app) => {
      for (const client of pickClients(app, clientId)) {
        const n = await enqueueSpotChecks(app.pipeline(client), client, { force: true });
        out(`${client.client.id}: queued ${n} spot-check question(s); run "afterimage probe --drain" to ask them`);
      }
    }),
  );

program
  .command("findings [client]")
  .description("show stale episodes and the latest verdicts")
  .option("--all", "include fixed episodes")
  .action((clientId: string | undefined, o: { all?: boolean }) =>
    withApp(async (app) => {
      const now = Date.now();
      for (const client of pickClients(app, clientId)) {
        const tz = client.client.timezone;
        out(`${client.client.name} (${client.client.id})`);
        const episodes = app.store.listEpisodes({ clientId: client.client.id, ...(o.all ? {} : { open: true }) });
        if (!episodes.length) out("  no stale agents");
        for (const ep of episodes) {
          const c = app.store.getChange(ep.changeId);
          const span = (ep.closedAt ?? now) - ep.openedAt;
          const state = ep.closedAt === null ? `stale for ${formatDuration(span)}` : `${ep.closeReason} after ${formatDuration(span)}`;
          out(`  ${ep.agentId}: ${ep.verdict} — ${c ? `${c.attribute} of ${c.entity} (${c.oldValue} → ${c.newValue})` : ep.changeId} — ${state}, since ${formatLocal(ep.openedAt, tz)}`);
        }
        const states = client.agents.map((a) => app.store.agentState(client.client.id, a.id)).filter((s) => s.status !== "ok");
        for (const s of states) out(`  ${s.agentId}: ${s.status} — ${s.statusReason ?? s.lastError ?? ""}`);
      }
    }),
  );

program
  .command("summary [client]")
  .description("print the summary of the last 24 hours")
  .option("--send", "also send it to the client's alert channels")
  .action((clientId: string | undefined, o: { send?: boolean }) =>
    withApp(async (app) => {
      const now = Date.now();
      for (const client of pickClients(app, clientId)) {
        const message = manualSummary(app.store, client, now);
        out(`${message.title} — ${client.client.name}`);
        for (const l of message.lines) out(`  ${l}`);
        if (o.send) await deliver(app.store, client, message, { env: process.env });
      }
    }),
  );

program
  .command("cleanup [client]")
  .description("apply the retention limits now")
  .action((clientId: string | undefined) =>
    withApp(async (app) => {
      for (const client of pickClients(app, clientId)) {
        const r = app.runner.cleanupIfDue(client, true);
        out(`${client.client.id}: removed ${r?.snapshots ?? 0} snapshot(s), ${r?.probes ?? 0} answer(s), ${r?.screenshots ?? 0} screenshot(s)`);
      }
    }),
  );

program
  .command("run")
  .description("run the scheduler: watch, probe, alert, summarise (Ctrl+C to stop)")
  .action(() =>
    withApp(async (app) => {
      if (app.configErrors.length) {
        throw new Error(`${app.configErrors.length} client file(s) have problems (listed above). Afterimage will not run with a client file it cannot trust: fix them, or move them out of the clients folder. Check with: afterimage validate`);
      }
      if (!app.clients.length) throw new Error("no valid client files; run: afterimage validate");
      out(`Afterimage running for ${app.clients.map((c) => c.client.id).join(", ")}; checking what is due every ${formatDuration(app.settings.tick)}`);
      let stop = false;
      const halt = () => {
        stop = true;
        out("stopping after the current step…");
      };
      process.once("SIGINT", halt);
      process.once("SIGTERM", halt);
      while (!stop) {
        await app.runner.tick();
        for (let waited = 0; waited < app.settings.tick && !stop; waited += 250) await new Promise((r) => setTimeout(r, 250));
      }
    }),
  );

program
  .command("dashboard")
  .description("start the local dashboard (read-only)")
  .action(async () => {
    const { startDashboard } = await import("./dashboard/server.ts");
    const g = program.opts<GlobalOpts>();
    const app = await createApp({ settingsPath: g.settings, clientsDir: g.clients, checkModels: false });
    for (const e of app.configErrors) process.stderr.write(`Config problem in ${e.message} (this client is not shown)\n`);
    const { url, close } = await startDashboard(app);
    out(`Dashboard: ${url}`);
    const stop = () => {
      void close().finally(() => {
        app.close();
        process.exit(0);
      });
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });

program.parseAsync(process.argv).catch((e: unknown) => {
  process.stderr.write(`afterimage: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
