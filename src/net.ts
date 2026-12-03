/**
 * Network safety helpers: reading a response with a hard size limit, and recognising private,
 * loopback and link-local addresses, so a watched page cannot make Afterimage (or its headless
 * browser) reach into the network it runs on.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isLocalUrl } from "./config.ts";

export class TooLargeError extends Error {
  override name = "TooLargeError";
}

/** Reads a body as a stream and stops as soon as it passes `maxBytes`. */
export async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new TooLargeError(`response too large (${declared} bytes, limit ${maxBytes})`);
  }
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new TooLargeError(`response too large (more than ${maxBytes} bytes)`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function v4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, p) => (acc << 8) + Number(p), 0) >>> 0;
}
const inRange = (ip: number, base: string, bits: number) => {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ip & mask) === (v4ToInt(base) & mask);
};

export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const n = v4ToInt(ip);
    return (
      inRange(n, "0.0.0.0", 8) || inRange(n, "10.0.0.0", 8) || inRange(n, "100.64.0.0", 10) || inRange(n, "127.0.0.0", 8) ||
      inRange(n, "169.254.0.0", 16) || inRange(n, "172.16.0.0", 12) || inRange(n, "192.0.0.0", 24) || inRange(n, "192.168.0.0", 16) ||
      inRange(n, "198.18.0.0", 15) || inRange(n, "224.0.0.0", 4) || inRange(n, "240.0.0.0", 4)
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return isPrivateIp(mapped[1]!);
    return s === "::" || s === "::1" || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || s.startsWith("ff");
  }
  return false;
}

const cache = new Map<string, { at: number; priv: boolean }>();

/** True if a hostname is, or resolves to, a private/loopback/link-local address. */
export async function isPrivateHost(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host)) return isPrivateIp(host);
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  const hit = cache.get(host);
  if (hit && Date.now() - hit.at < 300_000) return hit.priv;
  let priv: boolean;
  try {
    const addrs = await lookup(host, { all: true });
    priv = addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address));
  } catch {
    priv = true; // cannot resolve: treat as unsafe
  }
  cache.set(host, { at: Date.now(), priv });
  return priv;
}

/** Same site: same host (ignoring "www."), and the same port unless http was upgraded to https. */
export function sameSite(a: URL, b: URL): boolean {
  const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");
  if (host(a) !== host(b)) return false;
  if (a.port === b.port) return true;
  return a.protocol === "http:" && b.protocol === "https:" && b.port === "";
}

/**
 * May a page loaded for an authorized URL make this request? Requests into the private network are
 * only allowed when the authorized URL is itself on this machine or a private host (the demo world,
 * an intranet the operator chose to watch).
 */
export async function requestAllowed(authorized: URL, target: URL, authorizedIsPrivate: boolean): Promise<boolean> {
  if (target.protocol === "data:" || target.protocol === "blob:" || target.protocol === "about:") return true;
  if (target.protocol !== "http:" && target.protocol !== "https:") return false;
  if (authorizedIsPrivate || isLocalUrl(authorized.href)) return true;
  return !(await isPrivateHost(target.hostname));
}
