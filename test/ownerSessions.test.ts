import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createOwnerLink, checkOwnerLink } from '../src/gaps/ownerLinks.js';
import { OWNER_SESSION_DAYS, checkOwnerSession, createOwnerSession, revokeAll, signInWithLink } from '../src/gaps/ownerSessions.js';
import { purgeExpired } from '../src/notify/purge.js';

const NOW = new Date('2030-01-01T00:00:00Z');
const day = (n: number) => new Date(+NOW + n * 86_400_000);
let db: Db;
beforeEach(async () => { db = await openDb(); });

describe('owner sessions', () => {
  it('lasts 30 days', () => expect(OWNER_SESSION_DAYS).toBe(30));

  it('creates a 32-byte hex id and stores only its sha256', async () => {
    const { sessionId, expiresAt } = await createOwnerSession(db, 't1', NOW);
    expect(sessionId).toMatch(/^[0-9a-f]{64}$/);
    expect(expiresAt).toEqual(day(30));
    const rows = (await db.query<{ session_hash: string }>('select session_hash from owner_sessions')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.session_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]!.session_hash).not.toBe(sessionId);
  });

  it('is valid on day 29 and not on day 31', async () => {
    const { sessionId } = await createOwnerSession(db, 't1', NOW);
    expect(await checkOwnerSession(db, 't1', sessionId, day(29))).toBe(true);
    expect(await checkOwnerSession(db, 't1', sessionId, day(31))).toBe(false);
  });

  it('session is bound to its tenant', async () => {
    const { sessionId } = await createOwnerSession(db, 't1', NOW);
    expect(await checkOwnerSession(db, 't1', sessionId, NOW)).toBe(true);
    expect(await checkOwnerSession(db, 't2', sessionId, NOW)).toBe(false);
  });

  it('rejects unknown, malformed and non-string ids', async () => {
    await createOwnerSession(db, 't1', NOW);
    for (const v of ['a'.repeat(64), 'short', '', undefined, null, 5, {}, ['x']]) {
      expect(await checkOwnerSession(db, 't1', v, NOW)).toBe(false);
    }
  });

  it('revokeAll cancels open links', async () => {
    const { token } = await createOwnerLink(db, 't1', NOW);
    const other = await createOwnerLink(db, 't2', NOW);
    const { sessionId } = await createOwnerSession(db, 't1', NOW);
    const s2 = await createOwnerSession(db, 't2', NOW);
    await revokeAll(db, 't1');
    expect(await checkOwnerLink(db, 't1', token, NOW)).toBe(false);
    expect(await checkOwnerSession(db, 't1', sessionId, NOW)).toBe(false);
    expect(await checkOwnerLink(db, 't2', other.token, NOW)).toBe(true);
    expect(await checkOwnerSession(db, 't2', s2.sessionId, NOW)).toBe(true);
  });

  it('purge removes expired sessions and keeps live ones', async () => {
    const old = await createOwnerSession(db, 't1', new Date('2000-01-01T00:00:00Z'));
    const live = await createOwnerSession(db, 't1', NOW);
    const r = await purgeExpired(db, NOW);
    expect(r.ownerSessions).toBe(1);
    expect(await checkOwnerSession(db, 't1', old.sessionId, new Date('2000-01-02T00:00:00Z'))).toBe(false);
    expect(await checkOwnerSession(db, 't1', live.sessionId, NOW)).toBe(true);
  });

  it('signInWithLink makes no session when the link was revoked after the check', async () => {
    const { token } = await createOwnerLink(db, 't1', NOW);
    expect(await checkOwnerLink(db, 't1', token, NOW)).toBe(true); // the route's check passes...
    await revokeAll(db, 't1'); // ...then sign out everywhere wins
    expect(await signInWithLink(db, 't1', token, NOW)).toBeNull();
    expect((await db.query('select 1 from owner_sessions')).rows).toHaveLength(0);
  });

  it('signInWithLink needs an unexpired link of the same tenant', async () => {
    const { token } = await createOwnerLink(db, 't1', NOW);
    expect(await signInWithLink(db, 't2', token, NOW)).toBeNull();
    expect(await signInWithLink(db, 't1', token, day(15))).toBeNull();
    const ok = await signInWithLink(db, 't1', token, NOW);
    expect(ok && (await checkOwnerSession(db, 't1', ok.sessionId, NOW))).toBe(true);
  });
});
