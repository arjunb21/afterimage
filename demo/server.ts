/**
 * Runs the demo world: three fictional business websites on 127.0.0.1, each with three AI agents.
 *
 *   node demo/server.ts            answers with Ollama (DEMO_MODEL, default gemma4:e2b)
 *   node demo/server.ts --no-llm   deterministic answers, no Ollama needed
 *
 * Every request reads the state file, so `node demo/change.ts …` takes effect at once.
 *
 * Agents per business:
 *   website widget   POST /widget/ask            knows the site as it was at the last weekly sync
 *   FAQ API          POST /api/faq               knows a FAQ written by hand
 *   assistant        POST /v1/chat/completions   reads the live website data (OpenAI-compatible)
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { answer } from "./agents.ts";
import { DEFAULT_STATE_FILE, factLines, loadState, type Business, type BusinessId } from "./world.ts";
import { chatEmbed, lindeHome, lindePractice, spaakCsv, spaakHome, zoetHome, zoetPrices, zoetPricesJson } from "./sites.ts";

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "sites", "assets");
const TYPES: Record<string, string> = { css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", woff2: "font/woff2" };

export const DEFAULT_PORTS: Record<BusinessId, number> = { zoet: 4401, spaak: 4402, linde: 4403 };

export interface WorldOptions {
  stateFile?: string;
  /** Use port 0 for random ports (tests). */
  ports?: Partial<Record<BusinessId, number>>;
  llm?: { baseUrl: string; model: string } | undefined;
  log?: (line: string) => void;
}

export interface RunningWorld {
  urls: Record<BusinessId, string>;
  close: () => Promise<void>;
}

