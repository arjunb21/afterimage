/**
 * Network safety helpers: reading a response with a hard size limit, and recognising private,
 * loopback and link-local addresses, so a watched page cannot make Afterimage (or its headless
 * browser) reach into the network it runs on.
 */
import { lookup } from "node:dns/promises";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch, type RequestInit as UndiciInit } from "undici";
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

const V4_PRIVATE: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const V6_PRIVATE: [string, number][] = [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8], ["100::", 64], ["2001:db8::", 32],
];

const blockV4 = new BlockList();
for (const [a, bits] of V4_PRIVATE) blockV4.addSubnet(a, bits, "ipv4");
const blockV6 = new BlockList();
for (const [a, bits] of V6_PRIVATE) blockV6.addSubnet(a, bits, "ipv6");

/** Parses an IPv6 address (including "::" and a dotted IPv4 tail) into 16 bytes. */
function v6Bytes(ip: string): number[] | undefined {
  let s = ip.toLowerCase().replace(/%.*$/, "");
  const v4tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4tail) {
    const p = v4tail[1]!.split(".").map(Number);
    s = s.slice(0, -v4tail[1]!.length) + `${((p[0]! << 8) | p[1]!).toString(16)}:${((p[2]! << 8) | p[3]!).toString(16)}`;
  }
  const [head, tail] = s.split("::") as [string, string | undefined];
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const missing = 8 - h.length - t.length;
  if (missing < 0 || (tail === undefined && missing !== 0)) return undefined;
  const groups = [...h, ...Array<string>(missing).fill("0"), ...t].map((g) => parseInt(g || "0", 16));
  if (groups.length !== 8 || groups.some((g) => !Number.isFinite(g) || g < 0 || g > 0xffff)) return undefined;
  return groups.flatMap((g) => [g >> 8, g & 0xff]);
}

const v4FromBytes = (b: number[]) => b.join(".");

export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip.replace(/%.*$/, ""));
  if (v === 4) return blockV4.check(ip, "ipv4");
  if (v !== 6) return false;
  const b = v6Bytes(ip);
  if (!b) return true; // unparseable: do not trust it
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  // IPv4 hidden inside IPv6: mapped (::ffff:a.b.c.d), compatible (::a.b.c.d), NAT64 (64:ff9b::/96), 6to4 (2002::/16).
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return blockV4.check(v4FromBytes(b.slice(12)), "ipv4");
  if (zero(0, 12) && !zero(12, 16) && !(zero(12, 15) && b[15] === 1)) return blockV4.check(v4FromBytes(b.slice(12)), "ipv4");
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zero(4, 12)) return blockV4.check(v4FromBytes(b.slice(12)), "ipv4");
  if (b[0] === 0x20 && b[1] === 0x02) return blockV4.check(v4FromBytes(b.slice(2, 6)), "ipv4");
  return blockV6.check(ip.replace(/%.*$/, ""), "ipv6");
}

const cache = new Map<string, { at: number; priv: boolean }>();

/** True if a hostname is, or resolves to, a private/loopback/link-local address. */
/**
 * Whether an authorized URL's host is private by its name alone (an IP literal in a private range,
 * localhost, *.localhost, *.local, *.internal, *.test). Decided without DNS, so a failing or hostile
 * resolver can never widen what a page loaded for a public site may reach.
 */
export function isExplicitlyPrivate(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host)) return isPrivateIp(host);
  return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".test");
}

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
    return true; // cannot resolve: treat as unsafe, and do not cache a passing DNS failure
  }
  cache.set(host, { at: Date.now(), priv });
  return priv;
}

/** Same site: same host (ignoring "www."), the same port unless http was upgraded to https, and never https down to http. */
export function sameSite(a: URL, b: URL): boolean {
  const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");
  if (host(a) !== host(b)) return false;
  if (a.protocol === "https:" && b.protocol === "http:") return false;
  if (a.port === b.port) return true;
  return a.protocol === "http:" && b.protocol === "https:" && b.port === "";
}

type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;

/**
 * A DNS lookup for outgoing connections that refuses private, loopback and link-local addresses.
 * It runs when the connection is made, on the very address that is connected to, so a resolver
 * that answers "public" first and "private" a moment later (DNS rebinding) cannot get through.
 */
export function makeSafeLookup(resolve: Resolve = (h) => lookup(h, { all: true })): LookupFunction {
  return ((hostname: string, options: { all?: boolean }, callback: (err: Error | null, address?: unknown, family?: number) => void) => {
    resolve(hostname).then(
      (addrs) => {
        const bad = addrs.length === 0 ? undefined : addrs.find((a) => isPrivateIp(a.address));
        if (addrs.length === 0 || bad) {
          const e = Object.assign(new Error(`${hostname} resolves to a private address${bad ? ` (${bad.address})` : ""}; Afterimage only reaches public sites unless the authorized URL is itself private`), { code: "EPRIVATE" });
          return callback(e);
        }
        if (options?.all) return callback(null, addrs.map((a) => ({ address: a.address, family: a.family })));
        callback(null, addrs[0]!.address, addrs[0]!.family);
      },
      (e: Error) => callback(e),
    );
  }) as LookupFunction;
}

let publicOnly: Agent | undefined;
let anyAddress: Agent | undefined;

/**
 * fetch() for every request Afterimage makes to a watched site or an agent. Unless the authorized
 * URL is itself private (the demo world, an intranet the operator chose), the address is checked at
 * connect time and private addresses are refused.
 */
export async function guardedFetch(url: string | URL, init: UndiciInit, o: { allowPrivate: boolean }): Promise<Response> {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!o.allowPrivate && isIP(host) && isPrivateIp(host)) {
    throw Object.assign(new Error(`${host} is a private address; Afterimage only reaches public sites unless the authorized URL is itself private`), { code: "EPRIVATE" });
  }
  const dispatcher = o.allowPrivate ? (anyAddress ??= new Agent()) : (publicOnly ??= new Agent({ connect: { lookup: makeSafeLookup() } }));
  try {
    return (await undiciFetch(u, { ...init, dispatcher })) as unknown as Response;
  } catch (e) {
    // undici wraps connection errors as "fetch failed"; surface the reason (such as a private address).
    const cause = (e as { cause?: Error }).cause;
    if (cause && (cause as { code?: string }).code === "EPRIVATE") throw cause;
    throw e;
  }
}

/** Whether requests for this authorized URL may go to private addresses: only if it is private itself. */
export function privateAllowedFor(authorized: string | URL): boolean {
  const u = new URL(authorized);
  return isExplicitlyPrivate(u.hostname) || isLocalUrl(u.href);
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
