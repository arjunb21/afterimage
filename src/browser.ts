/** One shared headless Chromium for JavaScript pages and chat widgets, started on first use. */
import { chromium, type Browser, type BrowserContext } from "playwright";

let browser: Promise<Browser> | undefined;

export async function getBrowser(): Promise<Browser> {
  browser ??= chromium.launch({ headless: true }).catch((e: unknown) => {
    browser = undefined;
    throw e;
  });
  return browser;
}

export async function newContext(userAgent: string): Promise<BrowserContext> {
  const b = await getBrowser();
  return b.newContext({ userAgent, locale: "nl-NL", viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
}

export async function closeBrowser(): Promise<void> {
  const b = browser;
  browser = undefined;
  if (b) await (await b).close().catch(() => undefined);
}
