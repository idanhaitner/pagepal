import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder, type Embedder } from '../src/ai/embedder.js';
import { ingestDocs } from '../src/ingest/ingest.js';
import { retrieve } from '../src/rag/retrieve.js';
import type { Doc } from '../src/ingest/crawl.js';

function spy(inner: Embedder) {
  const state = { calls: 0, texts: 0 };
  const e: Embedder = {
    async embed(texts, kind) {
      state.calls++;
      state.texts += texts.length;
      return inner.embed(texts, kind);
    },
  };
  return { e, state };
}

const docs = (): Doc[] => [
  { url: 'https://a.test/hours', title: 'Hours', text: 'We are open Monday to Friday from nine to five.' },
  { url: 'https://a.test/bikes', title: 'Bikes', text: 'Mountain bike rental costs forty dollars per day.' },
  { url: 'https://a.test/parking', title: 'Parking', text: 'Free parking is available behind the shop.' },
];

let db: Db;
beforeEach(async () => {
  db = await openDb();
});

const count = async (t: string) =>
  Number((await db.query<{ n: string }>('select count(*) as n from chunks where tenant_id = $1', [t])).rows[0]!.n);

describe('ingestDocs', () => {
  it('is idempotent and does not re-embed unchanged chunks', async () => {
    const { e, state } = spy(createFakeEmbedder());
    const first = await ingestDocs(db, e, 't1', docs());
    expect(first).toEqual({ added: 3, removed: 0, unchanged: 0 });
    const before = state.calls;
    const second = await ingestDocs(db, e, 't1', docs());
    expect(second).toEqual({ added: 0, removed: 0, unchanged: 3 });
    expect(state.calls).toBe(before);
  });

  it('removes chunks of changed and dropped docs', async () => {
    const e = createFakeEmbedder();
    await ingestDocs(db, e, 't1', docs());
    const next = docs().slice(0, 2);
    next[0] = { ...next[0]!, text: 'We are now open every day from eight to six.' };
    const r = await ingestDocs(db, e, 't1', next);
    expect(r).toEqual({ added: 1, removed: 2, unchanged: 1 });
    expect(await count('t1')).toBe(2);
  });

  it('inserts duplicate text on one url once', async () => {
    const e = createFakeEmbedder();
    const d: Doc = { url: 'https://a.test/x', title: 'X', text: 'Same text.' };
    const r = await ingestDocs(db, e, 't1', [d, d]);
    expect(r.added).toBe(1);
    expect(await count('t1')).toBe(1);
  });

  it('does not touch other tenants', async () => {
    const e = createFakeEmbedder();
    await ingestDocs(db, e, 'a', docs());
    await ingestDocs(db, e, 'b', docs());
    await ingestDocs(db, e, 'a', []);
    expect(await count('a')).toBe(0);
    expect(await count('b')).toBe(3);
  });
});

describe('retrieve', () => {
  it('never returns another tenant\'s chunks', async () => {
    const e = createFakeEmbedder();
    await ingestDocs(db, e, 'a', docs());
    await ingestDocs(db, e, 'b', [{ url: 'https://b.test/bikes', title: 'B', text: 'Mountain bike rental costs ten dollars.' }]);
    const res = await retrieve(db, e, 'a', 'mountain bike rental cost', 10);
    expect(res.length).toBe(3);
    expect(res.every((r) => r.url.startsWith('https://a.test/'))).toBe(true);
  });

  it('ranks the matching doc first, sorted by score desc', async () => {
    const e = createFakeEmbedder();
    await ingestDocs(db, e, 'a', docs());
    const res = await retrieve(db, e, 'a', 'how much is bike rental per day?');
    expect(res[0]!.url).toBe('https://a.test/bikes');
    expect(res[0]!.title).toBe('Bikes');
    for (let i = 1; i < res.length; i++) expect(res[i - 1]!.score).toBeGreaterThanOrEqual(res[i]!.score);
    expect(typeof res[0]!.score).toBe('number');
  });
});

describe('owner answers vs re-sync', () => {
  it('ingestDocs with a changed doc set leaves owner_answers untouched', async () => {
    const e = createFakeEmbedder();
    await ingestDocs(db, e, 'a', docs());
    const [v] = await e.embed(['q\na'], 'document');
    await db.query('insert into owner_answers(tenant_id, question, answer, embedding) values ($1,$2,$3,$4::vector)', ['a', 'q', 'a', `[${v!.join(',')}]`]);
    await ingestDocs(db, e, 'a', [{ url: 'https://a.test/new', title: 'N', text: 'Brand new text.' }]);
    await ingestDocs(db, e, 'a', []);
    const r = await db.query<{ n: string }>('select count(*) as n from owner_answers where tenant_id = $1', ['a']);
    expect(Number(r.rows[0]!.n)).toBe(1);
  });
});

describe('ingestDocs keepStale', () => {
  it('keepStale keeps chunks absent from the new set and reports removed 0; the default still deletes them', async () => {
    const e = createFakeEmbedder();
    await ingestDocs(db, e, 't1', docs());
    const kept = await ingestDocs(db, e, 't1', docs().slice(0, 2), { keepStale: true });
    expect(kept.removed).toBe(0);
    const urls = async () => (await db.query<{ url: string }>('select url from chunks where tenant_id = $1', ['t1'])).rows.map((r) => r.url);
    expect(await urls()).toContain('https://a.test/parking');
    const pruned = await ingestDocs(db, e, 't1', docs().slice(0, 2));
    expect(pruned.removed).toBeGreaterThan(0);
    expect(await urls()).not.toContain('https://a.test/parking');
  });
});