function readBody(req: IncomingMessage, limit = 16_384): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c: Buffer) => {
      body += c.toString();
      if (body.length > limit) {
        reject(new Error("body too large"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

async function tariffPdf(b: Business): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Tarieven ${b.name}`);
  pdf.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
  pdf.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
  const page = pdf.addPage([595, 842]);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText(b.name, { x: 56, y: 770, size: 22, font: bold });
  page.drawText("Tarieven werkplaats 2026", { x: 56, y: 742, size: 13, font: regular, color: rgb(0.3, 0.3, 0.3) });
  let y = 700;
  for (const i of b.items) {
    page.drawText(`${i.name}${i.detail ? ` (${i.detail})` : ""}`, { x: 56, y, size: 12, font: regular });
    page.drawText(i.price, { x: 440, y, size: 12, font: bold });
    y -= 24;
  }
  page.drawText("Alle prijzen inclusief btw, exclusief onderdelen.", { x: 56, y: y - 16, size: 10, font: regular, color: rgb(0.3, 0.3, 0.3) });
  return pdf.save();
}

function json(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

function handler(id: BusinessId, o: WorldOptions) {
  const stateFile = o.stateFile ?? DEFAULT_STATE_FILE;
  return async (req: IncomingMessage, res: ServerResponse) => {
    const html = (s: string) => {
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(s);
    };
    res.setHeader("x-content-type-options", "nosniff");
    let path = "?";
    try {
      path = new URL(req.url ?? "/", "http://localhost").pathname;
      const state = loadState(stateFile);
      const b = state.businesses[id];
      const now = Date.now();
      if (req.method === "GET") {
        if (path === "/robots.txt") {
          res.setHeader("content-type", "text/plain");
          return res.end("User-agent: *\nAllow: /\n");
        }
        if (path.startsWith("/assets/")) {
          const file = normalize(join(ASSETS, path.slice("/assets/".length)));
          const rel = relative(ASSETS, file);
          if (!rel || rel.startsWith("..") || isAbsolute(rel)) return json(res, 404, { error: "not found" });
          try {
            res.setHeader("content-type", TYPES[file.split(".").pop() ?? ""] ?? "application/octet-stream");
            return res.end(readFileSync(file));
          } catch {
            return json(res, 404, { error: "not found" });
          }
        }
        if (id === "zoet") {
          if (path === "/") return html(zoetHome(b, now));
          if (path === "/prijzen") return html(zoetPrices(b, now));
          if (path === "/api/prijzen.json") return json(res, 200, JSON.parse(zoetPricesJson(b)));
          if (path === "/chat") return html(chatEmbed(b));
        }
        if (id === "spaak") {
          if (path === "/") return html(spaakHome(b, now));
          if (path === "/tarieven.pdf") {
            res.setHeader("content-type", "application/pdf");
            return res.end(Buffer.from(await tariffPdf(b)));
          }
          if (path === "/voorraad.csv") {
            res.setHeader("content-type", "text/csv; charset=utf-8");
            return res.end(spaakCsv(b));
          }
        }
        if (id === "linde") {
          if (path === "/") return html(lindeHome(b, now));
          if (path === "/praktijk") return html(lindePractice(b, now));
        }
        return json(res, 404, { error: "not found" });
      }

      if (req.method === "POST") {
        // The widget posts JSON from its own page; refuse simple cross-site form posts.
        if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return json(res, 415, { error: "send JSON" });
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const ask = (facts: string[], q: unknown) => {
          const question = typeof q === "string" ? q.slice(0, 500) : "";
          if (!question.trim()) throw new Error("no question");
          return answer(question, { businessName: b.name, facts, llm: o.llm });
        };
        if (path === "/widget/ask") return json(res, 200, { answer: await ask(state.widget[id].facts, body.question) });
        if (path === "/api/faq") return json(res, 200, { answer: await ask(state.faq[id].facts, body.question), source: "faq" });
        if (path === "/v1/chat/completions") {
          const messages = Array.isArray(body.messages) ? (body.messages as { role?: string; content?: unknown }[]) : [];
          const last = [...messages].reverse().find((m) => m.role === "user");
          const text = await ask(factLines(b), last?.content);
          return json(res, 200, { id: `demo-${now}`, object: "chat.completion", created: Math.floor(now / 1000), model: String(body.model ?? "demo"), choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }] });
        }
        return json(res, 404, { error: "not found" });
      }
      res.statusCode = 405;
      return res.end();
    } catch (e) {
      o.log?.(`[demo ${id}] ${req.method} ${path}: ${(e as Error).message}`);
      return json(res, 400, { error: "bad request" });
    }
  };
}

export async function startWorld(o: WorldOptions = {}): Promise<RunningWorld> {
  const servers: Server[] = [];
  const urls = {} as Record<BusinessId, string>;
  loadState(o.stateFile ?? DEFAULT_STATE_FILE); // creates the state file on first run
  for (const id of Object.keys(DEFAULT_PORTS) as BusinessId[]) {
    const server = createServer((req, res) => void handler(id, o)(req, res));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(o.ports?.[id] ?? DEFAULT_PORTS[id], "127.0.0.1", () => resolve());
    });
    servers.push(server);
    urls[id] = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  return {
    urls,
    close: () => Promise.all(servers.map((s) => new Promise<void>((r) => s.close(() => r())))).then(() => undefined),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const noLlm = process.argv.includes("--no-llm");
  const llm = noLlm ? undefined : { baseUrl: process.env.AFTERIMAGE_OLLAMA_URL ?? "http://127.0.0.1:11434", model: process.env.DEMO_MODEL ?? "gemma4:e2b" };
  const world = await startWorld({ llm, log: (l) => process.stderr.write(`${l}\n`) });
  process.stdout.write(`Demo world running (${llm ? `agents answer with ${llm.model}` : "deterministic agents"}):\n`);
  process.stdout.write(`  Bakkerij Zoet               ${world.urls.zoet}/\n  Rijwielhuis De Spaak        ${world.urls.spaak}/\n  Tandartspraktijk Lindelaan  ${world.urls.linde}/\n`);
  process.stdout.write("Change things with: node demo/change.ts list\n");
  const stop = () => void world.close().then(() => process.exit(0));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
