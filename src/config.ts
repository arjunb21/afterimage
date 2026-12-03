/**
 * Configuration: one YAML file per client (sources, agents, schedule, alerts, retention), plus an
 * optional global `afterimage.yaml` (data folder, Ollama models, dashboard).
 *
 * The responsible-use rules are enforced here, at load time, and again where the work happens:
 * every source and agent needs `authorized: true` and an owner contact, secrets may only be named
 * by environment variable, and real websites get polite minimum intervals.
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

export class ConfigError extends Error {
  readonly file: string;
  readonly problems: string[];
  constructor(file: string, problems: string[]) {
    super(`${file}:\n  - ${problems.join("\n  - ")}`);
    this.name = "ConfigError";
    this.file = file;
    this.problems = problems;
  }
}

// ---------------------------------------------------------------------------------------------
// Small helpers

const UNITS: Record<string, number> = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

/** "45s", "30m", "6h", "7d", "1h30m" → milliseconds. */
export function parseDuration(input: string): number {
  const s = input.trim().toLowerCase();
  const re = /(\d+(?:\.\d+)?)(ms|s|m|h|d|w)/gy;
  let total = 0;
  let pos = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    total += Number(m[1]) * UNITS[m[2]!]!;
    pos = re.lastIndex;
  }
  if (pos !== s.length || pos === 0) throw new Error(`"${input}" is not a duration (use e.g. 45s, 30m, 6h, 7d)`);
  return Math.round(total);
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/** Hosts where fast intervals are allowed, because they are the user's own machine or a test domain. */
export function isLocalUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    host.endsWith(".test")
  );
}

const SECRET_KEY = /(pass(word)?|secret|token|api[_-]?key|apikey|authorization|bearer|credential|cookie|(?:^|[_-])key$|(?:^|[_-])auth(?:$|[_-]))/i;
const SECRET_VALUE = [
  /hooks\.slack\.com\//i,
  /webhook\.office\.com\//i,
  /outlook\.office(365)?\.com\/webhook/i,
  /\.logic\.azure\.com\//i,
  /discord(app)?\.com\/api\/webhooks/i,
  /^https?:\/\/[^/\s:@]+:[^/\s@]+@/i, // user:password@host
  /^(sk|pk|rk)[-_](live|test|proj)?[-_]?[A-Za-z0-9]{8,}/,
  /^https?:\/\/[^\s]*[?&](?:api[_-]?key|key|token|access[_-]?token|secret|sig|signature|auth|password)=[^&\s]+/i, // credentials in a query string
];

/** Walks the raw YAML and reports anything that looks like a secret written into the file. */
function findInlineSecrets(node: unknown, path: (string | number)[], out: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((v, i) => findInlineSecrets(v, [...path, i], out));
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      const here = [...path, k];
      if (SECRET_KEY.test(k) && !k.endsWith("_env") && k !== "secret_headers" && v !== null && v !== "" && typeof v !== "object") {
        out.push(
          `${formatPath(here)}: secrets are not allowed in config files. Put the value in an environment variable and name it here instead (for example \`${k}_env: MY_${k.toUpperCase().replace(/[^A-Z0-9]/g, "_")}\`).`,
        );
        continue;
      }
      findInlineSecrets(v, here, out);
    }
    return;
  }
  if (typeof node === "string" && SECRET_VALUE.some((re) => re.test(node))) {
    out.push(
      `${formatPath(path)}: this looks like a secret (a webhook URL, a key or a password in a URL). Put it in an environment variable and use \`url_env\` / \`*_env\` with the variable's name.`,
    );
  }
}

function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const p of path) {
    if (typeof p === "number") out += `[${p}]`;
    else out += out ? `.${String(p)}` : String(p);
  }
  return out || "(top level)";
}

// ---------------------------------------------------------------------------------------------
// Schema

const id = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, { error: "use lowercase letters, digits and hyphens (max 63)" });
const httpUrl = z.string().refine(
  (u) => {
    try {
      const p = new URL(u).protocol;
      return p === "http:" || p === "https:";
    } catch {
      return false;
    }
  },
  { error: "must be an http:// or https:// URL" },
);
const duration = z.string().transform((s, ctx) => {
  try {
    return parseDuration(s);
  } catch (e) {
    ctx.addIssue({ code: "custom", message: (e as Error).message });
    return z.NEVER;
  }
});
const envName = z.string().regex(/^[A-Z_][A-Z0-9_]*$/, { error: "must be the NAME of an environment variable, e.g. SLACK_WEBHOOK_URL" });
const language = z.enum(["nl", "en"]);

