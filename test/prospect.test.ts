import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { createApp } from '../src/server/app.js';
import { createProspectDemo } from '../src/server/prospect.js';
import { getTenant } from '../src/tenants/store.js';
import { countChunks } from '../src/ingest/tenant.js';
import type { Resolver } from '../src/security/ssrf.js';

const ROOT = join(import.meta.dirname, 'fixtures', 'site');
const HOST = 'example.test';
const ORIGIN = `https://${HOST}`;
const publicResolver: Resolver = async () => ['93.184.216.34'];

function stubFetch(extra: Record<string, () => Response> = {}, seen: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    seen.push(url.href);
    const hit = extra[url.href];
    if (hit) return hit();
    if (url.origin !== ORIGIN) return new Response('nope', { status: 404 });
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const file = join(ROOT, rel);
    if (!existsSync(file)) return new Response('missing', { status: 404 });
    const type = rel.endsWith('.pdf') ? 'application/pdf' : rel.endsWith('.xml') ? 'application/xml' : rel.endsWith('.txt') ? 'text/plain' : 'text/html';
    return new Response(readFileSync(file), { status: 200, headers: { 'content-type': type } });
  }) as typeof fetch;
}

let db: Db;
let now = new Date('2030-01-01T00:00:00Z');
const embedder = createFakeEmbedder();
const mkApp = () =>
  createApp({
    db, embedder, llm: createFakeLlm(() => 'x'), notifier: createOutboxNotifier(db), canary: 'CANARY-x',
    visitorSecret: 's', clientIp: () => '203.0.113.7', now: () => now,
  } as Parameters<typeof createApp>[0]);

beforeEach(async () => {
  db = await openDb();
  now = new Date('2030-01-01T00:00:00Z');
});

const BASE = 'http://localhost:8787';
const deps = (fetchFn = stubFetch(), resolver = publicResolver) => ({ db, embedder, fetchFn, resolver, now: () => now, publicBaseUrl: BASE });

