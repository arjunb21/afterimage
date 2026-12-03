import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseClientConfig, loadClients, parseDuration, ConfigError, loadSettings } from "../src/config.ts";

const base = `
client:
  id: zoete-inval
  name: Bakkerij De Zoete Inval
sources:
  - id: prices
    type: html
    url: https://zoeteinval.example/prijzen
    authorized: true
    owner_contact: eigenaar@zoeteinval.example
agents:
  - id: widget
    type: widget
    url: https://zoeteinval.example/
    authorized: true
    owner_contact: eigenaar@zoeteinval.example
    selectors:
      input: "#chat-input"
      send: "#chat-send"
      reply: ".bot-message"
`;

function edit(yaml: string, from: string, to: string): string {
  if (!yaml.includes(from)) throw new Error(`fixture does not contain ${from}`);
  return yaml.replace(from, to);
}

describe("parseDuration", () => {
  it.each([
    ["45s", 45_000],
    ["30m", 1_800_000],
    ["6h", 21_600_000],
    ["7d", 604_800_000],
    ["1h30m", 5_400_000],
  ])("%s", (s, ms) => expect(parseDuration(s)).toBe(ms));

  it("rejects nonsense", () => {
    expect(() => parseDuration("soon")).toThrow();
  });
});

describe("client config", () => {
  it("parses a minimal config and fills in polite defaults", () => {
    const c = parseClientConfig(base, "zoete.yaml");
    expect(c.client.id).toBe("zoete-inval");
    expect(c.sources[0]!.render).toBe("auto");
    expect(c.sources[0]!.check_every_ms).toBe(6 * 3_600_000);
    expect(c.probing.questions_per_change).toBeLessThanOrEqual(4);
    expect(c.probing.min_seconds_between_questions).toBeGreaterThanOrEqual(10);
    expect(c.retention.snapshots_days).toBeGreaterThan(0);
  });

  it("refuses a source without authorized: true", () => {
    const y = edit(base, "    authorized: true\n    owner_contact: eigenaar@zoeteinval.example\nagents", "    owner_contact: eigenaar@zoeteinval.example\nagents");
    expect(() => parseClientConfig(y, "zoete.yaml")).toThrow(/sources\[0\]\.authorized/);
  });

  it("refuses authorized: false", () => {
    const y = edit(base, "    authorized: true\n    owner_contact: eigenaar@zoeteinval.example\nagents", "    authorized: false\n    owner_contact: eigenaar@zoeteinval.example\nagents");
    expect(() => parseClientConfig(y, "zoete.yaml")).toThrow(/authorized: true/);
  });

  it("refuses an agent without an owner contact", () => {
    const y = base.replace(/(agents:[\s\S]*?) {4}owner_contact: eigenaar@zoeteinval.example\n/, "$1");
    expect(() => parseClientConfig(y, "zoete.yaml")).toThrow(/agents\[0\]\.owner_contact/);
  });

  it("refuses a secret written into the file, and says how to fix it", () => {
    const y = base + `  - id: api\n    type: http\n    url: https://bot.example/ask\n    authorized: true\n    owner_contact: a@b.example\n    api_key: sk-live-123\n    answer_path: reply\n    body: { q: "{{question}}" }\n`;
    let err: unknown;
    try {
      parseClientConfig(y, "zoete.yaml");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConfigError);
    expect(String((err as Error).message)).toMatch(/agents\[1\]\.api_key/);
    expect(String((err as Error).message)).toMatch(/environment variable/);
    expect(String((err as Error).message)).not.toContain("sk-live-123");
  });

  it("refuses a webhook URL written into the file", () => {
    const y = base + `alerts:\n  webhooks:\n    - type: slack\n      url: https://hooks.slack.com/services/T000/B000/XXXX\n`;
    expect(() => parseClientConfig(y, "zoete.yaml")).toThrow(/url_env/);
  });

  it("accepts secrets by environment variable name", () => {
    const y = base + `alerts:\n  webhooks:\n    - type: slack\n      url_env: SLACK_WEBHOOK_URL\n`;
    const c = parseClientConfig(y, "zoete.yaml");
    expect(c.alerts.webhooks[0]!.url_env).toBe("SLACK_WEBHOOK_URL");
  });

  it("enforces polite intervals for real websites", () => {
    const y = edit(base, "    owner_contact: eigenaar@zoeteinval.example\nagents", "    owner_contact: eigenaar@zoeteinval.example\n    check_every: 1m\nagents");
    expect(() => parseClientConfig(y, "zoete.yaml")).toThrow(/at least 15m/);
  });

  it("allows fast intervals for local demo sites", () => {
    const y = edit(edit(base, "https://zoeteinval.example/prijzen", "http://localhost:4101/prijzen"), "    owner_contact: eigenaar@zoeteinval.example\nagents", "    owner_contact: eigenaar@zoeteinval.example\n    check_every: 10s\nagents");
    expect(parseClientConfig(y, "zoete.yaml").sources[0]!.check_every_ms).toBe(10_000);
  });

  it("rejects unknown keys with the path", () => {
    const y = edit(base, "    type: html\n", "    type: html\n    selektor: main\n");
    expect(() => parseClientConfig(y, "zoete.yaml")).toThrow(/sources\[0\].*selektor/);
  });

  it("rejects duplicate ids", () => {
    const y = base + `  - id: widget\n    type: openai\n    base_url: https://x.example/v1\n    model: m\n    authorized: true\n    owner_contact: a@b.example\n`;
    expect(() => parseClientConfig(y, "zoete.yaml")).toThrow(/duplicate/i);
  });

  it("rejects non-http URLs", () => {
    const y = edit(base, "https://zoeteinval.example/prijzen", "file:///etc/passwd");
    expect(() => parseClientConfig(y, "zoete.yaml")).toThrow(/http/);
  });
});

describe("loading a directory", () => {
  it("loads good files and reports bad ones without stopping", () => {
    const dir = mkdtempSync(join(tmpdir(), "afterimage-cfg-"));
    writeFileSync(join(dir, "good.yaml"), base);
    writeFileSync(join(dir, "bad.yaml"), "client: { id: x }\n");
    mkdirSync(join(dir, "notes"));
    const { clients, errors } = loadClients(dir);
    expect(clients.map((c) => c.client.id)).toEqual(["zoete-inval"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.file).toMatch(/bad\.yaml$/);
  });

  it("settings have local defaults", () => {
    const s = loadSettings(undefined);
    expect(s.ollama.base_url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost)/);
    expect(s.ollama.models.judge).toBe("qwen3.5:9b"); // D9: the small model makes the judge worse than rules alone
    expect(s.ollama.models.questions).toBe("gemma4:e2b");
    expect(s.dashboard.host).toBe("127.0.0.1");
  });
});
