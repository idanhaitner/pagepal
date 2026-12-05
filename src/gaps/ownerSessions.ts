import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from '../db/client.js';

export const OWNER_SESSION_DAYS = 30;
const ID_RE = /^[0-9a-f]{64}$/;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Start a session. Only the sha256 of the id is stored; the raw id goes to the browser cookie once. */
export async function createOwnerSession(db: Db, tenantId: string, now: Date = new Date()): Promise<{ sessionId: string; expiresAt: Date }> {
  const sessionId = randomBytes(32).toString('hex');
  const expiresAt = new Date(+now + OWNER_SESSION_DAYS * 86_400_000);
  await db.query('insert into owner_sessions(session_hash, tenant_id, created_at, expires_at) values ($1, $2, $3, $4)', [
    sha256(sessionId), tenantId, now, expiresAt,
  ]);
  return { sessionId, expiresAt };
}

async function lookup(db: Db, tenantId: string, sessionId: unknown, now: Date): Promise<Date | null> {
  if (typeof sessionId !== 'string' || !ID_RE.test(sessionId) || typeof tenantId !== 'string') return null;
  const res = await db.query<{ tenant_id: string; expires_at: Date }>(
    'select tenant_id, expires_at from owner_sessions where session_hash = $1',
    [sha256(sessionId)],
  );
  const row = res.rows[0];
  if (!row || !safeEqual(row.tenant_id, tenantId)) return null;
  const exp = new Date(row.expires_at);
  return exp > now ? exp : null;
}

/** True only for a well-formed, unexpired session that was created for this tenant. */
export async function checkOwnerSession(db: Db, tenantId: string, sessionId: unknown, now: Date = new Date()): Promise<boolean> {
  return (await lookup(db, tenantId, sessionId, now)) !== null;
}

/** Expiry of a valid session, or null. */
export const ownerSessionExpiry = lookup;

/**
 * Sign in with an owner link: the session row is inserted only while that link still exists for the tenant and is
 * unexpired, in one statement, so a concurrent "sign out everywhere" cannot leave a fresh session behind.
 */
export async function signInWithLink(
  db: Db, tenantId: string, token: string, now: Date = new Date(),
): Promise<{ sessionId: string; expiresAt: Date } | null> {
  const sessionId = randomBytes(32).toString('hex');
  const expiresAt = new Date(+now + OWNER_SESSION_DAYS * 86_400_000);
  const res = await db.query(
    `insert into owner_sessions(session_hash, tenant_id, created_at, expires_at)
     select $1, $2, $3::timestamptz, $4::timestamptz
     where exists (select 1 from owner_links where token_hash = $5 and tenant_id = $2 and expires_at > $3::timestamptz)
     returning 1`,
    [sha256(sessionId), tenantId, now.toISOString(), expiresAt.toISOString(), sha256(token)],
  );
  return res.rows.length === 1 ? { sessionId, expiresAt } : null;
}

/** Sign out everywhere: end every session and cancel every open owner link of the tenant, in one statement. */
export async function revokeAll(db: Db, tenantId: string): Promise<void> {
  await db.query(
    `with s as (delete from owner_sessions where tenant_id = $1 returning 1)
     delete from owner_links where tenant_id = $1`,
    [tenantId],
  );
}
