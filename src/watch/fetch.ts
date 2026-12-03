/**
 * Polite fetching of sources of truth.
 *
 * - Refuses sources that are not authorized (again, after the config loader).
 * - Reads robots.txt (cached for an hour) and refuses disallowed paths. As RFC 9309 says, if
 *   robots.txt cannot be read because the server fails (5xx or no answer), everything is disallowed.
 * - Sends a clear User-Agent that names Afterimage and where to read about it.
 * - Spaces requests to the same host (10 seconds apart for real websites).
 * - Plain HTTP by default; Playwright for pages that build their content with JavaScript, either
 *   because the source says `render: browser` or automatically (`auto`) when the plain page shows
 *   loading placeholders or an empty app shell.
 */
import robotsParser from "robots-parser";
import type { BrowserContext } from "playwright";
import type { SourceConfig } from "../config.ts";
import { isLocalUrl } from "../config.ts";
import { assertAuthorized } from "../guard.ts";
import { newContext } from "../browser.ts";
import { extractHtml } from "../extract/html.ts";
import { htmlWall } from "../walls.ts";
import { guardedFetch, isExplicitlyPrivate, privateAllowedFor, readCapped, requestAllowed, sameSite } from "../net.ts";

export class SourceFetchError extends Error {
  override name = "SourceFetchError";
}

export interface FetchResult {
  body: string | Uint8Array;
  contentType: string;
  render: "fetch" | "browser";
  finalUrl: string;
}

export interface FetcherOptions {
  userAgent: string;
  /** Minimum gap between two requests to the same real website. */
  hostGapMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
}

type Robots = ReturnType<typeof robotsParser>;

