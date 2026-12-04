import { createHmac } from 'node:crypto';

/** Pseudonymous visitor id: HMAC-SHA256(`${tenantId}:${ip}`) keyed by a server secret. The raw IP is never stored. */
export function visitorKey(ip: string, tenantId: string, secret: string): string {
  return createHmac('sha256', secret).update(`${tenantId}:${ip}`).digest('hex');
}
