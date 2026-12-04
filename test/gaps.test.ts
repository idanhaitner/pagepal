import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import type { Embedder } from '../src/ai/embedder.js';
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