const authorized = z.literal(true, {
  error:
    "must be `authorized: true`. Afterimage only watches and probes things whose owner has agreed to it; add the line once you have that permission.",
});
const ownerContact = z
  .string({ error: "is required: who agreed to this, and how to reach them (e.g. an e-mail address)" })
  .trim()
  .min(3, { error: "is required: who agreed to this, and how to reach them (e.g. an e-mail address)" });

const sourceSchema = z.strictObject({
  id,
  name: z.string().optional(),
  type: z.enum(["html", "pdf", "csv", "jsonld"]),
  url: httpUrl,
  authorized,
  owner_contact: ownerContact,
  /** fetch: plain HTTP; browser: Playwright; auto: plain HTTP, Playwright when the page needs JavaScript. */
  render: z.enum(["fetch", "browser", "auto"]).default("auto"),
  check_every: duration.optional(),
  include_selector: z.string().optional(),
  ignore_selectors: z.array(z.string()).default([]),
  wait_for_selector: z.string().optional(),
  /** CSV: the column that names each row (default: the first column). */
  key_column: z.string().optional(),
  /** What the page is about when a line does not say, e.g. the business name. */
  entity: z.string().optional(),
  language: language.optional(),
});

const agentCommon = {
  id,
  name: z.string().optional(),
  authorized,
  owner_contact: ownerContact,
  enabled: z.boolean().default(true),
  languages: z.array(language).min(1).optional(),
  /** Which sources this agent is expected to know about (default: all of the client's sources). */
  covers: z.array(id).optional(),
};

const widgetAgent = z.strictObject({
  ...agentCommon,
  type: z.literal("widget"),
  url: httpUrl,
  /** CSS selector of the iframe the chat lives in. Leave out to search all frames. */
  frame: z.string().optional(),
  selectors: z.strictObject({
    open: z.string().optional(),
    input: z.string(),
    send: z.string().optional(),
    reply: z.string(),
  }),
  reply_timeout: duration.default(60_000),
  /** How long the reply text must stay unchanged before it counts as finished (streaming widgets). */
  settle: duration.default(1_500),
});

const secretHeader = z.strictObject({ env: envName, prefix: z.string().default("") });

const httpAgent = z.strictObject({
  ...agentCommon,
  type: z.literal("http"),
  url: httpUrl,
  method: z.enum(["POST", "GET"]).default("POST"),
  headers: z.record(z.string(), z.string()).default({}),
  secret_headers: z.record(z.string(), secretHeader).default({}),
  /** JSON body; every string "{{question}}" / "{{session}}" is filled in. */
  body: z.unknown().optional(),
  /** Dot path to the answer in the JSON reply, e.g. "reply.text" or "choices.0.message.content". */
  answer_path: z.string().min(1),
  timeout: duration.default(60_000),
});

const openaiAgent = z.strictObject({
  ...agentCommon,
  type: z.literal("openai"),
  base_url: httpUrl,
  model: z.string().min(1),
  api_key_env: envName.optional(),
  timeout: duration.default(120_000),
});

const agentSchema = z.discriminatedUnion("type", [widgetAgent, httpAgent, openaiAgent]);

const webhookSchema = z.strictObject({
  type: z.enum(["slack", "teams", "generic"]).default("generic"),
  url_env: envName,
});

