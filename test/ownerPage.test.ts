import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder, type Embedder } from '../src/ai/embedder.js';
import { UpstreamError } from '../src/ai/errors.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { createApp } from '../src/server/app.js';
import { createOwnerLink } from '../src/gaps/ownerLinks.js';
import { createOwnerSession } from '../src/gaps/ownerSessions.js';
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
let sid: string; // session of T1
let sid2: string; // session of T2

const mk = (id: string, over: Partial<Tenant> = {}): Tenant => ({
  id, name: `Biz ${id}`, tier: 'local', allowedOrigins: ['https://x.example.test'], allowedLinkDomains: ['x.example.test'],
  sources: { urls: ['https://x.example.test/'] }, rateLimit: { max: 20, windowSec: 600 }, dailySpendCapUsd: 1, handoff: {},
  gapFixer: true, ...over,
});
async function gap(tenant: string, label: string, over: { wordings?: string[]; count?: number; status?: string } = {}): Promise<number> {
  const r = await db.query<{ id: number }>(
    'insert into gaps(tenant_id, label, wordings, count, status, last_seen) values ($1,$2,$3::jsonb,$4,$5,$6) returning id',
    [tenant, label, JSON.stringify(over.wordings ?? []), over.count ?? 3, over.status ?? 'open', NOW],
  );
  return r.rows[0]!.id;
}
const mkApp = (ip = '203.0.113.7') =>
  createApp({
    db, embedder, llm: createFakeLlm(() => 'x'), notifier: createOutboxNotifier(db), canary: 'CANARY-x',
    visitorSecret: 's', clientIp: () => ip, now: () => NOW, publicBaseUrl: BASE,
  } as Parameters<typeof createApp>[0]);

type App = ReturnType<typeof mkApp>;
/** GET with an optional session cookie value. */
const get = (app: App, id: string, sid: string | undefined) =>
  app.request(`/o/${id}`, sid === undefined ? {} : { headers: { Cookie: `ssb_owner=${sid}` } });
const getTok = (app: App, id: string, t: string | undefined) => app.request(`/o/${id}${t === undefined ? '' : `?t=${t}`}`);
/** Sign in with an owner link token and return the session id from the Set-Cookie header. */
async function signIn(app: App, id: string, t: string): Promise<string> {
  const r = await post(app, `/o/${id}/signin`, { t });
  const m = /ssb_owner=([0-9a-f]{64})/.exec(r.headers.get('set-cookie') ?? '');
  if (r.status !== 303 || !m) throw new Error(`sign-in failed: ${r.status}`);
  return m[1]!;
}
function post(app: App, path: string, fields: Record<string, string>, headers: Record<string, string> = { Origin: BASE }) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields).toString(),
  });
}
const ph = (cookie: string | undefined, extra: Record<string, string> = { Origin: BASE }) =>
  cookie === undefined ? extra : { ...extra, Cookie: `ssb_owner=${cookie}` };
/** The db stamps rows with the real clock; the tests' clock is NOW, so move answers into the dashboard window. */
const touchAnswers = () => db.query('update owner_answers set updated_at = $1', [NOW]);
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
  const app = mkApp('192.0.2.1');
  sid = await signIn(app, T1, token);
  sid2 = await signIn(app, T2, token2);
});

