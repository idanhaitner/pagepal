import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import type { Embedder } from '../src/ai/embedder.js';
import { createHash } from 'node:crypto';
import { OWNER_LINK_DAYS, checkOwnerLink, createOwnerLink } from '../src/gaps/ownerLinks.js';
import { buildGapDigest } from '../src/gaps/digest.js';
import type { Tenant } from '../src/tenants/types.js';
import { GAP_SIMILARITY, openGaps, updateGaps } from '../src/gaps/cluster.js';

const DOG = [1, 0, 0];
const dogish = (x: number) => [x, Math.sqrt(1 - x * x), 0];
const VECS: Record<string, number[]> = {
  'Can I bring my dog?': DOG,
  'are dogs allowed': dogish(0.95),
  'Dogs OK?': dogish(0.9),
  'Do you rent e-bikes?': [0, 0, 1],
  '<b>hi</b> <script>x</script>': [0, 1, 0],
};
const embedder: Embedder = {
  async embed(texts) {
    return texts.map((t) => {
      const v = VECS[t];
      if (!v) throw new Error('no vector for ' + t);
      const full = new Array<number>(1024).fill(0);
      v.forEach((x, i) => (full[i] = x));
      return full;
    });
  },
};

let db: Db;
const T = 't1';
const since = new Date('2020-01-01');
async function add(q: string, opts: { tenant?: string; answered?: boolean; at?: string } = {}) {
  await db.query('insert into messages(tenant_id, question, answer, answered, created_at) values ($1,$2,$3,$4,$5)', [
    opts.tenant ?? T, q, 'x', opts.answered ?? false, opts.at ?? '2026-01-01T00:00:00Z',
  ]);
}
beforeEach(async () => {
  db = await openDb();
});

describe('updateGaps', () => {
  it('groups paraphrases, separates other topics, label is most frequent', async () => {
    await add('Can I bring my dog?', { at: '2026-01-01T00:00:00Z' });
    await add('are dogs allowed', { at: '2026-01-02T00:00:00Z' });
    await add('are dogs allowed', { at: '2026-01-03T00:00:00Z' });
    await add('Dogs OK?', { at: '2026-01-04T00:00:00Z' });
    await add('Do you rent e-bikes?');
    await add('  Do you   rent‮ e-bikes?  ');
    await add('Can I bring my dog?', { answered: true });
    expect(await updateGaps(db, embedder, T, since)).toEqual({ created: 2, updated: 0 });
    const gaps = await openGaps(db, T);
    expect(gaps).toHaveLength(2);
    expect(gaps[0]).toMatchObject({ label: 'are dogs allowed', count: 4 });
    expect(gaps[0]!.wordings.sort()).toEqual(['Can I bring my dog?', 'Dogs OK?', 'are dogs allowed']);
    expect(gaps[0]!.lastSeen.toISOString()).toBe('2026-01-04T00:00:00.000Z');
    expect(gaps[1]).toMatchObject({ label: 'Do you rent e-bikes?', count: 2 });
    expect(GAP_SIMILARITY).toBeGreaterThanOrEqual(0.75);
  });

  it('a second run with no new messages changes nothing; grouped messages are skipped', async () => {
    await add('Can I bring my dog?');
    await updateGaps(db, embedder, T, since);
    const before = await openGaps(db, T);
    expect(await updateGaps(db, embedder, T, since)).toEqual({ created: 0, updated: 0 });
    expect(await openGaps(db, T)).toEqual(before);
  });

  it('joins new messages to an existing gap', async () => {
    await add('Can I bring my dog?');
    await updateGaps(db, embedder, T, since);
    await add('Dogs OK?');
    await add('Dogs OK?');
    expect(await updateGaps(db, embedder, T, since)).toEqual({ created: 0, updated: 1 });
    const [g] = await openGaps(db, T);
    expect(g).toMatchObject({ label: 'Dogs OK?', count: 3 });
    expect(g!.wordings).toEqual(['Can I bring my dog?', 'Dogs OK?']);
  });

  it('does not reopen an answered gap but attaches to it', async () => {
    await add('Can I bring my dog?');
    await updateGaps(db, embedder, T, since);
    await db.query("update gaps set status = 'answered', closed_at = now()");
    await add('Dogs OK?');
    expect(await updateGaps(db, embedder, T, since)).toEqual({ created: 0, updated: 1 });
    expect(await openGaps(db, T)).toEqual([]);
    const m = await db.query("select gap_id from messages where question = 'Dogs OK?'");
    expect(m.rows[0].gap_id).not.toBeNull();
    const g = await db.query('select status, count from gaps');
    expect(g.rows[0]).toMatchObject({ status: 'answered', count: 2 });
  });

  it('is tenant scoped and respects since', async () => {
    await add('Can I bring my dog?', { tenant: 'other' });
    await add('Dogs OK?', { at: '2019-01-01T00:00:00Z' });
    expect(await updateGaps(db, embedder, T, since)).toEqual({ created: 0, updated: 0 });
    expect(await openGaps(db, 'other')).toEqual([]);
  });

  it('stores HTML verbatim as plain text', async () => {
    await add('<b>hi</b> <script>x</script>');
    await updateGaps(db, embedder, T, since);
    const [g] = await openGaps(db, T);
    expect(g!.label).toBe('<b>hi</b> <script>x</script>');
  });

  it('propagates embedder errors and leaves messages ungrouped', async () => {
    await add('Can I bring my dog?');
    const bad: Embedder = { embed: async () => { throw new Error('budget'); } };
    await expect(updateGaps(db, bad, T, since)).rejects.toThrow('budget');
    const m = await db.query('select gap_id from messages');
    expect(m.rows[0].gap_id).toBeNull();
  });
});

