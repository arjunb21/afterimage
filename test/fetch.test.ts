import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Fetcher, SourceFetchError } from "../src/watch/fetch.ts";
import { closeBrowser } from "../src/browser.ts";
import { NotAuthorizedError } from "../src/guard.ts";
import type { SourceConfig } from "../src/config.ts";

let server: Server;
let base = "";
const seenAgents: string[] = [];
let robotsHits = 0;

const STATIC = `<html><body><main><h1>Prijzen</h1><p>Grote taart €24,00</p><p>Appeltaart €18,50</p><p>Brood €3,20</p></main></body></html>`;
const JS_PAGE = `<html><body><main><h1>Prijzen</h1><table id="t"><tr><td>Prijzen worden geladen…</td></tr></table></main>
<script>fetch('/prices.json').then(r=>r.json()).then(p=>{document.getElementById('t').innerHTML=p.map(x=>'<tr><td>'+x.n+'</td><td>€'+x.p+'</td></tr>').join('')})</script></body></html>`;

beforeAll(async () => {
  server = createServer((req, res) => {
    seenAgents.push(String(req.headers["user-agent"]));
    if (req.url === "/robots.txt") {
      robotsHits++;
      res.end("User-agent: *\nDisallow: /private\n");
    } else if (req.url === "/static") res.end(STATIC);
    else if (req.url === "/moved") {
      res.statusCode = 301;
      res.setHeader("location", "/static");
      res.end();
    } else if (req.url === "/js") res.end(JS_PAGE);
    else if (req.url === "/prices.json") res.end(JSON.stringify([{ n: "Grote taart", p: "24,00" }, { n: "Appeltaart", p: "18,50" }]));
    else if (req.url === "/private") res.end("secret");
    else if (req.url === "/login") res.end(`<html><body><main><h1>Inloggen</h1><form><input name="u"><input type="password" name="p"><button>Log in</button></form></main></body></html>`);
    else if (req.url === "/captcha") res.end(`<html><body><main><h1>Even controleren</h1><p>Bevestig dat je een mens bent.</p><div class="g-recaptcha" data-sitekey="x"></div></main></body></html>`);
    else if (req.url === "/shop-with-login-box") res.end(`<html><body><header><form><input type="password" name="p"></form></header><main><h1>Prijzen</h1>${Array.from({ length: 60 }, (_, i) => `<p>Product ${i}: grote taart nummer ${i} kost €${20 + i},00 uit onze eigen bakkerij.</p>`).join("")}</main></body></html>`);
    else if (req.url === "/forbidden") {
      res.statusCode = 403;
      res.end("no");
    }
    else if (req.url === "/broken") {
      res.statusCode = 503;
      res.end("down");
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await closeBrowser();
  server.close();
});

const source = (path: string, extra: Partial<SourceConfig> = {}): SourceConfig =>
  ({ id: "s", type: "html", url: base + path, authorized: true, owner_contact: "o@x.example", render: "fetch", ignore_selectors: [], check_every_ms: 1000, ...extra }) as SourceConfig;

describe("fetcher", () => {
  const fetcher = new Fetcher({ userAgent: "Afterimage/1.0 (+test)" });

  it("fetches a page with the Afterimage user agent", async () => {
    const r = await fetcher.fetch(source("/static"));
    expect(r.render).toBe("fetch");
    expect(String(r.body)).toContain("Grote taart");
    expect(seenAgents.at(-1)).toMatch(/^Afterimage\//);
  });

  it("refuses paths that robots.txt disallows, and caches robots.txt", async () => {
    const before = robotsHits;
    await expect(fetcher.fetch(source("/private"))).rejects.toThrow(/robots\.txt/);
    await fetcher.fetch(source("/static"));
    expect(robotsHits - before).toBeLessThanOrEqual(1);
  });

  it("refuses an unauthorized source before any request", async () => {
    const n = seenAgents.length;
    await expect(fetcher.fetch(source("/static", { authorized: false as unknown as true }))).rejects.toBeInstanceOf(NotAuthorizedError);
    expect(seenAgents.length).toBe(n);
  });

  it("reports HTTP errors", async () => {
    await expect(fetcher.fetch(source("/broken"))).rejects.toBeInstanceOf(SourceFetchError);
  });

  it("renders JavaScript pages in a browser when asked", async () => {
    const r = await fetcher.fetch(source("/js", { render: "browser" }));
    expect(r.render).toBe("browser");
    expect(String(r.body)).toContain("18,50");
  });

  it("falls back to the browser automatically when content is loaded by JavaScript", async () => {
    const r = await fetcher.fetch(source("/js", { render: "auto" }));
    expect(r.render).toBe("browser");
    expect(String(r.body)).toContain("18,50");
  });

  it("stays with plain fetch in auto mode when the page does not need JavaScript", async () => {
    const r = await fetcher.fetch(source("/static", { render: "auto" }));
    expect(r.render).toBe("fetch");
  });
});

describe("fetcher safety", () => {
  it("refuses a redirect to another site", async () => {
    const other = createServer((_req, res) => res.end("<p>elsewhere €1</p>"));
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    const otherUrl = `http://localhost:${(other.address() as AddressInfo).port}/x`;
    const redirector = createServer((req, res) => {
      if (req.url === "/robots.txt") return res.end("");
      res.statusCode = 302;
      res.setHeader("location", otherUrl);
      res.end();
    });
    await new Promise<void>((r) => redirector.listen(0, "127.0.0.1", r));
    const f = new Fetcher({ userAgent: "Afterimage/1.0 (+test)" });
    const src = { ...source("/"), url: `http://127.0.0.1:${(redirector.address() as AddressInfo).port}/start` };
    await expect(f.fetch(src)).rejects.toThrow(/redirected to another site/);
    other.close();
    redirector.close();
  });

  it("follows a redirect within the same site", async () => {
    const r = await new Fetcher({ userAgent: "Afterimage/1.0 (+test)" }).fetch(source("/moved"));
    expect(String(r.body)).toContain("Grote taart");
  });

  it("caps the size of a response", async () => {
    const f = new Fetcher({ userAgent: "Afterimage/1.0 (+test)", maxBytes: 100 });
    await expect(f.fetch(source("/static"))).rejects.toThrow(/too large/);
  });
});

describe("walls on website sources", () => {
  const fetcher = new Fetcher({ userAgent: "Afterimage/1.0 (+test)" });
  it("refuses a page that is only a login form, and never stores it", async () => {
    await expect(fetcher.fetch(source("/login"))).rejects.toThrow(/login/i);
  });
  it("refuses a CAPTCHA page", async () => {
    await expect(fetcher.fetch(source("/captcha"))).rejects.toThrow(/CAPTCHA/);
  });
  it("says a 403 needs a login or permission, which it will not work around", async () => {
    await expect(fetcher.fetch(source("/forbidden"))).rejects.toThrow(/will not work around/);
  });
  it("still reads a long page that merely has a login box in its header", async () => {
    const r = await fetcher.fetch(source("/shop-with-login-box"));
    expect(String(r.body)).toContain("grote taart nummer 59");
  });
});
