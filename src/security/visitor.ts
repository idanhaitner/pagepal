import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

/**
 * IPv6 visitors are keyed by their /64: one subscriber normally owns a whole /64, so keying by the full address
 * would let one machine mint unlimited rate-limit buckets (VS-03). IPv4 and unparseable values are used as given.
 */
export function visitorSubject(ip: string): string {
  const bare = ip.replace(/^\[|\]$/g, '').split('%')[0]!;
  if (isIP(bare) !== 6) return ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (mapped) return mapped[1]!; // IPv4-mapped: really an IPv4 visitor
  // Expand "::" and a trailing dotted quad into 8 groups, keep the first 4.
  let head = bare;
  const quad = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(head);
  if (quad) head = head.replace(quad[0], ((+quad[1]! << 8) | +quad[2]!).toString(16) + ':' + ((+quad[3]! << 8) | +quad[4]!).toString(16));
  const [l, r = ''] = head.split('::');
  const left = l ? l.split(':') : [];
  const right = head.includes('::') && r ? r.split(':') : [];
  const groups = head.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':') + '::/64';
}

/** Pseudonymous visitor id: HMAC-SHA256(`${tenantId}:${subject}`) keyed by a server secret. The raw IP is never stored. */
export function visitorKey(ip: string, tenantId: string, secret: string): string {
  return createHmac('sha256', secret).update(`${tenantId}:${visitorSubject(ip)}`).digest('hex');
}