const LOADING = /(wordt|worden) geladen|\bladen\s*(\.\.\.|…)|\bloading\b|even geduld|please wait|bezig met laden|one moment/i;
const EMPTY_SHELL = /<div[^>]+id=["'](root|app|__next|__nuxt|svelte)["'][^>]*>\s*<\/div>/i;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Fetcher {
  readonly #ua: string;
  readonly #gap: number;
  readonly #timeout: number;
  readonly #maxBytes: number;
  readonly #robots = new Map<string, { at: number; robots: Robots | "deny-all" | "allow-all" }>();
  readonly #lastHit = new Map<string, number>();

  constructor(opts: FetcherOptions) {
    this.#ua = opts.userAgent;
    this.#gap = opts.hostGapMs ?? 10_000;
    this.#timeout = opts.timeoutMs ?? 30_000;
    this.#maxBytes = opts.maxBytes ?? 10 * 1024 * 1024;
  }

  get userAgent(): string {
    return this.#ua;
  }

  async #politeWait(url: URL): Promise<void> {
    if (isLocalUrl(url.href)) return;
    const last = this.#lastHit.get(url.host) ?? 0;
    const wait = last + this.#gap - Date.now();
    if (wait > 0) await sleep(wait);
    this.#lastHit.set(url.host, Date.now());
  }

  async #robotsFor(url: URL): Promise<Robots | "deny-all" | "allow-all"> {
    const cached = this.#robots.get(url.origin);
    if (cached && Date.now() - cached.at < 3_600_000) return cached.robots;
    const robotsUrl = `${url.origin}/robots.txt`;
    let robots: Robots | "deny-all" | "allow-all";
    try {
      await this.#politeWait(url);
      // Up to five redirects (RFC 9309), followed by hand and only within the same site. A robots.txt
      // that points elsewhere is treated as unreadable, so nothing is fetched (the careful choice).
      let target = new URL(robotsUrl);
      let res = await guardedFetch(target, { headers: { "user-agent": this.#ua }, signal: AbortSignal.timeout(10_000), redirect: "manual" }, { allowPrivate: privateAllowedFor(url) });
      for (let hop = 0; res.status >= 300 && res.status < 400 && hop < 5; hop++) {
        const location = res.headers.get("location");
        await res.body?.cancel().catch(() => undefined);
        const next = location ? new URL(location, target) : undefined;
        if (!next || !sameSite(url, next)) throw new Error("robots.txt redirects to another site");
        target = next;
        res = await guardedFetch(target, { headers: { "user-agent": this.#ua }, signal: AbortSignal.timeout(10_000), redirect: "manual" }, { allowPrivate: privateAllowedFor(url) });
      }
      if (res.status >= 300 && res.status < 400) throw new Error("too many robots.txt redirects");
      if (res.ok) robots = robotsParser(robotsUrl, new TextDecoder().decode(await readCapped(res, 500_000)));
      else if (res.status >= 500 || res.status === 429) robots = "deny-all";
      else robots = "allow-all"; // 4xx: no robots.txt, everything allowed
    } catch {
      robots = "deny-all";
    }
    this.#robots.set(url.origin, { at: Date.now(), robots });
    return robots;
  }

  async assertRobotsAllow(rawUrl: string): Promise<void> {
    const url = new URL(rawUrl);
    const robots = await this.#robotsFor(url);
    if (robots === "allow-all") return;
    if (robots === "deny-all") throw new SourceFetchError(`robots.txt of ${url.origin} could not be read (server error, or a redirect off the site); not fetching, as RFC 9309 requires`);
    if (robots.isAllowed(url.href, this.#ua) === false) throw new SourceFetchError(`robots.txt of ${url.origin} disallows ${url.pathname} for Afterimage`);
  }

  async #plain(url: string): Promise<{ body: string | Uint8Array; contentType: string; finalUrl: string }> {
    const start = new URL(url);
    let current = start;
    let res: Response | undefined;
    // Redirects are followed by hand, one hop at a time: each hop must stay on the same site and
    // be allowed by robots.txt. A redirect to another site is refused rather than silently followed.
    for (let hop = 0; hop <= 5; hop++) {
      await this.#politeWait(current);
      try {
        res = await guardedFetch(
          current,
          {
            headers: { "user-agent": this.#ua, accept: "text/html,application/xhtml+xml,application/json,application/ld+json,text/csv,application/pdf;q=0.9,*/*;q=0.5" },
            redirect: "manual",
            signal: AbortSignal.timeout(this.#timeout),
          },
          { allowPrivate: privateAllowedFor(start) },
        );
      } catch (e) {
        throw new SourceFetchError(`could not reach ${current.host}: ${(e as Error).message}`);
      }
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel().catch(() => undefined);
        const next = new URL(location, current);
        if (!sameSite(start, next)) {
          throw new SourceFetchError(`redirected to another site (${next.host}); if that is right, add it as its own authorized source`);
        }
        await this.assertRobotsAllow(next.href);
        current = next;
        res = undefined;
        continue;
      }
      break;
    }
    if (!res) throw new SourceFetchError(`too many redirects from ${start.host}`);
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 401 || res.status === 403) {
        throw new SourceFetchError(`HTTP ${res.status} from ${current.host}: the page needs a login or permission, which Afterimage will not work around; ask the owner for a public page or a test URL`);
      }
      throw new SourceFetchError(`HTTP ${res.status} from ${current.host}`);
    }
    let buf: Uint8Array;
    try {
      buf = await readCapped(res, this.#maxBytes);
    } catch (e) {
      throw new SourceFetchError((e as Error).message);
    }
    const contentType = res.headers.get("content-type") ?? "";
    const isBinary = /pdf|octet-stream/i.test(contentType) || (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46);
    return { body: isBinary ? buf : new TextDecoder().decode(buf), contentType, finalUrl: current.href };
  }

  async #browser(source: SourceConfig): Promise<{ body: string; finalUrl: string }> {
    await this.#politeWait(new URL(source.url));
    const ctx = await newContext(this.#ua);
    try {
      await guardBrowserContext(ctx, source.url);
      const page = await ctx.newPage();
      const res = await page.goto(source.url, { waitUntil: "networkidle", timeout: this.#timeout });
      if (!sameSite(new URL(source.url), new URL(page.url()))) {
        throw new SourceFetchError(`the page moved to another site (${new URL(page.url()).host}); not reading it`);
      }
      if (res && !res.ok()) throw new SourceFetchError(`HTTP ${res.status()} from ${new URL(source.url).host}`);
      if (source.wait_for_selector) await page.waitForSelector(source.wait_for_selector, { timeout: this.#timeout });
      return { body: await page.content(), finalUrl: page.url() };
    } catch (e) {
      if (e instanceof SourceFetchError) throw e;
      throw new SourceFetchError(`browser could not load ${source.url}: ${(e as Error).message.split("\n")[0]}`);
    } finally {
      await ctx.close().catch(() => undefined);
    }
  }

  /** Does this plain HTML look like its content is filled in by JavaScript? */
  static needsJavaScript(html: string): boolean {
    if (EMPTY_SHELL.test(html)) return true;
    const text = extractHtml(html).map((r) => r.text).join(" ");
    if (LOADING.test(text)) return true;
    return text.length < 200 && /<script\b/i.test(html);
  }

  /**
   * Fetches a source. `preferBrowser` remembers an earlier automatic decision, so a page that once
   * needed JavaScript is not fetched twice every time.
   */
  async fetch(source: SourceConfig, opts: { preferBrowser?: boolean } = {}): Promise<FetchResult> {
    const r = await this.#fetchAny(source, opts);
    if ((source.type === "html" || source.type === "jsonld") && typeof r.body === "string" && /html/i.test(r.contentType || "html")) {
      const wall = htmlWall(r.body);
      if (wall) throw new SourceFetchError(`the page shows a ${wall === "CAPTCHA" ? "CAPTCHA" : "login wall"} instead of its content; Afterimage will not work around it, and stores nothing from it`);
    }
    return r;
  }

  async #fetchAny(source: SourceConfig, opts: { preferBrowser?: boolean }): Promise<FetchResult> {
    assertAuthorized(source, "source");
    await this.assertRobotsAllow(source.url);
    const canRender = source.type === "html" || source.type === "jsonld";
    if (canRender && (source.render === "browser" || (source.render === "auto" && opts.preferBrowser))) {
      const r = await this.#browser(source);
      return { body: r.body, contentType: "text/html", render: "browser", finalUrl: r.finalUrl };
    }
    const plain = await this.#plain(source.url);
    if (canRender && source.render === "auto" && typeof plain.body === "string" && /html/i.test(plain.contentType || "html") && Fetcher.needsJavaScript(plain.body)) {
      const r = await this.#browser(source);
      return { body: r.body, contentType: "text/html", render: "browser", finalUrl: r.finalUrl };
    }
    return { ...plain, render: "fetch" };
  }
}

/**
 * Rules for everything a headless page loads, installed on the whole browser context so they also
 * cover frames and popups: no pictures, video or fonts (never facts, and lighter on the site); no
 * top-level navigation to another site; nothing inside the private network unless the authorized
 * page itself lives there; popups are closed. Shared with the chat-widget prober.
 */
export async function guardBrowserContext(ctx: BrowserContext, authorizedUrl: string): Promise<void> {
  const authorized = new URL(authorizedUrl);
  const authorizedIsPrivate = isExplicitlyPrivate(authorized.hostname);
  let first = true;
  ctx.on("page", (p) => {
    if (first) first = false;
    else void p.close().catch(() => undefined);
  });
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const t = req.resourceType();
    if (t === "image" || t === "media" || t === "font") return route.abort();
    let target: URL;
    try {
      target = new URL(req.url());
    } catch {
      return route.abort();
    }
    let topLevel: boolean;
    try {
      topLevel = req.isNavigationRequest() && req.frame().parentFrame() === null;
    } catch {
      topLevel = req.isNavigationRequest();
    }
    if (topLevel && !sameSite(authorized, target)) return route.abort();
    if (!(await requestAllowed(authorized, target, authorizedIsPrivate))) return route.abort();
    return route.continue();
  });
}
