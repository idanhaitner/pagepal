import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from '../db/client.js';

export const OWNER_LINK_DAYS = 14;
const TOKEN_RE = /^[0-9a-f]{64}$/;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Make a private owner link token. Only its sha256 is stored; the raw token is returned once. */
export async function createOwnerLink(db: Db, tenantId: string, now: Date = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(+now + OWNER_LINK_DAYS * 86_400_000);
  await db.query('insert into owner_links(token_hash, tenant_id, created_at, expires_at) values ($1, $2, $3, $4)', [
    sha256(token), tenantId, now, expiresAt,
  ]);
  return { token, expiresAt };
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** True only for a well-formed, unexpired token that was issued for this tenant. */
export async function checkOwnerLink(db: Db, tenantId: string, token: unknown, now: Date = new Date()): Promise<boolean> {
  if (typeof token !== 'string' || !TOKEN_RE.test(token) || typeof tenantId !== 'string') return false;
  const res = await db.query<{ tenant_id: string; expires_at: Date }>(
    'select tenant_id, expires_at from owner_links where token_hash = $1',
    [sha256(token)],
  );
  const row = res.rows[0];
  if (!row) return false;
  return safeEqual(row.tenant_id, tenantId) && new Date(row.expires_at) > now;
}

/** Expiry of a token's link (call only after checkOwnerLink passed). */
export async function ownerLinkExpiry(db: Db, token: string): Promise<Date | null> {
  const res = await db.query<{ expires_at: Date }>('select expires_at from owner_links where token_hash = $1', [sha256(token)]);
  return res.rows[0] ? new Date(res.rows[0].expires_at) : null;
}