const clientSchema = z
  .strictObject({
    client: z.strictObject({
      id,
      name: z.string().min(1),
      languages: z.array(language).min(1).default(["nl", "en"]),
      timezone: z.string().default("Europe/Amsterdam"),
    }),
    sources: z.array(sourceSchema).default([]),
    agents: z.array(agentSchema).default([]),
    schedule: z
      .strictObject({
        check_sources_every: duration.default(6 * 3_600_000),
        reprobe_stale_every: duration.default(2 * 3_600_000),
        spot_checks: z
          .strictObject({ every: duration.default(7 * 86_400_000), facts: z.number().int().min(0).max(10).default(2) })
          .default({ every: 7 * 86_400_000, facts: 2 }),
      })
      .default({ check_sources_every: 6 * 3_600_000, reprobe_stale_every: 2 * 3_600_000, spot_checks: { every: 7 * 86_400_000, facts: 2 } }),
    probing: z
      .strictObject({
        questions_per_change: z.number().int().min(1).max(6).default(4),
        min_seconds_between_questions: z.number().min(0).default(20),
        max_questions_per_agent_per_day: z.number().int().min(1).max(500).default(40),
      })
      .default({ questions_per_change: 4, min_seconds_between_questions: 20, max_questions_per_agent_per_day: 40 }),
    alerts: z
      .strictObject({
        console: z.boolean().default(true),
        webhooks: z.array(webhookSchema).default([]),
        email: z
          .strictObject({
            to: z.array(z.string().min(3)).min(1),
            from: z.string().min(3),
            smtp: z.strictObject({
              host: z.string().min(1),
              port: z.number().int().default(587),
              secure: z.boolean().default(false),
              user_env: envName.optional(),
              password_env: envName.optional(),
            }),
          })
          .optional(),
        daily_summary: z
          .strictObject({ enabled: z.boolean().default(true), at: z.string().regex(/^\d{2}:\d{2}$/).default("08:00") })
          .default({ enabled: true, at: "08:00" }),
      })
      .default({ console: true, webhooks: [], daily_summary: { enabled: true, at: "08:00" } }),
    retention: z
      .strictObject({
        snapshots_days: z.number().int().min(1).default(30),
        answers_days: z.number().int().min(1).default(90),
        screenshots_days: z.number().int().min(1).default(14),
      })
      .default({ snapshots_days: 30, answers_days: 90, screenshots_days: 14 }),
  })
  .superRefine((cfg, ctx) => {
    const dup = (items: { id: string }[], where: string) => {
      const seen = new Set<string>();
      items.forEach((it, i) => {
        if (seen.has(it.id)) ctx.addIssue({ code: "custom", path: [where, i, "id"], message: `duplicate id "${it.id}"` });
        seen.add(it.id);
      });
    };
    dup(cfg.sources, "sources");
    dup(cfg.agents, "agents");

    // Polite defaults for real websites; the user's own machine and *.test domains may go faster.
    cfg.sources.forEach((s, i) => {
      const every = s.check_every ?? cfg.schedule.check_sources_every;
      if (!isLocalUrl(s.url) && every < 15 * 60_000) {
        ctx.addIssue({ code: "custom", path: ["sources", i, "check_every"], message: "must be at least 15m for a real website (be polite)" });
      }
    });
    const anyRemoteAgent = cfg.agents.some((a) => !isLocalUrl(a.type === "openai" ? a.base_url : a.url));
    if (anyRemoteAgent && cfg.probing.min_seconds_between_questions < 10) {
      ctx.addIssue({ code: "custom", path: ["probing", "min_seconds_between_questions"], message: "must be at least 10 when probing agents that are not on this machine" });
    }
    if (anyRemoteAgent && cfg.probing.max_questions_per_agent_per_day > 200) {
      ctx.addIssue({ code: "custom", path: ["probing", "max_questions_per_agent_per_day"], message: "must be at most 200 for agents that are not on this machine" });
    }
    const known = new Set(cfg.sources.map((s) => s.id));
    cfg.agents.forEach((a, i) => {
      for (const c of a.covers ?? []) {
        if (!known.has(c)) ctx.addIssue({ code: "custom", path: ["agents", i, "covers"], message: `unknown source "${c}"` });
      }
    });
  });

type RawClient = z.output<typeof clientSchema>;
export type SourceConfig = RawClient["sources"][number] & { check_every_ms: number };
export type AgentConfig = RawClient["agents"][number] & { languages: ("nl" | "en")[] };
export type WidgetAgentConfig = Extract<AgentConfig, { type: "widget" }>;
export type HttpAgentConfig = Extract<AgentConfig, { type: "http" }>;
export type OpenAiAgentConfig = Extract<AgentConfig, { type: "openai" }>;
export interface ClientConfig extends Omit<RawClient, "sources" | "agents"> {
  sources: SourceConfig[];
  agents: AgentConfig[];
  /** The file it came from, for error messages. */
  file: string;
}

function zodProblems(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const where = formatPath(issue.path);
    if (issue.code === "unrecognized_keys") return `${where}: unknown key(s) ${issue.keys.map((k) => `"${k}"`).join(", ")}`;
    if (issue.code === "invalid_union" && issue.path.at(-1) === undefined) return `${where}: ${issue.message}`;
    return `${where}: ${issue.message}`;
  });
}

export function parseClientConfig(text: string, file: string): ClientConfig {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (e) {
    throw new ConfigError(file, [`not valid YAML: ${(e as Error).message}`]);
  }
  const secrets: string[] = [];
  findInlineSecrets(raw, [], secrets);
  if (secrets.length) throw new ConfigError(file, secrets);

  const parsed = clientSchema.safeParse(raw);
  if (!parsed.success) throw new ConfigError(file, zodProblems(parsed.error));
  const cfg = parsed.data;
  return {
    ...cfg,
    file,
    sources: cfg.sources.map((s) => ({ ...s, check_every_ms: s.check_every ?? cfg.schedule.check_sources_every })),
    agents: cfg.agents.map((a) => ({ ...a, languages: a.languages ?? cfg.client.languages })),
  };
}

