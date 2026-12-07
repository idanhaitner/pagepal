import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { createApp } from '../src/server/app.js';
import { createProspectDemo } from '../src/server/prospect.js';
import { getTenant } from '../src/tenants/store.js';
import { purgeExpired } from '../src/notify/purge.js';
import type { Resolver } from '../src/security/ssrf.js';

const ORIGIN = 'https://brand.test';
const BASE = 'http://localhost:8787';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(300).fill(7)]);
const resolver: Resolver = async () => ['93.184.216.34'];

const HOME = `<html><head><title>Home</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lora&display=swap">
<link rel="stylesheet" href="/site.css"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
</head><body><h1>Harbour tea room</h1><p>We serve tea and cakes every day from 9 to 5. Scones are 3 pounds.</p></body></html>`;

function site(files: Record<string, BodyInit>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const u = String(input instanceof Request ? input.url : input);
    const body = files[u];
    return body === undefined ? new Response('no', { status: 404 }) : new Response(body, { status: 200, headers: { 'content-type': u.endsWith('/') ? 'text/html' : 'application/octet-stream' } });
  }) as typeof fetch;
}

let db: Db;
const now = new Date('2030-01-01T00:00:00Z');
const mkApp = () =>
  createApp({ db, embedder: createFakeEmbedder(), llm: createFakeLlm(() => 'x'), notifier: createOutboxNotifier(db), canary: 'CANARY-x', visitorSecret: 's', clientIp: () => '203.0.113.7', now: () => now } as Parameters<typeof createApp>[0]);
const make = (files: Record<string, BodyInit>) =>
  createProspectDemo(`${ORIGIN}/`, { db, embedder: createFakeEmbedder(), fetchFn: site(files), resolver, now: () => now, publicBaseUrl: BASE });

beforeEach(async () => {
  db = await openDb();
});

describe('prospect demo picks up the site look', () => {
  const files = {
    [`${ORIGIN}/`]: HOME,
    [`${ORIGIN}/site.css`]: 'body{font-family:Lora,Georgia,serif}.btn-primary{background:#7a3e9d;border-radius:6px}',
    [`${ORIGIN}/apple-touch-icon.png`]: PNG,
  };

  it('stores the brand and the logo, and the page and widget use them', async () => {
    const r = await make(files);
    const t = await getTenant(db, r.tenantId, now);
    expect(t?.brand).toEqual({ accent: '#7a3e9d', font: 'Lora', fontFromGoogle: true, fontGeneric: 'serif', corners: 'soft', hasLogo: true });
    const app = mkApp();
    const token = new URL(r.url).searchParams.get('t')!;
    const res = await app.request(`/p/${r.tenantId}?t=${token}`);
    const html = await res.text();
    expect(html).toContain('data-accent="#7a3e9d"');
    expect(html).toContain('data-font="page"');
    expect(html).toContain('data-corners="soft"');
    expect(html).toContain(`data-logo="${BASE}/p/${r.tenantId}/logo?t=${token}"`);
    expect(html).toContain('https://fonts.googleapis.com/css2?family=Lora&amp;display=swap');
    const csp = res.headers.get('content-security-policy')!;
    expect(csp).toContain('style-src \'self\' \'unsafe-inline\' https://fonts.googleapis.com');
    expect(csp).toContain('font-src https://fonts.gstatic.com');
    expect(csp).toContain("img-src 'self' data:");

    const logo = await app.request(`/p/${r.tenantId}/logo?t=${token}`);
    expect(logo.status).toBe(200);
    expect(logo.headers.get('content-type')).toBe('image/png');
    expect(logo.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await logo.arrayBuffer())).toEqual(PNG);
    // Same gate as the page: wrong or missing token is the plain 404.
    for (const p of [`/p/${r.tenantId}/logo?t=${'0'.repeat(32)}`, `/p/${r.tenantId}/logo`]) expect((await app.request(p)).status).toBe(404);
  });

  it('a site with no usable brand keeps the default look and a closed font-src', async () => {
    const r = await make({ [`${ORIGIN}/`]: '<html><body><p>Plain page with enough words to be a page of text.</p></body></html>' });
    const t = await getTenant(db, r.tenantId, now);
    expect(t?.brand).toBeUndefined();
    const token = new URL(r.url).searchParams.get('t')!;
    const res = await mkApp().request(`/p/${r.tenantId}?t=${token}`);
    const html = await res.text();
    expect(html).toContain('data-accent="#1b5fd1"');
    expect(html).not.toContain('data-logo');
    expect(html).not.toContain('fonts.googleapis.com');
    expect(res.headers.get('content-security-policy')).toContain("font-src 'none'");
    expect((await mkApp().request(`/p/${r.tenantId}/logo?t=${token}`)).status).toBe(404);
  });

  it('an SVG logo is never stored', async () => {
    const r = await make({ ...files, [`${ORIGIN}/apple-touch-icon.png`]: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' });
    const { rows } = await db.query('select 1 from brand_logos where tenant_id = $1', [r.tenantId]);
    expect(rows).toHaveLength(0);
    expect((await getTenant(db, r.tenantId, now))?.brand?.hasLogo).toBeUndefined();
  });

  it('a hostile stored brand is dropped field by field, never rendered', async () => {
    const r = await make(files);
    const t = (await getTenant(db, r.tenantId, now))!;
    await db.query(`update tenants set config = jsonb_set(config, '{brand}', $2::jsonb) where id = $1`, [
      r.tenantId,
      JSON.stringify({ accent: '#7a3e9d"><script>alert(1)</script>', font: 'x;}body{display:none', corners: 'soft' }),
    ]);
    const html = await (await mkApp().request(`/p/${r.tenantId}?t=${t.viewToken}`)).text();
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('body{display:none');
    expect(html).not.toContain('x;}');
    expect(html).toContain('data-corners="soft"');
  });

  it('purge removes an expired prospect logo', async () => {
    const r = await make(files);
    await purgeExpired(db, new Date(now.getTime() + 8 * 86_400_000));
    const { rows } = await db.query('select 1 from brand_logos where tenant_id = $1', [r.tenantId]);
    expect(rows).toHaveLength(0);
  });
});
