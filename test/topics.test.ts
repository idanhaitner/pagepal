import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import type { Embedder } from '../src/ai/embedder.js';
import { updateTopics } from '../src/insights/topics.js';
import { purgeExpired } from '../src/notify/purge.js';

const dogish = (x: number) => [x, Math.sqrt(1 - x * x), 0];
const VECS: Record<string, number[]> = {
  'Can I bring my dog?': [1, 0, 0],
  'are dogs allowed': dogish(0.95),
  'Dogs OK?': dogish(0.9),
  'Do you rent e-bikes?': [0, 0, 1],
  'new dog question': dogish(0.97),
};
let calls: string[][] = [];
const embedder: Embedder = {
  async embed(texts) {
    calls.push([...texts]);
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
async function add(q: string, o: { tenant?: string; answered?: boolean; at?: string } = {}) {
  await db.query('insert into messages(tenant_id, question, answer, answered, created_at) values ($1,$2,$3,$4,$5)', [
    o.tenant ?? T, q, 'x', o.answered ?? true, o.at ?? '2026-01-01T00:00:00Z',
  ]);
}
const topics = async (t = T) =>
  (await db.query<{ id: number; label: string; wordings: string[] }>('select id, label, wordings from topics where tenant_id=$1 order by id', [t])).rows;

beforeEach(async () => {
  db = await openDb();
  calls = [];
});

describe('updateTopics', () => {
  it('groups paraphrases, separates unrelated, label is most frequent, <=5 wordings', async () => {
    await add('Can I bring my dog?');
    await add('are dogs allowed');
    await add('are dogs allowed');
    await add('Dogs OK?');
    await add('Do you rent e-bikes?');
    expect(await updateTopics(db, embedder, T, since)).toEqual({ created: 2, assigned: 5 });
    const t = await topics();
    expect(t).toHaveLength(2);
    expect(t[0]!.label).toBe('are dogs allowed');
    expect(t[0]!.wordings.sort()).toEqual(['Can I bring my dog?', 'Dogs OK?', 'are dogs allowed']);
    expect(t[1]!.label).toBe('Do you rent e-bikes?');
    const n = await db.query<{ n: number }>('select count(*)::int n from messages where topic_id is null');
    expect(n.rows[0]!.n).toBe(0);
  });

  it('second run embeds only new rows and joins the existing topic', async () => {
    await add('are dogs allowed');
    await add('Do you rent e-bikes?');
    await updateTopics(db, embedder, T, since);
    calls = [];
    expect(await updateTopics(db, embedder, T, since)).toEqual({ created: 0, assigned: 0 });
    expect(calls).toHaveLength(0);
    await add('new dog question');
    expect(await updateTopics(db, embedder, T, since)).toEqual({ created: 0, assigned: 1 });
    expect(calls).toEqual([['new dog question']]);
    const t = await topics();
    expect(t).toHaveLength(2);
    expect(t[0]!.wordings).toContain('new dog question');
    expect(t[0]!.label).toBe('are dogs allowed'); // one new wording does not steal the label
  });

  it('isolates tenants', async () => {
    await add('are dogs allowed');
    await add('are dogs allowed', { tenant: 't2' });
    await updateTopics(db, embedder, T, since);
    expect(await topics('t2')).toHaveLength(0);
    await updateTopics(db, embedder, 't2', since);
    expect(await topics(T)).toHaveLength(1);
    expect(await topics('t2')).toHaveLength(1);
  });

  it('ignores not_sure messages and rows older than since', async () => {
    await add('are dogs allowed', { answered: false });
    await add('Do you rent e-bikes?', { at: '2019-01-01T00:00:00Z' });
    expect(await updateTopics(db, embedder, T, since)).toEqual({ created: 0, assigned: 0 });
    expect(calls).toHaveLength(0);
    const n = await db.query<{ n: number }>('select count(*)::int n from messages where topic_id is not null');
    expect(n.rows[0]!.n).toBe(0);
  });

  it('purge deletes topics with no message in 90 days and detaches old messages', async () => {
    await add('are dogs allowed', { at: '2026-01-01T00:00:00Z' });
    await add('Do you rent e-bikes?', { at: '2026-05-01T00:00:00Z' });
    await updateTopics(db, embedder, T, since);
    await db.query(`update topics set created_at = '2026-01-01T00:00:00Z'`);
    const r = await purgeExpired(db, new Date('2026-05-10T00:00:00Z'));
    expect(r.topics).toBe(1);
    expect((await topics()).map((x) => x.label)).toEqual(['Do you rent e-bikes?']);
    const m = await db.query<{ topic_id: number | null }>(`select topic_id from messages where question='are dogs allowed'`);
    expect(m.rows[0]!.topic_id).toBeNull();
  });

  it('keeps at most 5 sample wordings', async () => {
    const names = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'];
    names.forEach((n, i) => (VECS[n] = dogish(0.9 + i * 0.001)));
    for (const n of names) await add(n);
    await updateTopics(db, embedder, T, since);
    const t = await topics();
    expect(t).toHaveLength(1);
    expect(t[0]!.wordings).toHaveLength(5);
  });

  it('updates last_seen when a later question joins a topic', async () => {
    await add('are dogs allowed', { at: '2026-01-01T00:00:00Z' });
    await updateTopics(db, embedder, T, since);
    await add('new dog question', { at: '2026-03-01T00:00:00Z' });
    await updateTopics(db, embedder, T, since);
    const r = await db.query<{ last_seen: Date }>('select last_seen from topics');
    expect(new Date(r.rows[0]!.last_seen).toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });
});
