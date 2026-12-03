import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dirname, "..", "src", "cli.ts");
const good = `client: { id: good, name: Good, languages: [nl] }
sources: [{ id: s, type: html, url: "http://good.test/", authorized: true, owner_contact: o@good.test }]
agents: [{ id: a, type: http, url: "http://good.test/faq", answer_path: a, authorized: true, owner_contact: o@good.test }]
`;
const unauthorized = good.replaceAll("good", "bad").replaceAll("Good", "Bad").replace("authorized: true", "authorized: false");

function run(args: string[], env: Record<string, string>): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, ["--disable-warning=ExperimentalWarning", CLI, ...args], { env: { ...process.env, ...env }, timeout: 20_000 }, (err, _out, stderr) =>
      resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stderr }),
    );
  });
}

describe("afterimage run", () => {
  it("refuses to start when any client file is invalid, even if others are fine", async () => {
    const dir = mkdtempSync(join(tmpdir(), "afterimage-cli-"));
    mkdirSync(join(dir, "clients"));
    writeFileSync(join(dir, "clients", "good.yaml"), good);
    writeFileSync(join(dir, "clients", "bad.yaml"), unauthorized);
    const r = await run(["run"], { AFTERIMAGE_CLIENTS_DIR: join(dir, "clients"), AFTERIMAGE_DATA_DIR: join(dir, "data"), AFTERIMAGE_OLLAMA_URL: "http://127.0.0.1:9" });
    expect(r.code).not.toBe(0);
    expect(r.stderr).toMatch(/bad\.yaml/);
    expect(r.stderr).toMatch(/will not run/i);
  });
});
