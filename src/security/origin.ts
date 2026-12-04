import type { Tenant } from '../tenants/types.js';

/** Normalize to scheme+host+port. Returns null for anything that is not a well-formed http(s) origin. */
export function normalizeOrigin(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  return u.origin;
}

/** True only when the request Origin exactly matches (scheme+host+port) one of the tenant's allowed origins. */
export function isAllowedOrigin(tenant: Tenant, origin: string | undefined): boolean {
  if (origin === undefined) return false;
  const o = normalizeOrigin(origin);
  if (o === null) return false;
  return tenant.allowedOrigins.some((a) => normalizeOrigin(a) === o);
}