describe('owner links', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  it('token is 64 hex, db holds only the hash, expiry is 14 days', async () => {
    const { token, expiresAt } = await createOwnerLink(db, T, now);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(+expiresAt - +now).toBe(OWNER_LINK_DAYS * 86_400_000);
    const rows = (await db.query('select * from owner_links')).rows;
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect((rows[0] as { token_hash: string }).token_hash).toBe(createHash('sha256').update(token).digest('hex'));
  });
  it('accepts the right token; rejects wrong, other tenant, expired, bad shapes', async () => {
    const { token } = await createOwnerLink(db, T, now);
    expect(await checkOwnerLink(db, T, token, now)).toBe(true);
    expect(await checkOwnerLink(db, T, '0'.repeat(64), now)).toBe(false);
    expect(await checkOwnerLink(db, 'other', token, now)).toBe(false);
    expect(await checkOwnerLink(db, T, token, new Date(+now + 15 * 86_400_000))).toBe(false);
    for (const bad of [undefined, null, 5, {}, [token], token.toUpperCase(), token.slice(1), token + 'a', ''])
      expect(await checkOwnerLink(db, T, bad, now)).toBe(false);
  });
});

describe('buildGapDigest', () => {
  const tenant: Tenant = {
    id: T, name: 'Fictional Bikes', tier: 'local', allowedOrigins: [], allowedLinkDomains: [], sources: {},
    rateLimit: { max: 20, windowSec: 600 }, dailySpendCapUsd: 1, handoff: {}, gapFixer: true,
  };
  const opts = { since, baseUrl: 'http://x.test', now: new Date('2026-06-01T00:00:00Z') };
  const build = async (tn: Tenant) => {
    await updateGaps(db, embedder, T, since);
    return buildGapDigest(db, embedder, tn, opts);
  };
  it('lists gaps by count with wordings and a private link', async () => {
    for (const q of ['Can I bring my dog?', 'Can I bring my dog?', 'are dogs allowed', 'Dogs OK?']) await add(q);
    await add('Do you rent e-bikes?');
    const d = await build(tenant);
    expect(d.subject).toBe("2 questions your bot couldn't answer this week");
    expect(d.text).toContain('1. Can I bring my dog?  (asked 4 times, 3 wordings)');
    expect(d.text).toContain('   Also asked as: "are dogs allowed" · "Dogs OK?"');
    expect(d.text).toContain('2. Do you rent e-bikes?  (asked 1 time, 1 wording)');
    expect(d.text.split('\n').filter((l) => l.includes('Also asked as'))).toHaveLength(1);
    expect(d.text).toContain('Write the answers here (private link, valid 14 days):');
    expect(d.link).toMatch(/^http:\/\/x\.test\/o\/t1\?t=[0-9a-f]{64}$/);
    expect(d.text).toContain(d.link!);
    expect(d.markdown).toContain(d.link!);
    expect(d.text).toContain('Your bot will use your answers right away and show them as "From Fictional Bikes".');
    expect(await checkOwnerLink(db, T, d.link!.split('t=')[1], opts.now)).toBe(true);
    expect(d.gaps).toHaveLength(2);
  });
  it('gapFixer off: same digest, no link, no owner_links row', async () => {
    await add('Do you rent e-bikes?');
    const d = await build({ ...tenant, gapFixer: false });
    expect(d.link).toBeNull();
    expect(d.text).toContain('Do you rent e-bikes?');
    expect(d.text).not.toContain('private link');
    expect((await db.query('select 1 from owner_links')).rows).toHaveLength(0);
  });
  it('no gaps: friendly subject and no link', async () => {
    const d = await build(tenant);
    expect(d.subject).toBe('Your bot answered everything this week');
    expect(d.link).toBeNull();
    expect((await db.query('select 1 from owner_links')).rows).toHaveLength(0);
  });
  it('strips newlines from wordings so they cannot forge lines', async () => {
    await add('hi\n2. forged\r\nAlso asked as: x');
    VECS['hi 2. forged Also asked as: x'] = [0, 0, 1];
    const d = await build({ ...tenant, gapFixer: false });
    for (const s of [d.text, d.markdown]) expect(s.split('\n').filter((l) => l.startsWith('2.'))).toHaveLength(0);
  });
  it('escapes Markdown in visitor wordings; text stays verbatim', async () => {
    const w = '[click](https://evil.example) <https://evil.example> ![x](https://track)';
    await add(w);
    VECS[w] = [0, 0, 1];
    const d = await build(tenant);
    expect(d.text).toContain(w);
    expect(d.markdown).not.toMatch(/(^|[^\\])\[[^\]]*\]\(/);
    expect(d.markdown).not.toMatch(/(^|[^\\])</);
    expect(d.markdown).not.toMatch(/(^|[^\\])!\[/);
    expect(d.markdown).not.toMatch(/(^|[^\\])https?:\/\/evil/);
    expect(d.markdown).toContain(d.link!); // our own link stays real
  });
});
