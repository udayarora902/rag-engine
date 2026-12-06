import { lookup, type LookupAddress, type LookupOptions } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { Agent, fetch, type Dispatcher } from 'undici';
import { HttpError } from './errors.ts';

/**
 * Fetching user-supplied URLs from a server is an SSRF risk: without checks,
 * http://169.254.169.254/ or http://localhost:5432/ reach things the caller
 * never should. Every address is checked at connect time, after DNS
 * resolution, so a hostname that re-resolves to a private IP (DNS rebinding)
 * is caught too, on every redirect hop.
 */
const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23],
  ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) blocked.addSubnet(net, prefix, 'ipv6');

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, 'ipv4');
  if (family !== 6) return true;
  const ip = address.toLowerCase();
  // IPv4-mapped IPv6 (::ffff:127.0.0.1 or ::ffff:7f00:1) is just IPv4 in disguise.
  const dotted = /^(?:0{0,4}:){0,5}:?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (dotted?.[1]) return isBlockedAddress(dotted[1]);
  const hex = /^(?:0{0,4}:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (hex?.[1] && hex[2]) {
    const n = (parseInt(hex[1], 16) << 16) | parseInt(hex[2], 16);
    return isBlockedAddress([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
  }
  return blocked.check(ip, 'ipv6');
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

export function safeLookup(hostname: string, options: LookupOptions, callback: LookupCallback): void {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    const list = addresses as LookupAddress[];
    if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
      const error: NodeJS.ErrnoException = new Error(`${hostname} resolves to a private or reserved address`);
      error.code = 'EBLOCKED';
      return callback(error, []);
    }
    if (options.all) callback(null, list);
    else callback(null, list[0]!.address, list[0]!.family);
  });
}

const safeAgent = new Agent({
  connect: { lookup: safeLookup as never, timeout: 10_000 },
  headersTimeout: 15_000,
  bodyTimeout: 15_000,
});

/** Validate a URL before any network access. Only plain http(s) on default ports. */
export function parsePublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HttpError(400, 'url is not valid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError(400, 'url must use http or https');
  if (url.username || url.password) throw new HttpError(400, 'url must not contain credentials');
  if (url.port && url.port !== '80' && url.port !== '443') throw new HttpError(400, 'url must use the default port');
  // Literal IPs skip DNS, so check them here; hostnames are checked at connect time.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && isBlockedAddress(host)) throw new HttpError(400, 'url points to a private or reserved address');
  return url;
}

export interface Fetched {
  url: string;
  contentType: string;
  body: Uint8Array;
}

export interface FetchOptions {
  maxBytes: number;
  timeoutMs?: number;
  /** Tests swap in a mock transport; production always uses the address-checking agent. */
  dispatcher?: Dispatcher;
}

export async function fetchUrl(raw: string, { maxBytes, timeoutMs = 20_000, dispatcher = safeAgent }: FetchOptions): Promise<Fetched> {
  let url = parsePublicUrl(raw);
  const signal = AbortSignal.timeout(timeoutMs);

  for (let hop = 0; ; hop++) {
    let res;
    try {
      res = await fetch(url, {
        dispatcher,
        redirect: 'manual',
        signal,
        headers: { 'user-agent': 'rag-engine/0.1', accept: 'text/html, text/markdown, text/plain, application/pdf;q=0.9, */*;q=0.1' },
      });
    } catch (err) {
      const cause = (err as { cause?: NodeJS.ErrnoException }).cause;
      if (cause?.code === 'EBLOCKED') throw new HttpError(400, 'url points to a private or reserved address');
      if ((err as Error).name === 'TimeoutError') throw new HttpError(504, 'timed out fetching url');
      throw new HttpError(502, `could not fetch url: ${cause?.code ?? (err as Error).message}`);
    }

    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      if (hop >= 5) throw new HttpError(502, 'too many redirects');
      url = parsePublicUrl(new URL(location, url).href);
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new HttpError(502, `url returned HTTP ${res.status}`);
    }
    if (Number(res.headers.get('content-length') ?? 0) > maxBytes) {
      await res.body?.cancel();
      throw new HttpError(413, `document is larger than ${maxBytes / 1024 / 1024} MB`);
    }

    // content-length can be absent or wrong, so enforce the limit while reading.
    const parts: Uint8Array[] = [];
    let size = 0;
    try {
      for await (const part of res.body ?? []) {
        size += part.byteLength;
        if (size > maxBytes) throw new HttpError(413, `document is larger than ${maxBytes / 1024 / 1024} MB`);
        parts.push(part);
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if ((err as Error).name === 'TimeoutError') throw new HttpError(504, 'timed out fetching url');
      throw new HttpError(502, `connection dropped while fetching url: ${(err as Error).message}`);
    }
    return { url: url.href, contentType: res.headers.get('content-type') ?? '', body: Buffer.concat(parts) };
  }
}
