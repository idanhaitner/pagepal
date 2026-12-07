import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { createFakeLlm, type LlmRequest } from '../src/ai/llm.js';
import { seedTenants } from '../src/tenants/store.js';
import { ingestTenant } from '../src/ingest/tenant.js';
import { retrieve } from '../src/rag/retrieve.js';
import type { Tenant } from '../src/tenants/types.js';

/** A 30 KB JPEG (enough to pass the size filter); `jpegSeed` changes its bytes and so its hash. */
let jpegSeed = 0;
const jpeg = () => {
  const b = new Uint8Array(30_000).fill(7);
  b.set([0xff, 0xd8, 0xff]);
  b[100] = jpegSeed;
  return b;
};

const PAGE_HTML = `<html><head><title>Fictional Bistro Menu</title></head>
<body><p>Welcome to Fictional Bistro, a cosy place in a made-up town.</p><img src="/menu.jpg" alt="Our menu"></body></html>`;

let server: Server;
let site: string;
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/menu.jpg') {
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      res.end(Buffer.from(jpeg()));
    } else if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(PAGE_HTML);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const tenant = (imageIngest: boolean): Tenant => ({
  id: 't1', name: 'Fictional Bistro', tier: 'local', allowedOrigins: [site], allowedLinkDomains: ['127.0.0.1'],
  sources: { urls: [`${site}/`] }, rateLimit: { max: 10, windowSec: 60 }, dailySpendCapUsd: 1, handoff: {},
  premium: true, imageIngest,
});

const MENU_TEXT = 'Saffron risotto 14.50. Lemon tart 6.00.';
const isImageCall = (r: LlmRequest) =>
  r.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === 'image' || b.type === 'document'));
/** Vision calls read the menu; any other call (suggestions) gets a plain reply. */
const llmReading = (onImage: () => string = () => MENU_TEXT) => createFakeLlm((r) => (isImageCall(r) ? onImage() : '[]'));
const chunkUrls = async (db: Db) =>
  (await db.query<{ url: string; content: string }>('select url, content from chunks where tenant_id = $1', ['t1'])).rows;

let db: Db;
beforeEach(async () => {
  db = await openDb();
  jpegSeed = 0;
});
afterEach(() => vi.restoreAllMocks());

describe('ingestTenant image ingest', () => {
  it('premium imageIngest tenant: image text is chunked under the image URL and retrievable', async () => {
    await seedTenants(db, [tenant(true)]);
    const embedder = createFakeEmbedder();
    const llm = llmReading();
    const r = await ingestTenant(db, embedder, 't1', llm);
    expect(llm.calls.filter(isImageCall)).toHaveLength(1);
    expect(r.images).toMatchObject({ found: 1, fetched: 1, extracted: 1 });
    const rows = await chunkUrls(db);
    expect(rows.some((c) => c.url === `${site}/menu.jpg` && c.content.includes('Saffron risotto'))).toBe(true);
    expect(rows.some((c) => c.url === `${site}/`)).toBe(true);
    const hits = await retrieve(db, embedder, 't1', MENU_TEXT, 5);
    expect(hits.some((h) => h.url === `${site}/menu.jpg`)).toBe(true);
  });

  it('imageIngest false: no vision calls and no images key', async () => {
    await seedTenants(db, [tenant(false)]);
    const llm = llmReading();
    const r = await ingestTenant(db, createFakeEmbedder(), 't1', llm);
    expect(llm.calls.filter(isImageCall)).toHaveLength(0);
    expect('images' in r).toBe(false);
    expect((await chunkUrls(db)).every((c) => c.url === `${site}/`)).toBe(true);
  });

  it('imageIngest true but no llm: pages ingest and one warning without URLs is logged', async () => {
    await seedTenants(db, [tenant(true)]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await ingestTenant(db, createFakeEmbedder(), 't1');
    expect(r.added).toBeGreaterThan(0);
    expect('images' in r).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0])).not.toMatch(/https?:|127\.0\.0\.1/);
  });

  it('a thrown non-upstream error in the image step still ingests the page docs, logging the name only', async () => {
    await seedTenants(db, [tenant(true)]);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const llm = llmReading(() => {
      throw new TypeError(`boom at ${site}/menu.jpg`);
    });
    const r = await ingestTenant(db, createFakeEmbedder(), 't1', llm);
    expect(r.added).toBeGreaterThan(0);
    expect('images' in r).toBe(false);
    expect((await chunkUrls(db)).some((c) => c.url === `${site}/`)).toBe(true);
    const logged = err.mock.calls.map(String).join('\n');
    expect(logged).toContain('TypeError');
    expect(logged).not.toMatch(/https?:|127\.0\.0\.1|boom/);
  });

  it('stats are logged as counts only', async () => {
    await seedTenants(db, [tenant(true)]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await ingestTenant(db, createFakeEmbedder(), 't1', llmReading());
    const line = log.mock.calls.map(String).find((l) => l.startsWith('image ingest:'));
    expect(line).toMatch(/found=1 .*extracted=1/);
    expect(line).not.toMatch(/https?:|127\.0\.0\.1/);
  });

  it('a second ingest of unchanged image bytes makes no new vision call and keeps the image chunks', async () => {
    await seedTenants(db, [tenant(true)]);
    const embedder = createFakeEmbedder();
    await ingestTenant(db, embedder, 't1', llmReading());
    const llm = llmReading();
    const r = await ingestTenant(db, embedder, 't1', llm);
    expect(llm.calls.filter(isImageCall)).toHaveLength(0);
    expect(r.images).toMatchObject({ cached: 1 });
    expect(r.removed).toBe(0);
    expect((await chunkUrls(db)).some((c) => c.url === `${site}/menu.jpg` && c.content.includes('Saffron risotto'))).toBe(true);
  });

  it('a failed image step keeps earlier image chunks and still ingests the pages', async () => {
    await seedTenants(db, [tenant(true)]);
    const embedder = createFakeEmbedder();
    await ingestTenant(db, embedder, 't1', llmReading());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    jpegSeed = 1; // new bytes: not cached, so the vision call runs and throws
    const r = await ingestTenant(db, embedder, 't1', llmReading(() => {
      throw new Error('boom');
    }));
    expect('images' in r).toBe(false);
    expect(r.removed).toBe(0);
    const rows = await chunkUrls(db);
    expect(rows.some((c) => c.url === `${site}/menu.jpg` && c.content.includes('Saffron risotto'))).toBe(true);
    expect(rows.some((c) => c.url === `${site}/`)).toBe(true);
  });
});
