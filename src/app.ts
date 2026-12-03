/**
 * Wiring: builds the store, fetcher, local model client, probers and the scheduler from the
 * settings and the client files. Shared by the CLI, the dashboard and the experiment.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadClients, loadSettings, userAgent, type ClientConfig, type ConfigError, type Settings } from "./config.ts";
import { Store } from "./store/store.ts";
import { Fetcher } from "./watch/fetch.ts";
import { Ollama, type LlmClient } from "./llm/ollama.ts";
import { createProber } from "./probe/probers.ts";
import { Runner } from "./runner.ts";
import type { PipelineContext } from "./probe/pipeline.ts";

export interface App {
  settings: Settings;
  clients: ClientConfig[];
  configErrors: ConfigError[];
  store: Store;
  fetcher: Fetcher;
  llm: LlmClient | undefined;
  /** Model problems found at start-up (missing models fall back to rules). */
  modelWarnings: string[];
  runner: Runner;
  pipeline: (client: ClientConfig) => PipelineContext;
  close: () => void;
}

export interface AppOptions {
  settingsPath?: string | undefined;
  clientsDir?: string | undefined;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
  now?: () => number;
  /** Ask Ollama which models it has (default true). The read-only dashboard skips this. */
  checkModels?: boolean;
}

export function findSettingsFile(explicit: string | undefined): string | undefined {
  if (explicit) return explicit;
  return existsSync("afterimage.yaml") ? "afterimage.yaml" : undefined;
}

export async function createApp(opts: AppOptions = {}): Promise<App> {
  const env = opts.env ?? process.env;
  const log = opts.log ?? ((l: string) => process.stderr.write(`${l}\n`));
  const now = opts.now ?? Date.now;
  const settings = loadSettings(findSettingsFile(opts.settingsPath), env);
  if (opts.clientsDir) settings.clients_dir = opts.clientsDir;
  const { clients, errors } = loadClients(resolve(settings.clients_dir));
  const store = Store.open(join(resolve(settings.data_dir), "afterimage.db"));
  const ua = userAgent(settings);
  const fetcher = new Fetcher({ userAgent: ua });

  const modelWarnings: string[] = [];
  let llm: LlmClient | undefined;
  const wanted = [...new Set(Object.values(settings.ollama.models).filter(Boolean))];
  if (settings.ollama.enabled && wanted.length && opts.checkModels !== false) {
    const ollama = new Ollama({ baseUrl: settings.ollama.base_url, timeoutMs: settings.ollama.timeout });
    const missing: string[] = [];
    for (const m of wanted) if (!(await ollama.hasModel(m))) missing.push(m);
    if (missing.length === wanted.length) {
      modelWarnings.push(`Ollama at ${settings.ollama.base_url} is not reachable or has none of ${wanted.join(", ")}; using rules and templates only`);
    } else {
      llm = ollama;
      for (const m of missing) modelWarnings.push(`model ${m} is not available in Ollama (run: ollama pull ${m}); the tasks using it fall back to rules`);
      // A task whose model is missing gets no model name, which makes it use the rules.
      for (const [task, m] of Object.entries(settings.ollama.models)) {
        if (missing.includes(m)) (settings.ollama.models as Record<string, string>)[task] = "";
      }
    }
  }
  for (const w of modelWarnings) log(`[afterimage] ${w}`);

  const proberFor = (client: ClientConfig, agent: ClientConfig["agents"][number]) =>
    createProber(agent, { userAgent: ua, env, screenshotDir: Runner.screenshotDir(settings.data_dir, client.client.id), fetcher });

  const runner = new Runner({
    settings,
    clients,
    store,
    fetcher,
    llm,
    proberFor,
    transports: { env },
    now,
    log,
  });

  return {
    settings,
    clients,
    configErrors: errors,
    store,
    fetcher,
    llm,
    modelWarnings,
    runner,
    pipeline: (client) => ({
      store,
      llm,
      questionModel: settings.ollama.models.questions,
      judgeModel: settings.ollama.models.judge,
      now,
      proberFor: (a) => proberFor(client, a),
    }),
    close: () => store.close(),
  };
}
