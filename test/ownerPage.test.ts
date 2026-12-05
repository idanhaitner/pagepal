import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder, type Embedder } from '../src/ai/embedder.js';
import { UpstreamError } from '../src/ai/errors.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { createApp } from '../src/server/app.js';
import { createOwnerLink } from '../src/gaps/ownerLinks.js';
import { seedTenants } from '../src/tenants/store.js';
import type { Tenant } from '../src/tenants/types.js';

const BASE = 'https://bot.example.test';
const T1 = 'biz-one';
const T2 = 'biz-two';
const NOW = new Date('2030-01-01T00:00:00Z');
let db: Db;
let embedder: Embedder;
let embedCalls: Array<{ texts: string[]; kind: string }>;
let failEmbed = false;
let token: string;
let token2: string;

const mk = (id: string, over: Partial<Tenant> = {}): Tenant => ({
  id, name: `Biz ${id}`, tier: 'local', allowedOrigins: ['https://x.example.test'], allowedLinkDomains: ['x.example.test'],
  sources: { urls: ['https://x.example.test/'] }, rateLimit: { max: 20, windowSec: 600 }, dailySpendCapUsd: 1, handoff: {},
  gapFixer: true, ...over,
});
async function gap(tenant: string, label: string, over: { wordings?: string[]; count?: number; status?: string } = {}): Promise<number> {
  const r = await db.query<{ id: number }>(
    'insert into gaps(tenant_id, label, wordings, count, status) values ($1,$2,$3::jsonb,$4,$5) returning id',
    [tenant, label, JSON.stringify(over.wordings ?? []), over.count ?? 3, over.status ?? 'open'],
  );
  return r.rows[0]!.id;
}
const mkApp = (ip = '203.0.113.7') =>
  createApp({
    db, embedder, llm: createFakeLlm(() => 'x'), notifier: createOutboxNotifier(db), canary: 'CANARY-x',
    visitorSecret: 's', clientIp: () => ip, now: () => NOW, publicBaseUrl: BASE,
  } as Parameters<typeof createApp>[0]);

const get = (app: ReturnType<typeof mkApp>, id: string, t: string | undefined) =>
  app.request(`/o/${id}${t === undefined ? '' : `?t=${t}`}`);
function post(app: ReturnType<typeof mkApp>, path: string, fields: Record<string, string>, headers: Record<string, string> = { Origin: BASE }) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields).toString(),
  });
}
const status = async (id: number) => (await db.query<{ status: string; closed_at: Date | null }>('select status, closed_at from gaps where id=$1', [id])).rows[0]!;

beforeEach(async () => {
  db = await openDb();
  failEmbed = false;
  embedCalls = [];
  const fake = createFakeEmbedder();
  embedder = {
    async embed(texts, kind) {
      embedCalls.push({ texts, kind });
      if (failEmbed) throw new UpstreamError('down', 503, false);
      return fake.embed(texts, kind);
    },
  };
  await seedTenants(db, [mk(T1), mk(T2), mk('biz-off', { gapFixer: false }), mk('biz-gone', { expiresAt: '2020-01-01T00:00:00.000Z' })]);
  token = (await createOwnerLink(db, T1, NOW)).token;
  token2 = (await createOwnerLink(db, T2, NOW)).token;
});

