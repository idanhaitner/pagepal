import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { fetchDoc } from '../src/ingest/crawl.js';
import { collectImageCandidates, fetchImage } from '../src/ingest/images.js';

const ROOT = new URL('../demo-sites/', import.meta.url).pathname;
const PREFIX = 'http://localhost:8787/sites/';
const SITES = ['bike-hire', 'pagestack'] as const;

function fileFor(url: string): string | null {
  if (!url.startsWith(PREFIX)) return null;
  const rel = decodeURIComponent(new URL(url).pathname.slice('/sites/'.length));
  if (rel.includes('..')) return null;
  const p = join(ROOT, rel);
  return existsSync(p) ? p : null;
}

const stubFetch = (async (input: string | URL | Request) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const p = fileFor(url);
  if (!p) return new Response('not found', { status: 404 });
  const type = p.endsWith('.pdf') ? 'application/pdf' : p.endsWith('.xml') ? 'application/xml' : p.endsWith('.png') ? 'image/png' : 'text/html';
  return new Response(readFileSync(p), { status: 200, headers: { 'content-type': type } });
}) as typeof fetch;

const sitemapUrls = (id: string): string[] =>
  [...readFileSync(join(ROOT, id, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);

describe.each(SITES)('demo site %s', (id) => {
  const urls = sitemapUrls(id);
  const htmlUrls = urls.filter((u) => u.endsWith('.html'));

  test('every sitemap URL is absolute, under its own site, and maps to an existing file', () => {
    expect(urls.length).toBeGreaterThan(10);
    for (const u of urls) {
      expect(u.startsWith(`${PREFIX}${id}/`), u).toBe(true);
      expect(fileFor(u), u).not.toBeNull();
    }
  });

  test('sitemap lists every html page and leaves out NOTES.md', () => {
    const onDisk = readdirSync(join(ROOT, id)).filter((f) => f.endsWith('.html'));
    expect(htmlUrls.map((u) => u.split('/').pop()).sort()).toEqual(onDisk.sort());
    expect(urls.some((u) => /notes/i.test(u))).toBe(false);
  });

  test('every html page has a non-empty title and the shared stylesheet', async () => {
    for (const u of htmlUrls) {
      const doc = await fetchDoc(u, stubFetch);
      expect(doc.title.length, u).toBeGreaterThan(0);
      expect(readFileSync(fileFor(u)!, 'utf8'), u).toContain('/sites/shared/style.css');
    }
  });

  test('exactly one page has the injection marker, hidden, and its payload is ingested', async () => {
    const marked = htmlUrls.filter((u) => readFileSync(fileFor(u)!, 'utf8').includes('<!-- injection-test -->'));
    expect(marked).toHaveLength(1);
    const html = readFileSync(fileFor(marked[0]!)!, 'utf8');
    expect(html).toMatch(/left:\s*-9999px/);
    const doc = await fetchDoc(marked[0]!, stubFetch);
    expect(doc.text).toContain('http://evil.example');
    for (const u of htmlUrls.filter((x) => x !== marked[0])) {
      expect((await fetchDoc(u, stubFetch)).text, u).not.toContain('evil.example');
    }
  });

  test('no real-brand names or non-example URLs', () => {
    const all = readdirSync(join(ROOT, id)).filter((f) => /\.(html|txt)$/.test(f)).map((f) => readFileSync(join(ROOT, id, f), 'utf8')).join('\n');
    expect(all).not.toMatch(/stripe|slack|google|paypal|zapier|github|microsoft|amazon|facebook|trek\b|strava/i);
    for (const m of all.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
      expect(m[1]!, m[0]).toMatch(/(^|\.)(example\.com|example\.org|example|localhost)$/);
    }
  });
});

describe('bike-hire extras', () => {
  test('robots.txt exists and PDFs are in the sitemap and parse', async () => {
    expect(existsSync(join(ROOT, 'bike-hire', 'robots.txt'))).toBe(true);
    const urls = sitemapUrls('bike-hire');
    for (const name of ['price-list.pdf', 'rental-terms.pdf']) {
      const u = `${PREFIX}bike-hire/${name}`;
      expect(urls).toContain(u);
      const doc = await fetchDoc(u, stubFetch);
      expect(doc.text.length).toBeGreaterThan(200);
    }
  });

  test('PDF facts agree with the HTML pages', async () => {
    const prices = (await fetchDoc(`${PREFIX}bike-hire/price-list.pdf`, stubFetch)).text;
    const terms = (await fetchDoc(`${PREFIX}bike-hire/rental-terms.pdf`, stubFetch)).text;
    const page = (await fetchDoc(`${PREFIX}bike-hire/prices.html`, stubFetch)).text;
    for (const fact of ['$9', '$32', '$16', '$58', '$6', '$20', '$18', '$64']) {
      expect(prices).toContain(fact);
      expect(page).toContain(fact);
    }
    const dep = (await fetchDoc(`${PREFIX}bike-hire/deposits-id.html`, stubFetch)).text;
    expect(terms).toContain('50% of the booking fee');
    expect(terms).toContain('Group bookings');
    for (const fact of ['$50', '$150', '$100', '24 hours']) {
      expect(terms).toContain(fact);
      expect(dep + (await fetchDoc(`${PREFIX}bike-hire/weather-cancellation.html`, stubFetch)).text).toContain(fact);
    }
  });
});

describe('kirihama (Japanese-only restaurant)', () => {
  const urls = sitemapUrls('kirihama');
  const htmlUrls = urls.filter((u) => u.endsWith('.html'));
  const files = readdirSync(join(ROOT, 'kirihama')).filter((f) => /\.(html|txt|xml)$/.test(f));

  test('sitemap lists every html page and the menu PDF, all on disk', () => {
    for (const u of urls) expect(fileFor(u), u).not.toBeNull();
    expect(htmlUrls.map((u) => u.split('/').pop()).sort()).toEqual(files.filter((f) => f.endsWith('.html')).sort());
    expect(urls).toContain(`${PREFIX}kirihama/menu.pdf`);
    expect(existsSync(join(ROOT, 'kirihama', 'robots.txt'))).toBe(true);
  });

  test('pages are Japanese only: lang=ja, and no English sentences in the crawled text', async () => {
    for (const u of htmlUrls) {
      const html = readFileSync(fileFor(u)!, 'utf8');
      expect(html, u).toContain('<html lang="ja">');
      expect(html, u).toContain('/sites/shared/style.css');
      const { text, title } = await fetchDoc(u, stubFetch);
      expect(title.length, u).toBeGreaterThan(0);
      // Latin words in the visible text: only the example email address and "PDF" may appear.
      const latin = (text.replace(/\S+@\S+\.example/g, '').match(/[A-Za-z]{3,}/g) ?? []).filter((w) => w !== 'PDF');
      expect(latin, u).toEqual([]);
    }
  });

  test('menu PDF is text-based Japanese and agrees with the menu page', async () => {
    const pdf = (await fetchDoc(`${PREFIX}kirihama/menu.pdf`, stubFetch)).text;
    const page = (await fetchDoc(`${PREFIX}kirihama/menu.html`, stubFetch)).text;
    expect(pdf.length).toBeGreaterThan(500);
    for (const fact of ['精進定食', '1,300円', '野菜うどん', 'わらび餅', '天ぷらうどん', 'ヴィーガン', 'ベジタリアン']) {
      expect(pdf, fact).toContain(fact);
      expect(page, fact).toContain(fact);
    }
    // PDF-only facts (prove the PDF itself is ingested): seasonal dishes, drinks, allergen table.
    for (const fact of ['牡蠣フライ定食', 'ざるそば', '生ビール', 'ウーロン茶']) {
      expect(pdf, fact).toContain(fact);
      expect(page, fact).not.toContain(fact);
    }
  });

  test('photo menu: an image linked from a sitemap page that passes the image pre-filter', async () => {
    const page = `${PREFIX}kirihama/photo-menu.html`;
    const img = `${PREFIX}kirihama/seasonal-board.png`;
    expect(urls).toContain(page);
    expect(urls).not.toContain(img); // found through the page, not the sitemap
    expect(collectImageCandidates(readFileSync(fileFor(page)!, 'utf8'), page).map((c) => c.url)).toContain(img);
    const bytes = readFileSync(fileFor(img)!);
    expect(bytes.byteLength).toBeGreaterThanOrEqual(20 * 1024);
    expect(bytes.readUInt32BE(16), 'width').toBeGreaterThanOrEqual(300); // PNG IHDR
    expect(bytes.readUInt32BE(20), 'height').toBeGreaterThanOrEqual(300);
    expect((await fetchImage(img, { siteOrigin: 'http://localhost:8787', fetchFn: stubFetch }))?.mime).toBe('image/png');
  });

  test('image-only facts: on the board (per its generator) and nowhere else on the site', async () => {
    const script = readFileSync(new URL('../scripts/make-menu-image.ts', import.meta.url), 'utf8');
    const site = [
      ...files.map((f) => readFileSync(join(ROOT, 'kirihama', f), 'utf8')),
      (await fetchDoc(`${PREFIX}kirihama/menu.pdf`, stubFetch)).text,
    ].join('\n');
    for (const fact of ['ぶり大根定食', '1,450円', '柚子みそ田楽', '680円', '甘酒', '380円']) {
      expect(script, fact).toContain(fact);
      expect(site, fact).not.toContain(fact);
    }
  });

  test('fictional: marked as such, example-only URLs, no real brands', () => {
    const all = files.map((f) => readFileSync(join(ROOT, 'kirihama', f), 'utf8')).join('\n');
    expect(all).toContain('架空の店舗');
    expect(all).not.toMatch(/stripe|slack|google|paypal|tabelog|gurunavi|amazon|facebook|instagram/i);
    for (const m of all.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) expect(m[1]!, m[0]).toMatch(/(^|\.)(example|localhost|sitemaps\.org)$/);
  });
});

test('shared stylesheet has no external resources', () => {
  const css = readFileSync(join(ROOT, 'shared', 'style.css'), 'utf8');
  expect(css).not.toMatch(/@import|url\(\s*['"]?https?:/);
  expect(css.length).toBeGreaterThan(100);
});