export function loadClientFile(path: string): ClientConfig {
  return parseClientConfig(readFileSync(path, "utf8"), path);
}

export interface LoadResult {
  clients: ClientConfig[];
  errors: ConfigError[];
}

/** Loads every *.yaml / *.yml in a folder. A broken file is reported and skipped; the others still load. */
export function loadClients(dir: string): LoadResult {
  const clients: ClientConfig[] = [];
  const errors: ConfigError[] = [];
  if (!existsSync(dir)) return { clients, errors: [new ConfigError(dir, ["folder not found"])] };
  const files = readdirSync(dir)
    .filter((f) => /\.ya?ml$/i.test(f))
    .sort();
  const ids = new Map<string, string>();
  for (const f of files) {
    const path = join(dir, f);
    if (!statSync(path).isFile()) continue;
    try {
      const c = loadClientFile(path);
      const other = ids.get(c.client.id);
      if (other) throw new ConfigError(path, [`client.id "${c.client.id}" is already used by ${other}`]);
      ids.set(c.client.id, path);
      clients.push(c);
    } catch (e) {
      errors.push(e instanceof ConfigError ? e : new ConfigError(path, [(e as Error).message]));
    }
  }
  return { clients, errors };
}

// ---------------------------------------------------------------------------------------------
// Global settings

const DEFAULT_MODEL = "gemma4:e2b";
/** D9: measured on 209 labelled answers, the small model makes the judge worse than rules alone. */
const JUDGE_MODEL = "qwen3.5:9b";

const settingsSchema = z.strictObject({
  data_dir: z.string().default("./data"),
  clients_dir: z.string().default("./clients"),
  ollama: z
    .strictObject({
      base_url: httpUrl.default("http://127.0.0.1:11434"),
      enabled: z.boolean().default(true),
      timeout: duration.default(180_000),
      models: z
        .strictObject({
          extraction: z.string().default(DEFAULT_MODEL),
          questions: z.string().default(DEFAULT_MODEL),
          judge: z.string().default(JUDGE_MODEL),
        })
        .default({ extraction: DEFAULT_MODEL, questions: DEFAULT_MODEL, judge: JUDGE_MODEL }),
    })
    .default({ base_url: "http://127.0.0.1:11434", enabled: true, timeout: 180_000, models: { extraction: DEFAULT_MODEL, questions: DEFAULT_MODEL, judge: JUDGE_MODEL } }),
  /** Where site owners can read what Afterimage is; goes into the User-Agent header. */
  contact_url: z.string().default("https://github.com/arjunb21/afterimage"),
  dashboard: z
    .strictObject({
      host: z.string().default("127.0.0.1"),
      port: z.number().int().default(4300),
      token_env: envName.optional(),
    })
    .default({ host: "127.0.0.1", port: 4300 }),
  /** How often the scheduler wakes up to see what is due. */
  tick: duration.default(15_000),
});

export type Settings = z.output<typeof settingsSchema> & { file: string | undefined };

/** Reads afterimage.yaml (if given / present). Environment variables override a few fields for Docker. */
export function loadSettings(path: string | undefined, env: NodeJS.ProcessEnv = process.env): Settings {
  let raw: unknown = {};
  let file: string | undefined;
  if (path !== undefined) {
    file = resolve(path);
    const text = readFileSync(file, "utf8");
    try {
      raw = parseYaml(text) ?? {};
    } catch (e) {
      throw new ConfigError(file, [`not valid YAML: ${(e as Error).message}`]);
    }
    const secrets: string[] = [];
    findInlineSecrets(raw, [], secrets);
    if (secrets.length) throw new ConfigError(file, secrets);
  }
  const parsed = settingsSchema.safeParse(raw);
  if (!parsed.success) throw new ConfigError(file ?? "settings", zodProblems(parsed.error));
  const s = parsed.data;
  if (env.AFTERIMAGE_OLLAMA_URL) s.ollama.base_url = env.AFTERIMAGE_OLLAMA_URL;
  if (env.AFTERIMAGE_DATA_DIR) s.data_dir = env.AFTERIMAGE_DATA_DIR;
  if (env.AFTERIMAGE_CLIENTS_DIR) s.clients_dir = env.AFTERIMAGE_CLIENTS_DIR;
  if (env.AFTERIMAGE_DASHBOARD_HOST) s.dashboard.host = env.AFTERIMAGE_DASHBOARD_HOST;
  return { ...s, file };
}

export function userAgent(settings: Pick<Settings, "contact_url">): string {
  return `Afterimage/1.0 (+${settings.contact_url}; checks that AI agents give current answers; authorized by the site owner)`;
}