describe('createProspectDemo', () => {
  it('creates a local tenant with the brief values and a working private url', async () => {
    const r = await createProspectDemo(`${ORIGIN}/`, deps());
    expect(r.tenantId).toMatch(/^p-example-test-[0-9a-f]{6}$/);
    expect(r.url).toMatch(new RegExp(`^http://localhost:8787/p/${r.tenantId}\\?t=[0-9a-f]{32}$`));
    const t = await getTenant(db, r.tenantId, now);
    expect(t).toMatchObject({
      tier: 'local', dailySpendCapUsd: 0.5, allowedOrigins: ['http://localhost:8787'], allowedLinkDomains: [HOST],
      expiresAt: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
    });
    expect(t!.viewToken).toMatch(/^[0-9a-f]{32}$/);
    expect(await countChunks(db, r.tenantId)).toBeGreaterThan(0);

    const app = mkApp();
    const res = await app.request(new URL(r.url).pathname + new URL(r.url).search);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    const html = await res.text();
    expect(html).toContain(`<title>Private demo for ${HOST}</title>`);
    expect(html).toContain(`data-tenant="${r.tenantId}"`);
    expect(html).toContain('data-api="http://localhost:8787"');
    // The widget is branded with the prospect's host and offers generic starter questions.
    expect(html).toContain(`data-title="${HOST}"`);
    expect(html).toMatch(/data-suggest="[^"|]+\|[^"|]+\|[^"|]+"/);
  });

  it('404s for wrong/missing token, unknown tenant, non-prospect tenant, and after 8 days', async () => {
    const r = await createProspectDemo(`${ORIGIN}/`, deps());
    const app = mkApp();
    const token = new URL(r.url).searchParams.get('t')!;
    const bodies = new Set<string>();
    for (const p of [`/p/${r.tenantId}?t=${'0'.repeat(32)}`, `/p/${r.tenantId}`, `/p/${r.tenantId}?t=short`, `/p/p-nope-abcdef?t=${token}`, `/p/bike-hire?t=${token}`]) {
      const res = await app.request(p);
      expect(res.status, p).toBe(404);
      expect(res.headers.get('x-robots-tag')).toContain('noindex');
      bodies.add(await res.text());
    }
    expect(bodies.size).toBe(1);
    now = new Date(now.getTime() + 8 * 86_400_000);
    expect((await app.request(`/p/${r.tenantId}?t=${token}`)).status).toBe(404);
  });

  it('chat for a prospect tenant needs the view token; every failure is the same 404 as an unknown tenant (VS-02)', async () => {
    const r = await createProspectDemo(`${ORIGIN}/`, deps());
    const app = mkApp();
    const token = new URL(r.url).searchParams.get('t')!;
    const post = (tenantId: string, headers: Record<string, string | undefined>) =>
      app.request('/v1/chat', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ tenantId, message: 'hello' }) });
    const unknown = await post('p-nope-abcdef', { origin: BASE });
    expect(unknown.status).toBe(404);
    const unknownBody = await unknown.text();
    for (const headers of [{ origin: BASE }, { origin: BASE, 'x-demo-token': '0'.repeat(32) }, { origin: BASE, 'x-demo-token': 'short' }, { origin: 'https://evil.test', 'x-demo-token': token }, { 'x-demo-token': token }]) {
      const res = await post(r.tenantId, headers);
      expect(res.status, JSON.stringify(headers)).toBe(404);
      expect(await res.text()).toBe(unknownBody);
    }
    const ok = await post(r.tenantId, { origin: BASE, 'x-demo-token': token });
    expect(ok.status).toBe(200);
  });

  it('the private page hands the token to the widget, and the preflight allows the header', async () => {
    const r = await createProspectDemo(`${ORIGIN}/`, deps());
    const app = mkApp();
    const token = new URL(r.url).searchParams.get('t')!;
    const html = await (await app.request(`/p/${r.tenantId}?t=${token}`)).text();
    expect(html).toContain(`data-token="${token}"`);
    const pre = await app.request('/v1/chat', { method: 'OPTIONS', headers: { origin: BASE } });
    expect(pre.headers.get('access-control-allow-headers')).toContain('X-Demo-Token');
  });

  it('ingests at most 20 pages', async () => {
    const urls = Array.from({ length: 30 }, (_, i) => `<url><loc>${ORIGIN}/p${i}.html</loc></url>`).join('');
    const sm = `<urlset>${urls}</urlset>`;
    const pages: Record<string, () => Response> = { [`${ORIGIN}/sitemap.xml`]: () => new Response(sm, { status: 200 }) };
    for (let i = 0; i < 30; i++)
      pages[`${ORIGIN}/p${i}.html`] = () => new Response(`<html><title>P${i}</title><body><p>Unique content number ${i} about topic ${i}.</p></body></html>`, { headers: { 'content-type': 'text/html' } });
    const r = await createProspectDemo(`${ORIGIN}/`, deps(stubFetch(pages)));
    const { rows } = await db.query<{ n: number }>('select count(distinct url)::int as n from chunks where tenant_id = $1', [r.tenantId]);
    expect(rows[0]!.n).toBe(20);
  });

  it('falls back to the start page when there is no sitemap', async () => {
    const f = stubFetch({ [`${ORIGIN}/sitemap.xml`]: () => new Response('', { status: 404 }) });
    const r = await createProspectDemo(`${ORIGIN}/`, deps(f));
    expect(await countChunks(db, r.tenantId)).toBeGreaterThan(0);
  });

  it('follows links from the start page when there is no sitemap', async () => {
    const f = stubFetch({
      [`${ORIGIN}/sitemap.xml`]: () => new Response('', { status: 404 }),
      [`${ORIGIN}/`]: () => new Response('<html><title>Home</title><body><nav><a href="/about.html">About</a></nav><p>Home page.</p></body></html>', { headers: { 'content-type': 'text/html' } }),
    });
    const r = await createProspectDemo(`${ORIGIN}/`, deps(f));
    expect(r.pages).toBe(2);
    const { rows } = await db.query<{ url: string }>('select distinct url from chunks where tenant_id = $1 order by url', [r.tenantId]);
    expect(rows.map((x) => x.url)).toEqual([`${ORIGIN}/`, `${ORIGIN}/about.html`]);
  });

  it('rejects non-public targets before any fetch, and guards every fetched url', async () => {
    const seen: string[] = [];
    await expect(createProspectDemo('http://localhost:8787/', deps(stubFetch({}, seen)))).rejects.toThrow();
    await expect(createProspectDemo(`${ORIGIN}/`, deps(stubFetch({}, seen), async () => ['10.0.0.1']))).rejects.toThrow();
    expect(seen).toEqual([]);
    // a sitemap entry never leaves the origin, and a host that flips to private mid-crawl is blocked
    let n = 0;
    const flipping: Resolver = async () => (++n > 1 ? ['169.254.169.254'] : ['93.184.216.34']);
    await expect(createProspectDemo(`${ORIGIN}/`, deps(stubFetch({}, seen), flipping))).rejects.toThrow();
  });

  it('rejects IP-literal targets', async () => {
    await expect(createProspectDemo('https://93.184.216.34/', deps())).rejects.toThrow(/hostname/);
    await expect(createProspectDemo('https://[2606:4700::1111]/', deps())).rejects.toThrow(/hostname/);
  });

  it('builds the url and allowedOrigins from the given publicBaseUrl', async () => {
    const prod = 'https://chatbot-api.idanhaitner.dev';
    const r = await createProspectDemo(`${ORIGIN}/`, { ...deps(), publicBaseUrl: prod });
    expect(r.url.startsWith(`${prod}/p/${r.tenantId}?t=`)).toBe(true);
    expect((await getTenant(db, r.tenantId, now))!.allowedOrigins).toEqual([prod]);
  });

  it('rejects an invalid or non-http url', async () => {
    await expect(createProspectDemo('not a url', deps())).rejects.toThrow();
    await expect(createProspectDemo('file:///etc/passwd', deps())).rejects.toThrow();
  });
});

