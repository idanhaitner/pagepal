import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent } from 'undici';

/** Resolves a hostname to all of its addresses. Injectable so tests never touch DNS. */
export type Resolver = (host: string) => Promise<string[]>;

export const defaultResolver: Resolver = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

function v4Blocked(a: number, b: number, c = 1): boolean {
  return (
    a === 0 || // unspecified / "this network"
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64/10
    (a === 169 && b === 254) || // link-local
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments 192.0.0.0/24
    (a === 198 && (b === 18 || b === 19)) || // benchmarking 198.18.0.0/15
    a >= 224 // multicast, reserved, broadcast
  );
}

/** Expand an IPv6 literal into 8 16-bit groups (handles :: and a trailing dotted IPv4). */
function v6Groups(addr: string): number[] | null {
  let s = addr.toLowerCase();
  const pct = s.indexOf('%');
  if (pct >= 0) s = s.slice(0, pct);
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (dotted) {
    const o = dotted.slice(1).map(Number);
    if (o.some((n) => n > 255)) return null;
    s = s.slice(0, dotted.index) + ((o[0]! << 8) | o[1]!).toString(16) + ':' + ((o[2]! << 8) | o[3]!).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const nums = all.map((g) => parseInt(g, 16));
  return nums.length === 8 && nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? nums : null;
}

/** True for any address that is not a plain public unicast address. Unparseable input is blocked. */
export function isBlockedAddress(addr: string): boolean {
  const kind = isIP(addr);
  if (kind === 4) {
    const p = addr.split('.').map(Number);
    return v4Blocked(p[0]!, p[1]!, p[2]!);
  }
  if (kind !== 6) return true;
  const g = v6Groups(addr);
  if (!g) return true;
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return v4Blocked(g[6]! >> 8, g[6]! & 255, g[7]! >> 8); // IPv4-mapped
  // NAT64 64:ff9b::/96 embeds an IPv4 in the last 32 bits; decode and vet it.
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return v4Blocked(g[6]! >> 8, g[6]! & 255, g[7]! >> 8);
  // 6to4 2002::/16 embeds an IPv4 in bits 16-47.
  if (g[0] === 0x2002) return v4Blocked(g[1]! >> 8, g[1]! & 255, g[2]! >> 8);
  if (g.slice(0, 6).every((x) => x === 0)) return true; // deprecated IPv4-compatible
  if ((g[0]! & 0xfe00) === 0xfc00) return true; // unique-local fc00::/7
  if ((g[0]! & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((g[0]! & 0xff00) === 0xff00) return true; // multicast
  return false;
}

/**
 * Vets `raw` and returns the addresses it was vetted against: an http(s) URL whose host is public (every resolved
 * address must be public). `guardedFetch` connects to exactly these addresses, so a hostile DNS server cannot answer
 * differently between the check and the connection (DNS rebinding, VS-04).
 */
async function vetUrl(raw: string, resolve: Resolver): Promise<{ host: string; addrs: string[] }> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('Blocked: invalid URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Blocked: only http and https are allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) throw new Error('Blocked: non-public host');
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new Error('Blocked: non-public address');
    return { host, addrs: [host] };
  }
  let addrs: string[];
  try {
    addrs = await resolve(host);
  } catch {
    throw new Error('Blocked: host did not resolve');
  }
  if (addrs.length === 0) throw new Error('Blocked: host did not resolve');
  if (addrs.some(isBlockedAddress)) throw new Error('Blocked: host resolves to a non-public address');
  return { host, addrs };
}

/** Throws unless `raw` is an http(s) URL whose host is a public address. */
export async function assertPublicUrl(raw: string, resolve: Resolver = defaultResolver): Promise<void> {
  await vetUrl(raw, resolve);
}

/** Hosts vetted just before a request, with the addresses the connection may use. Unknown host: the connect fails. */
const vetted = new Map<string, string[]>();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LookupCb = (err: Error | null, address: any, family?: number) => void;

/** Shared undici agent whose DNS lookup returns only the addresses `vetUrl` approved (Host header and TLS SNI stay the hostname). */
const pinnedAgent = new Agent({
  connect: {
    lookup: (hostname: string, options: { all?: boolean }, cb: LookupCb) => {
      const addrs = vetted.get(hostname.replace(/\.$/, '').toLowerCase());
      if (!addrs || addrs.length === 0) return cb(new Error('Blocked: host was not vetted'), '');
      if (options?.all) return cb(null, addrs.map((address) => ({ address, family: isIP(address) })));
      cb(null, addrs[0]!, isIP(addrs[0]!));
    },
  },
});

/**
 * Wrap a fetch so every request (including each redirect hop the crawler makes) is vetted first, and the connection
 * is pinned to the vetted addresses (closes DNS rebinding). `inner` must be undici-compatible for the pin to apply;
 * a test double just ignores the `dispatcher` option.
 */
export function guardedFetch(inner: typeof fetch = fetch, resolve: Resolver = defaultResolver): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const { host, addrs } = await vetUrl(url, resolve);
    vetted.set(host, addrs);
    return inner(input as never, { ...init, dispatcher: pinnedAgent } as never);
  }) as typeof fetch;
}