describe('GET /o/:tenantId', () => {
  it('renders the page with headers, expiry, gaps and no script', async () => {
    await gap(T1, 'Do you allow dogs?', { wordings: ['dogs ok?', 'can I bring a dog'], count: 7 });
    const res = await get(mkApp(), T1, token);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
    const html = await res.text();
    expect(html).toContain('Biz biz-one: questions your bot couldn&#39;t answer');
    expect(html).toContain('Do you allow dogs?');
    expect(html).toContain('asked 7 times');
    expect(html).toContain('can I bring a dog');
    expect(html).toContain('maxlength="1000"');
    expect(html).toContain('2030-01-15'); // OWNER_LINK_DAYS after NOW
    expect(html).toContain('From Biz ');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it('does not show other tenants gaps, answered gaps or dismissed gaps', async () => {
    await gap(T2, 'other tenant q');
    await gap(T1, 'done q', { status: 'answered' });
    await gap(T1, 'dismissed q', { status: 'dismissed' });
    const html = await (await get(mkApp(), T1, token)).text();
    expect(html).not.toContain('other tenant q');
    expect(html).not.toContain('done q');
    expect(html).not.toContain('dismissed q');
  });

  it('gives byte-identical 404s for all seven failure cases', async () => {
    const expired = (await createOwnerLink(db, T1, new Date('2000-01-01T00:00:00Z'))).token;
    const offToken = (await createOwnerLink(db, 'biz-off', NOW)).token;
    const goneToken = (await createOwnerLink(db, 'biz-gone', NOW)).token;
    const app = mkApp();
    const cases = [
      await get(app, T1, 'a'.repeat(64)), // wrong token
      await get(app, T1, expired),
      await get(app, T1, token2), // other tenant's token
      await get(app, 'nobody', token), // unknown tenant
      await get(app, 'Bad_ID', token), // malformed id
      await get(app, 'biz-off', offToken), // flag off with a valid token
      await get(app, T1, undefined), // no token
      await get(app, 'biz-gone', goneToken), // expired tenant
    ];
    const first = cases[0]!;
    const body = await first.clone().text();
    for (const r of cases) {
      expect(r.status).toBe(404);
      expect(await r.clone().text()).toBe(body);
      expect([...r.headers].sort()).toEqual([...first.headers].sort());
    }
    expect(body).not.toContain(T1);
  });

  it('escapes script, attribute-breaking and javascript: text in labels, wordings and answers', async () => {
    const evil = '<script>alert(1)</script>';
    const attr = '"><img src=x onerror=alert(1)>';
    const js = 'javascript:alert(1)';
    const g = await gap(T1, evil, { wordings: [attr, js] });
    await db.query("insert into owner_answers(tenant_id, gap_id, question, answer) values ($1,$2,$3,$4)", [T1, g, attr, evil + attr]);
    const html = await (await get(mkApp(), T1, token)).text();
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('javascript:alert(1)'); // plain text only
    expect(html).not.toMatch(/href\s*=/i);
  });
});

describe('POST guards', () => {
  it('rejects a missing or foreign Origin with a fixed 403', async () => {
    const g = await gap(T1, 'q?');
    const app = mkApp();
    const f = { t: token, gap_id: String(g), answer: 'yes' };
    const a = await post(app, `/o/${T1}/answer`, f, { Origin: 'https://evil.example' });
    const b = await post(app, `/o/${T1}/answer`, f, {});
    const c = await post(app, `/o/${T1}/answer`, f, { Origin: 'null' });
    const d = await post(app, `/o/${T1}/answer`, f, { 'Sec-Fetch-Site': 'cross-site' });
    for (const r of [a, b, c, d]) expect(r.status).toBe(403);
    expect(await a.text()).toBe(await b.text());
    expect((await status(g)).status).toBe('open');
    expect(embedCalls).toHaveLength(0);
  });

  it('accepts Sec-Fetch-Site same-origin when Origin is absent', async () => {
    const g = await gap(T1, 'q?');
    const r = await post(mkApp(), `/o/${T1}/answer`, { t: token, gap_id: String(g), answer: 'yes' }, { 'Sec-Fetch-Site': 'same-origin' });
    expect(r.status).toBe(303);
  });

  it('accepts Origin null (no-referrer page) only with Sec-Fetch-Site same-origin', async () => {
    const g = await gap(T1, 'q?');
    const f = { t: token, gap_id: String(g), answer: 'yes' };
    expect((await post(mkApp(), `/o/${T1}/answer`, f, { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await status(g)).status).toBe('open');
    expect((await post(mkApp(), `/o/${T1}/answer`, f, { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' })).status).toBe(303);
  });

  it('rejects a non-form content type with 415 and an oversized body with 413', async () => {
    const app = mkApp();
    const r = await app.request(`/o/${T1}/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: '{}' });
    expect(r.status).toBe(415);
    const big = await post(app, `/o/${T1}/answer`, { t: token, gap_id: '1', answer: 'x'.repeat(9000) });
    expect(big.status).toBe(413);
  });

  it('returns the same 404 for bad token, flag off, unknown tenant on POST', async () => {
    const g = await gap(T1, 'q?');
    const app = mkApp();
    const f = { gap_id: String(g), answer: 'yes' };
    const rs = [
      await post(app, `/o/${T1}/answer`, { ...f, t: 'a'.repeat(64) }),
      await post(app, `/o/${T1}/answer`, { ...f, t: token2 }),
      await post(app, `/o/biz-off/answer`, { ...f, t: token }),
      await post(app, `/o/nobody/answer`, { ...f, t: token }),
      await post(app, `/o/Bad_ID/answer`, { ...f, t: token }),
    ];
    const get404 = await get(app, 'nobody', token);
    for (const r of rs) {
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(await get404.clone().text());
      expect([...r.headers].sort()).toEqual([...get404.headers].sort());
    }
    expect((await status(g)).status).toBe('open');
  });

  it('rate limits to 429 after 60 requests per visitor', async () => {
    const app = mkApp('198.51.100.9');
    for (let i = 0; i < 60; i++) expect((await get(app, 'nobody', token)).status).toBe(404);
    const r = await get(app, T1, token);
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBeTruthy();
    expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect((await post(app, `/o/${T1}/dismiss`, { t: token, gap_id: '1' })).status).toBe(429);
    expect((await get(mkApp('198.51.100.10'), T1, token)).status).toBe(200);
  });
});

describe('answer / dismiss / edit / delete', () => {
  it('saves an answer: embeds question+answer as a document, marks the gap answered, 303 back', async () => {
    const g = await gap(T1, 'Do you allow dogs?');
    const res = await post(mkApp(), `/o/${T1}/answer`, { t: token, gap_id: String(g), answer: '  Yes,   on a leash.  ' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/o/${T1}?t=${token}#saved`);
    expect(embedCalls).toEqual([{ texts: ['Do you allow dogs?\nYes, on a leash.'], kind: 'document' }]);
    const rows = (await db.query<{ tenant_id: string; gap_id: number; question: string; answer: string; has: boolean }>(
      'select tenant_id, gap_id, question, answer, embedding is not null as has from owner_answers',
    )).rows;
    expect(rows).toEqual([{ tenant_id: T1, gap_id: g, question: 'Do you allow dogs?', answer: 'Yes, on a leash.', has: true }]);
    const s = await status(g);
    expect(s.status).toBe('answered');
    expect(s.closed_at).not.toBeNull();
    const html = await (await get(mkApp(), T1, token)).text();
    expect(html).toContain('Yes, on a leash.');
    expect(html).toContain('Your answers');
  });

  it('re-renders 400 for empty, control-only, too long or non-string answers; nothing written', async () => {
    const g = await gap(T1, 'q?');
    const app = mkApp();
    for (const answer of ['', '   ', '‮\u0007', 'x'.repeat(1001)]) {
      const r = await post(app, `/o/${T1}/answer`, { t: token, gap_id: String(g), answer });
      expect(r.status).toBe(400);
      expect(await r.text()).toContain('Please write an answer');
    }
    const missing = await post(app, `/o/${T1}/answer`, { t: token, gap_id: String(g) });
    expect(missing.status).toBe(400);
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(0);
    expect((await status(g)).status).toBe('open');
    expect(embedCalls).toHaveLength(0);
  });

  it('503 with the fixed message and nothing written when embedding fails', async () => {
    const g = await gap(T1, 'q?');
    failEmbed = true;
    const r = await post(mkApp(), `/o/${T1}/answer`, { t: token, gap_id: String(g), answer: 'fine' });
    expect(r.status).toBe(503);
    expect(await r.text()).toContain('Could not save right now, please try again later.');
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(0);
    expect((await status(g)).status).toBe('open');
  });

  it('rejects another tenants gap id and non-numeric ids with the same 404', async () => {
    const other = await gap(T2, 'theirs');
    const app = mkApp();
    const refRes = await get(app, 'nobody', token);
    const ref = await refRes.clone().text();
    for (const gap_id of [String(other), 'abc', '', '1e3', '-1']) {
      const r = await post(app, `/o/${T1}/answer`, { t: token, gap_id, answer: 'hi' });
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(ref);
      expect([...r.headers].sort()).toEqual([...refRes.headers].sort());
    }
    const d = await post(app, `/o/${T1}/dismiss`, { t: token, gap_id: String(other) });
    expect(d.status).toBe(404);
    expect((await status(other)).status).toBe('open');
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(0);
  });

  it('dismisses a gap', async () => {
    const g = await gap(T1, 'q?');
    const r = await post(mkApp(), `/o/${T1}/dismiss`, { t: token, gap_id: String(g) });
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe(`/o/${T1}?t=${token}#saved`);
    expect((await status(g)).status).toBe('dismissed');
    expect(embedCalls).toHaveLength(0);
  });

  it('edits an answer and re-embeds; cross-tenant answer ids are 404', async () => {
    const g = await gap(T1, 'Dogs?');
    const app = mkApp();
    await post(app, `/o/${T1}/answer`, { t: token, gap_id: String(g), answer: 'old' });
    const id = (await db.query<{ id: number }>('select id from owner_answers')).rows[0]!.id;
    embedCalls.length = 0;
    const r = await post(app, `/o/${T1}/edit`, { t: token, answer_id: String(id), answer: 'new <b>x</b>' });
    expect(r.status).toBe(303);
    expect(embedCalls).toEqual([{ texts: ['Dogs?\nnew <b>x</b>'], kind: 'document' }]);
    expect((await db.query<{ answer: string }>('select answer from owner_answers where id=$1', [id])).rows[0]!.answer).toBe('new <b>x</b>');
    const bad = await post(app, `/o/${T2}/edit`, { t: token2, answer_id: String(id), answer: 'hijack' });
    expect(bad.status).toBe(404);
    expect((await db.query<{ answer: string }>('select answer from owner_answers where id=$1', [id])).rows[0]!.answer).toBe('new <b>x</b>');
    failEmbed = true;
    expect((await post(app, `/o/${T1}/edit`, { t: token, answer_id: String(id), answer: 'again' })).status).toBe(503);
    expect((await db.query<{ answer: string }>('select answer from owner_answers where id=$1', [id])).rows[0]!.answer).toBe('new <b>x</b>');
  });

  it('delete removes the answer and reopens the gap; cross-tenant is 404; purged gap just deletes', async () => {
    const g = await gap(T1, 'Dogs?');
    const app = mkApp();
    await post(app, `/o/${T1}/answer`, { t: token, gap_id: String(g), answer: 'yes' });
    const id = (await db.query<{ id: number }>('select id from owner_answers')).rows[0]!.id;
    expect((await post(app, `/o/${T2}/delete`, { t: token2, answer_id: String(id) })).status).toBe(404);
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(1);
    const r = await post(app, `/o/${T1}/delete`, { t: token, answer_id: String(id) });
    expect(r.status).toBe(303);
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(0);
    const s = await status(g);
    expect(s.status).toBe('open');
    expect(s.closed_at).toBeNull();

    await db.query("insert into owner_answers(tenant_id, gap_id, question, answer) values ($1, 99999, 'q', 'a')", [T1]);
    const id2 = (await db.query<{ id: number }>('select id from owner_answers')).rows[0]!.id;
    expect((await post(app, `/o/${T1}/delete`, { t: token, answer_id: String(id2) })).status).toBe(303);
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(0);
  });
});