describe('GET /p/:tenantId/dashboard (sample owner dashboard)', () => {
  async function demo() {
    const r = await createProspectDemo(`${ORIGIN}/`, deps());
    const token = new URL(r.url).searchParams.get('t')!;
    await db.query('insert into page_suggestions(tenant_id, url, content_hash, questions) values ($1,$2,$3,$4::jsonb)', [
      r.tenantId, `${ORIGIN}/`, 'h', JSON.stringify(['What <b>do</b> you offer?', 'Where are you based?']),
    ]);
    return { r, token, path: `/p/${r.tenantId}/dashboard` };
  }

  it('renders the read-only sample with no session, no cookie and the owner-page headers', async () => {
    const { r, token, path } = await demo();
    const sessions = async () => (await db.query<{ n: number }>('select count(*)::int as n from owner_sessions')).rows[0]!.n;
    const before = await sessions();
    const res = await mkApp().request(`${path}?t=${token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    const html = await res.text();
    expect(html).toContain('Sample data');
    expect(html).toContain('Where are you based?');
    expect(html).toContain('What &lt;b&gt;do&lt;/b&gt; you offer?'); // escaped, not markup
    expect(html).not.toMatch(/<script|<b>/i);
    expect(html).not.toContain(token); // no token leaks into the page
    const buttons = html.match(/<button\b[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(b).toContain('disabled');
    for (const t of html.match(/<textarea\b[^>]*>/g) ?? []) expect(t).toContain('disabled');
    expect(await sessions()).toBe(before);
    expect(r.tenantId).toBeTruthy();
  });

  it('uses the same 404 bytes as the demo page for a wrong, missing or expired token and a foreign tenant', async () => {
    const { r, token, path } = await demo();
    const app = mkApp();
    const ref = await app.request(`/p/${r.tenantId}?t=${'0'.repeat(32)}`);
    const refBody = await ref.text();
    for (const p of [`${path}?t=${'0'.repeat(32)}`, path, `${path}?t=short`, `/p/p-nope-abcdef/dashboard?t=${token}`, `/p/bike-hire/dashboard?t=${token}`]) {
      const res = await app.request(p);
      expect(res.status, p).toBe(404);
      expect(await res.text()).toBe(refBody);
      expect(res.headers.get('x-robots-tag')).toContain('noindex');
      expect(res.headers.get('set-cookie')).toBeNull();
    }
    now = new Date(now.getTime() + 8 * 86_400_000);
    const expired = await app.request(`${path}?t=${token}`);
    expect(expired.status).toBe(404);
    expect(await expired.text()).toBe(refBody);
  });

  it('is rate limited in its own bucket', async () => {
    const { token, path, r } = await demo();
    const app = mkApp();
    for (let i = 0; i < 60; i++) expect((await app.request(`${path}?t=bad`)).status).toBe(404);
    const limited = await app.request(`${path}?t=${token}`);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
    // the demo page itself has a separate bucket
    expect((await app.request(`/p/${r.tenantId}?t=${token}`)).status).toBe(200);
  });

  it('is linked from the demo page, same-origin, with the token escaped', async () => {
    const { r, token } = await demo();
    const html = await (await mkApp().request(`/p/${r.tenantId}?t=${token}`)).text();
    expect(html).toContain(`href="/p/${r.tenantId}/dashboard?t=${token}"`);
  });
});
