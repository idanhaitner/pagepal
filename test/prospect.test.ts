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

const deps = (fetchFn = stubFetch(), resolver = publicResolver) => ({ db, embedder, fetchFn, resolver, now: () => now });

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

  it('rejects an invalid or non-http url', async () => {
    await expect(createProspectDemo('not a url', deps())).rejects.toThrow();
    await expect(createProspectDemo('file:///etc/passwd', deps())).rejects.toThrow();
  });
});