describe('GET /o/:tenantId', () => {
  it('renders the page with headers, expiry, gaps and no script', async () => {
    await gap(T1, 'Do you allow dogs?', { wordings: ['dogs ok?', 'can I bring a dog'], count: 7 });
    const res = await get(mkApp(), T1, sid);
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
    expect(html).toContain('Chatbot usage');
    expect(html).toContain('What customers ask about');
    expect(html).toContain('Missing information');
    expect(html).toContain('Do you allow dogs?');
    expect(html).toContain('maxlength="1000"');
    expect(html).toContain('31 Jan 2030'); // OWNER_SESSION_DAYS after NOW
    expect(html).toContain('From Biz ');
    expect(html).not.toContain('Sample data');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it('does not show other tenants gaps, answered gaps or dismissed gaps', async () => {
    await gap(T2, 'other tenant q');
    await gap(T1, 'done q', { status: 'answered' });
    await gap(T1, 'dismissed q', { status: 'dismissed' });
    const html = await (await get(mkApp(), T1, sid)).text();
    expect(html).not.toContain('other tenant q');
    expect(html).not.toContain('done q');
    expect(html).not.toContain('dismissed q');
  });

  it('gives byte-identical 404s for every failure case', async () => {
    const expiredSid = (await createOwnerSession(db, T1, new Date('2000-01-01T00:00:00Z'))).sessionId;
    const offSid = (await createOwnerSession(db, 'biz-off', NOW)).sessionId;
    const goneSid = (await createOwnerSession(db, 'biz-gone', NOW)).sessionId;
    const offToken = (await createOwnerLink(db, 'biz-off', NOW)).token;
    const expiredTok = (await createOwnerLink(db, T1, new Date('2000-01-01T00:00:00Z'))).token;
    const app = mkApp();
    const cases = [
      await get(app, T1, 'a'.repeat(64)), // unknown session
      await get(app, T1, 'not-a-session'), // malformed cookie
      await get(app, T1, expiredSid),
      await get(app, T1, sid2), // other tenant's session
      await get(app, 'nobody', sid), // unknown tenant
      await get(app, 'Bad_ID', sid), // malformed id
      await get(app, 'biz-off', offSid), // flag off with a valid session
      await get(app, T1, undefined), // no cookie, no token
      await get(app, 'biz-gone', goneSid), // expired tenant
      await getTok(app, T1, 'a'.repeat(64)), // wrong token
      await getTok(app, T1, expiredTok),
      await getTok(app, T1, token2), // other tenant's token
      await getTok(app, 'biz-off', offToken), // flag off with a valid token
      await getTok(app, T1, 'zz'), // malformed token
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
    const html = await (await get(mkApp(), T1, sid)).text();
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('javascript:alert(1)'); // plain text only
    expect(html).not.toMatch(/href\s*=\s*["']?javascript/i);
  });

  it('visitor text is escaped and masked everywhere', async () => {
    const evil = '<script>alert(1)</script> mail me at jo@example.com or +44 20 7946 0123';
    await gap(T1, evil, { wordings: [evil, 'second wording'] });
    const tp = (await db.query<{ id: number }>('insert into topics(tenant_id, label, wordings) values ($1,$2,$3::jsonb) returning id', [T1, evil, JSON.stringify([evil, 'other wording'])])).rows[0]!.id;
    await db.query(
      "insert into messages(tenant_id, question, answer, conversation_id, answered, topic_id, created_at) values ($1,'q','a','c1',true,$2,$3)",
      [T1, tp, new Date(NOW.getTime() - 86_400_000)],
    );
    const html = await (await get(mkApp(), T1, sid)).text();
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('jo@example.com');
    expect(html).not.toContain('7946');
    expect(html).not.toContain('+44 20');
  });

  it('shows real seeded usage and topics, and keeps ?range= to 7/30/90 (anything else is 30)', async () => {
    const tp = (await db.query<{ id: number }>("insert into topics(tenant_id, label, wordings) values ($1,'Opening hours','[]') returning id", [T1])).rows[0]!.id;
    const ins = (days: number) => db.query(
      "insert into messages(tenant_id, question, answer, conversation_id, answered, topic_id, created_at) values ($1,'q','a','c1',true,$2,$3)",
      [T1, tp, new Date(NOW.getTime() - days * 86_400_000)],
    );
    await ins(1); await ins(2); await ins(20);
    const app = mkApp();
    const at = async (q: string) => (await app.request(`/o/${T1}${q}`, { headers: { Cookie: `ssb_owner=${sid}` } })).text();
    const d7 = await at('?range=7');
    expect(d7).toContain('Opening hours');
    expect(d7).toContain('last 7 days');
    expect(await at('?range=90')).toContain('last 90 days');
    for (const q of ['', '?range=1', '?range=abc', '?range=30%00']) {
      expect(await at(q)).toContain('last 30 days');
    }
  });
});

describe('POST guards', () => {
  it('rejects a missing or foreign Origin with a fixed 403', async () => {
    const g = await gap(T1, 'q?');
    const app = mkApp();
    const f = { gap_id: String(g), answer: 'yes' };
    const a = await post(app, `/o/${T1}/answer`, f, ph(sid, { Origin: 'https://evil.example' }));
    const b = await post(app, `/o/${T1}/answer`, f, ph(sid, {}));
    const c = await post(app, `/o/${T1}/answer`, f, ph(sid, { Origin: 'null' }));
    const d = await post(app, `/o/${T1}/answer`, f, ph(sid, { 'Sec-Fetch-Site': 'cross-site' }));
    for (const r of [a, b, c, d]) expect(r.status).toBe(403);
    expect(await a.text()).toBe(await b.text());
    expect((await status(g)).status).toBe('open');
    expect(embedCalls).toHaveLength(0);
  });

  it('accepts Sec-Fetch-Site same-origin when Origin is absent', async () => {
    const g = await gap(T1, 'q?');
    const r = await post(mkApp(), `/o/${T1}/answer`, { gap_id: String(g), answer: 'yes' }, ph(sid, { 'Sec-Fetch-Site': 'same-origin' }));
    expect(r.status).toBe(303);
  });

  it('accepts Origin null (no-referrer page) only with Sec-Fetch-Site same-origin', async () => {
    const g = await gap(T1, 'q?');
    const f = { gap_id: String(g), answer: 'yes' };
    expect((await post(mkApp(), `/o/${T1}/answer`, f, ph(sid, { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' }))).status).toBe(403);
    expect((await status(g)).status).toBe('open');
    expect((await post(mkApp(), `/o/${T1}/answer`, f, ph(sid, { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' }))).status).toBe(303);
  });

  it('rejects a non-form content type with 415 and an oversized body with 413', async () => {
    const app = mkApp();
    const r = await app.request(`/o/${T1}/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: `ssb_owner=${sid}` }, body: '{}' });
    expect(r.status).toBe(415);
    const big = await post(app, `/o/${T1}/answer`, { gap_id: '1', answer: 'x'.repeat(9000) }, ph(sid));
    expect(big.status).toBe(413);
  });

  it('returns the same 404 for bad session, flag off, unknown tenant on POST', async () => {
    const g = await gap(T1, 'q?');
    const app = mkApp();
    const f = { gap_id: String(g), answer: 'yes' };
    const offSid = (await createOwnerSession(db, 'biz-off', NOW)).sessionId;
    const rs = [
      await post(app, `/o/${T1}/answer`, f, ph('a'.repeat(64))),
      await post(app, `/o/${T1}/answer`, f, ph(sid2)), // other tenant's session
      await post(app, `/o/${T1}/answer`, f, ph(undefined)), // no cookie
      await post(app, `/o/biz-off/answer`, f, ph(offSid)),
      await post(app, `/o/nobody/answer`, f, ph(sid)),
      await post(app, `/o/Bad_ID/answer`, f, ph(sid)),
      await post(app, `/o/${T1}/signin`, { t: 'a'.repeat(64) }),
      await post(app, `/o/${T1}/signin`, { t: token2 }),
      await post(app, `/o/biz-off/signin`, { t: token }),
      await post(app, `/o/${T1}/signout-all`, {}, ph('a'.repeat(64))),
    ];
    const get404 = await get(app, 'nobody', sid);
    for (const r of rs) {
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(await get404.clone().text());
      expect([...r.headers].sort()).toEqual([...get404.headers].sort());
    }
    expect((await status(g)).status).toBe('open');
  });

  it('rate limits to 429 after 60 requests per visitor', async () => {
    const app = mkApp('198.51.100.9');
    for (let i = 0; i < 60; i++) expect((await get(app, 'nobody', sid)).status).toBe(404);
    const r = await get(app, T1, sid);
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBeTruthy();
    expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect((await post(app, `/o/${T1}/dismiss`, { gap_id: '1' }, ph(sid))).status).toBe(429);
    expect((await get(mkApp('198.51.100.10'), T1, sid)).status).toBe(200);
  });
});

describe('answer / dismiss / edit / delete', () => {
  it('saves an answer: embeds question+answer as a document, marks the gap answered, 303 back', async () => {
    const g = await gap(T1, 'Do you allow dogs?');
    const res = await post(mkApp(), `/o/${T1}/answer`, { gap_id: String(g), answer: '  Yes,   on a leash.  ' }, ph(sid));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/o/${T1}?range=30#saved`);
    expect(embedCalls).toEqual([{ texts: ['Do you allow dogs?\nYes, on a leash.'], kind: 'document' }]);
    const rows = (await db.query<{ tenant_id: string; gap_id: number; question: string; answer: string; has: boolean }>(
      'select tenant_id, gap_id, question, answer, embedding is not null as has from owner_answers',
    )).rows;
    expect(rows).toEqual([{ tenant_id: T1, gap_id: g, question: 'Do you allow dogs?', answer: 'Yes, on a leash.', has: true }]);
    const s = await status(g);
    expect(s.status).toBe('answered');
    expect(s.closed_at).not.toBeNull();
    await touchAnswers();
    const html = await (await get(mkApp(), T1, sid)).text();
    const [open, answered] = html.split('<h3>Answered</h3>');
    expect(open).not.toContain('Do you allow dogs?'); // moved out of Missing
    expect(answered).toContain('Do you allow dogs?');
    expect(answered).toContain('Yes, on a leash.');
  });

  it('actions redirect back with the range from the form, and a bad range falls back to 30', async () => {
    const app = mkApp();
    const g1 = await gap(T1, 'a?'); const g2 = await gap(T1, 'b?'); const g3 = await gap(T1, 'c?');
    const r1 = await post(app, `/o/${T1}/dismiss`, { gap_id: String(g1), range: '7' }, ph(sid));
    expect(r1.headers.get('location')).toBe(`/o/${T1}?range=7#saved`);
    const r2 = await post(app, `/o/${T1}/answer`, { gap_id: String(g2), answer: 'yes', range: '90' }, ph(sid));
    expect(r2.headers.get('location')).toBe(`/o/${T1}?range=90#saved`);
    const r3 = await post(app, `/o/${T1}/dismiss`, { gap_id: String(g3), range: '"><x>' }, ph(sid));
    expect(r3.headers.get('location')).toBe(`/o/${T1}?range=30#saved`);
  });

  it('error re-renders keep the range', async () => {
    const g = await gap(T1, 'q?');
    const r = await post(mkApp(), `/o/${T1}/answer`, { gap_id: String(g), answer: '', range: '7' }, ph(sid));
    expect(r.status).toBe(400);
    const html = await r.text();
    expect(html).toContain('Please write an answer');
    expect(html).toContain('last 7 days');
  });

  it('re-renders 400 for empty, control-only, too long or non-string answers; nothing written', async () => {
    const g = await gap(T1, 'q?');
    const app = mkApp();
    for (const answer of ['', '   ', '‮\u0007', 'x'.repeat(1001)]) {
      const r = await post(app, `/o/${T1}/answer`, { gap_id: String(g), answer }, ph(sid));
      expect(r.status).toBe(400);
      expect(await r.text()).toContain('Please write an answer');
    }
    const missing = await post(app, `/o/${T1}/answer`, { gap_id: String(g) }, ph(sid));
    expect(missing.status).toBe(400);
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(0);
    expect((await status(g)).status).toBe('open');
    expect(embedCalls).toHaveLength(0);
  });

  it('503 with the fixed message and nothing written when embedding fails', async () => {
    const g = await gap(T1, 'q?');
    failEmbed = true;
    const r = await post(mkApp(), `/o/${T1}/answer`, { gap_id: String(g), answer: 'fine' }, ph(sid));
    expect(r.status).toBe(503);
    expect(await r.text()).toContain('Could not save right now, please try again later.');
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(0);
    expect((await status(g)).status).toBe('open');
  });

  it('rejects another tenants gap id and non-numeric ids with the same 404', async () => {
    const other = await gap(T2, 'theirs');
    const app = mkApp();
    const refRes = await get(app, 'nobody', sid);
    const ref = await refRes.clone().text();
    for (const gap_id of [String(other), 'abc', '', '1e3', '-1']) {
      const r = await post(app, `/o/${T1}/answer`, { gap_id, answer: 'hi' }, ph(sid));
      expect(r.status).toBe(404);
      expect(await r.text()).toBe(ref);
      expect([...r.headers].sort()).toEqual([...refRes.headers].sort());
    }
    const d = await post(app, `/o/${T1}/dismiss`, { gap_id: String(other) }, ph(sid));
    expect(d.status).toBe(404);
    expect((await status(other)).status).toBe('open');
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(0);
  });

  it('dismisses a gap', async () => {
    const g = await gap(T1, 'q?');
    const r = await post(mkApp(), `/o/${T1}/dismiss`, { gap_id: String(g) }, ph(sid));
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe(`/o/${T1}?range=30#saved`);
    expect((await status(g)).status).toBe('dismissed');
    expect(embedCalls).toHaveLength(0);
  });

  it('edits an answer and re-embeds; cross-tenant answer ids are 404', async () => {
    const g = await gap(T1, 'Dogs?');
    const app = mkApp();
    await post(app, `/o/${T1}/answer`, { gap_id: String(g), answer: 'old' }, ph(sid));
    const id = (await db.query<{ id: number }>('select id from owner_answers')).rows[0]!.id;
    embedCalls.length = 0;
    const r = await post(app, `/o/${T1}/edit`, { answer_id: String(id), answer: 'new <b>x</b>' }, ph(sid));
    expect(r.status).toBe(303);
    expect(embedCalls).toEqual([{ texts: ['Dogs?\nnew <b>x</b>'], kind: 'document' }]);
    expect((await db.query<{ answer: string }>('select answer from owner_answers where id=$1', [id])).rows[0]!.answer).toBe('new <b>x</b>');
    const bad = await post(app, `/o/${T2}/edit`, { answer_id: String(id), answer: 'hijack' }, ph(sid2));
    expect(bad.status).toBe(404);
    expect((await db.query<{ answer: string }>('select answer from owner_answers where id=$1', [id])).rows[0]!.answer).toBe('new <b>x</b>');
    failEmbed = true;
    expect((await post(app, `/o/${T1}/edit`, { answer_id: String(id), answer: 'again' }, ph(sid))).status).toBe(503);
    expect((await db.query<{ answer: string }>('select answer from owner_answers where id=$1', [id])).rows[0]!.answer).toBe('new <b>x</b>');
  });

  it('delete removes the answer and reopens the gap; cross-tenant is 404; purged gap just deletes', async () => {
    const g = await gap(T1, 'Dogs?');
    const app = mkApp();
    await post(app, `/o/${T1}/answer`, { gap_id: String(g), answer: 'yes' }, ph(sid));
    const id = (await db.query<{ id: number }>('select id from owner_answers')).rows[0]!.id;
    expect((await post(app, `/o/${T2}/delete`, { answer_id: String(id) }, ph(sid2))).status).toBe(404);
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(1);
    const r = await post(app, `/o/${T1}/delete`, { answer_id: String(id) }, ph(sid));
    expect(r.status).toBe(303);
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(0);
    const s = await status(g);
    expect(s.status).toBe('open');
    expect(s.closed_at).toBeNull();

    await db.query("insert into owner_answers(tenant_id, gap_id, question, answer) values ($1, 99999, 'q', 'a')", [T1]);
    const id2 = (await db.query<{ id: number }>('select id from owner_answers')).rows[0]!.id;
    expect((await post(app, `/o/${T1}/delete`, { answer_id: String(id2) }, ph(sid))).status).toBe(303);
    expect((await db.query('select 1 from owner_answers')).rows).toHaveLength(0);
  });
});

describe('sign-in from the owner link', () => {
  const count = async () => (await db.query<{ n: number }>('select count(*)::int as n from owner_sessions')).rows[0]!.n;

  it('GET with a token renders one POST button, no data, and creates no session', async () => {
    await gap(T1, 'secret gap label');
    const before = await count();
    const res = await getTok(mkApp(), T1, token);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const html = await res.text();
    expect(html).toContain(`action="/o/${T1}/signin"`);
    expect(html).toContain(`name="t" value="${token}"`);
    expect(html.match(/<form/g)).toHaveLength(1);
    expect(html).not.toContain('secret gap label');
    expect(html).not.toMatch(/<script/i);
    expect(await count()).toBe(before);
  });

  it('POST signin sets the cookie with every attribute and redirects to the clean URL', async () => {
    const r = await post(mkApp(), `/o/${T1}/signin`, { t: token });
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe(`/o/${T1}`);
    const c = r.headers.get('set-cookie')!;
    expect(c).toMatch(/^ssb_owner=[0-9a-f]{64};/);
    expect(c).toContain('HttpOnly');
    expect(c).toContain('SameSite=Strict');
    expect(c).toContain(`Path=/o/${T1}`);
    expect(c).toContain('Max-Age=2592000');
    expect(c).toContain('Secure');
    const id = /ssb_owner=([0-9a-f]{64})/.exec(c)![1]!;
    const rows = (await db.query<{ session_hash: string }>('select session_hash from owner_sessions')).rows.map((x) => x.session_hash);
    expect(rows).not.toContain(id); // only the hash is stored
  });

  it('omits Secure only on a localhost base URL', async () => {
    const app = createApp({
      db, embedder, llm: createFakeLlm(() => 'x'), notifier: createOutboxNotifier(db), canary: 'CANARY-x',
      visitorSecret: 's', clientIp: () => '203.0.113.50', now: () => NOW, publicBaseUrl: 'http://localhost:8787',
    } as Parameters<typeof createApp>[0]);
    const r = await app.request(`/o/${T1}/signin`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://localhost:8787' },
      body: new URLSearchParams({ t: token }).toString(),
    });
    expect(r.status).toBe(303);
    expect(r.headers.get('set-cookie')).not.toContain('Secure');
  });

  it('sets Secure unless the host is exactly localhost over http', async () => {
    for (const [base, secure] of [['http://localhost:8787', false], ['http://localhost.example.com', true], ['https://localhost', true]] as const) {
      const app = createApp({
        db, embedder, llm: createFakeLlm(() => 'x'), notifier: createOutboxNotifier(db), canary: 'CANARY-x',
        visitorSecret: 's', clientIp: () => '203.0.113.51', now: () => NOW, publicBaseUrl: base,
      } as Parameters<typeof createApp>[0]);
      const r = await app.request(`/o/${T1}/signin`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: new URL(base).origin },
        body: new URLSearchParams({ t: token }).toString(),
      });
      expect(r.status).toBe(303);
      expect(r.headers.get('set-cookie')!.includes('Secure')).toBe(secure);
    }
  });

  it('the link stays reusable until it expires', async () => {
    const app = mkApp();
    expect((await post(app, `/o/${T1}/signin`, { t: token })).status).toBe(303);
    expect((await post(app, `/o/${T1}/signin`, { t: token })).status).toBe(303);
  });

  it('POST signin without same-origin is 403 and creates no session', async () => {
    const before = await count();
    const r = await post(mkApp(), `/o/${T1}/signin`, { t: token }, { Origin: 'https://evil.example' });
    expect(r.status).toBe(403);
    expect(r.headers.get('set-cookie')).toBeNull();
    expect(await count()).toBe(before);
  });

  it('no token appears in any HTML after sign-in', async () => {
    const g = await gap(T1, 'q?');
    const app = mkApp();
    const pages = [await (await get(app, T1, sid)).text()];
    const bad = await post(app, `/o/${T1}/answer`, { gap_id: String(g), answer: '' }, ph(sid));
    pages.push(await bad.text());
    for (const h of pages) {
      expect(h).not.toContain(token);
      expect(h).not.toMatch(/name="t"/);
      expect(h).not.toContain(sid);
    }
  });

  it('the owner page offers sign out everywhere; it clears the cookie and cancels sessions and links', async () => {
    const app = mkApp();
    expect(await (await get(app, T1, sid)).text()).toContain(`action="/o/${T1}/signout-all"`);
    const r = await post(app, `/o/${T1}/signout-all`, {}, ph(sid));
    expect(r.status).toBe(303);
    const loc = r.headers.get('location')!;
    expect(loc).toBe(`/o/${T1}/signed-out`);
    const c = r.headers.get('set-cookie')!;
    expect(c).toContain('ssb_owner=;');
    expect(c).toContain(`Path=/o/${T1}`);
    expect((await get(app, T1, sid)).status).toBe(404);
    expect((await post(app, `/o/${T1}/signin`, { t: token })).status).toBe(404);
    expect((await get(app, T2, sid2)).status).toBe(200); // other tenant untouched
    const out = await app.request(loc);
    expect(out.status).toBe(200);
    const html = await out.text();
    expect(html).toContain('signed out');
    expect(html).not.toContain(T1);
    expect(html).not.toContain('Biz ');
  });
});
