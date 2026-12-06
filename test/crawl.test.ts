import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { cleanPdfText, crawlSite, discoverUrls, fetchDoc, fetchDocWithMedia, MAX_PAGES_PROSPECT, MAX_PAGES_TENANT } from '../src/ingest/crawl.js';

const ROOT = join(import.meta.dirname, 'fixtures', 'site');
const ORIGIN = 'https://example.test';

function stubFetch(extra: Record<string, Response | (() => Response)> = {}): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const hit = extra[url.href];
    if (hit) return typeof hit === 'function' ? hit() : hit;
    if (url.origin !== ORIGIN) return new Response('nope', { status: 404 });
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const file = join(ROOT, rel);
    if (!existsSync(file)) return new Response('missing', { status: 404 });
    const type = rel.endsWith('.pdf') ? 'application/pdf' : rel.endsWith('.xml') ? 'application/xml' : rel.endsWith('.txt') ? 'text/plain' : 'text/html';
    return new Response(readFileSync(file), { status: 200, headers: { 'content-type': type } });
  }) as typeof fetch;
}

describe('constants', () => {
  it('exports page caps', () => {
    expect(MAX_PAGES_TENANT).toBe(200);
    expect(MAX_PAGES_PROSPECT).toBe(20);
  });
});

describe('discoverUrls', () => {
  it('returns 4 of 5 sitemap urls, dropping robots-disallowed and fragments', async () => {
    const urls = await discoverUrls({ sitemapUrl: `${ORIGIN}/sitemap.xml` }, { maxPages: 50, fetchFn: stubFetch() });
    expect(urls).toHaveLength(4);
    expect(urls).not.toContain(`${ORIGIN}/private/secret.html`);
    expect(urls).toContain(`${ORIGIN}/about.html`);
  });

  it('truncates to maxPages', async () => {
    const urls = await discoverUrls({ sitemapUrl: `${ORIGIN}/sitemap.xml` }, { maxPages: 2, fetchFn: stubFetch() });
    expect(urls).toHaveLength(2);
  });

  it('excludes cross-origin urls', async () => {
    const sm = `<urlset><url><loc>${ORIGIN}/about.html</loc></url><url><loc>https://evil.test/x.html</loc></url><url><loc>ftp://example.test/a</loc></url></urlset>`;
    const f = stubFetch({ [`${ORIGIN}/sitemap.xml`]: () => new Response(sm, { status: 200 }) });
    const urls = await discoverUrls({ sitemapUrl: `${ORIGIN}/sitemap.xml`, urls: ['https://evil.test/y'] }, { maxPages: 50, fetchFn: f });
    expect(urls).toEqual([`${ORIGIN}/about.html`]);
  });

  it('allows everything when robots.txt is missing', async () => {
    const f = stubFetch({ [`${ORIGIN}/robots.txt`]: () => new Response('', { status: 404 }) });
    const urls = await discoverUrls({ sitemapUrl: `${ORIGIN}/sitemap.xml` }, { maxPages: 50, fetchFn: f });
    expect(urls).toHaveLength(5);
  });

  it('follows same-origin child sitemaps of an index and unions explicit urls', async () => {
    const idx = `<sitemapindex><sitemap><loc>${ORIGIN}/sitemap.xml</loc></sitemap><sitemap><loc>https://evil.test/s.xml</loc></sitemap></sitemapindex>`;
    const f = stubFetch({ [`${ORIGIN}/index.xml`]: () => new Response(idx, { status: 200 }) });
    const urls = await discoverUrls(
      { sitemapUrl: `${ORIGIN}/index.xml`, urls: [`${ORIGIN}/guide.pdf`, `${ORIGIN}/about.html`] },
      { maxPages: 50, fetchFn: f },
    );
    expect(urls).toHaveLength(5);
    expect(urls).toContain(`${ORIGIN}/guide.pdf`);
  });
});

describe('fetchDoc', () => {
  it('extracts title and text without nav/script/footer', async () => {
    const doc = await fetchDoc(`${ORIGIN}/about.html`, stubFetch());
    expect(doc.title).toBe('Acme Fixture about');
    expect(doc.text).toContain('Welcome to the about page. We open at 9am.');
    expect(doc.text).not.toContain('NAVTEXT');
    expect(doc.text).not.toContain('SCRIPTSECRET');
    expect(doc.text).not.toContain('Footer stuff');
  });

  it('separates adjacent block elements and br with whitespace', async () => {
    const html = '<html><head><title>T</title></head><body><h1>Pricing</h1><p>Plans start</p><ul><li>One</li><li>Two</li></ul><table><tr><td>A</td><td>B</td></tr></table><div>x<br>y</div></body></html>';
    const f = stubFetch({ [`${ORIGIN}/blocks.html`]: () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }) });
    const doc = await fetchDoc(`${ORIGIN}/blocks.html`, f);
    expect(doc.text).toBe('Pricing Plans start One Two A B x y');
  });

  it('extracts PDF text', async () => {
    const doc = await fetchDoc(`${ORIGIN}/guide.pdf`, stubFetch());
    expect(doc.text).toContain('Refunds are processed within fourteen days of request.');
  });

  it('throws naming the status on non-2xx', async () => {
    await expect(fetchDoc(`${ORIGIN}/nope.html`, stubFetch())).rejects.toThrow(/404/);
  });

  it('refuses oversized bodies', async () => {
    const big = new Response('x'.repeat(5 * 1024 * 1024 + 1), { status: 200, headers: { 'content-type': 'text/html' } });
    await expect(fetchDoc(`${ORIGIN}/big.html`, stubFetch({ [`${ORIGIN}/big.html`]: big }))).rejects.toThrow(/too large/i);
  });

  it('does not follow redirects to another origin', async () => {
    const f = stubFetch({
      [`${ORIGIN}/r.html`]: () => new Response(null, { status: 302, headers: { location: 'https://evil.test/x' } }),
    });
    await expect(fetchDoc(`${ORIGIN}/r.html`, f)).rejects.toThrow(/redirect/i);
  });

  it('follows same-origin redirects', async () => {
    const f = stubFetch({
      [`${ORIGIN}/r.html`]: () => new Response(null, { status: 301, headers: { location: '/about.html' } }),
    });
    expect((await fetchDoc(`${ORIGIN}/r.html`, f)).title).toBe('Acme Fixture about');
  });
});

describe('fetchDocWithMedia', () => {
  it('returns image candidates from an HTML page, including ones inside header/nav, and the same doc as fetchDoc', async () => {
    const html = '<html><head><title>Menu</title></head><body><header><img src="/hero.jpg" alt="Hero"></header><p>Our menu</p><img src="menu-1.png"><img src="/logo.png"></body></html>';
    const f = stubFetch({ [`${ORIGIN}/m/menu.html`]: () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }) });
    const got = await fetchDocWithMedia(`${ORIGIN}/m/menu.html`, f);
    expect(got.images).toEqual([
      { url: `${ORIGIN}/hero.jpg`, alt: 'Hero' },
      { url: `${ORIGIN}/m/menu-1.png`, alt: '' },
    ]);
    expect(got.scannedPdf).toBeUndefined();
    expect(got.doc).toEqual(await fetchDoc(`${ORIGIN}/m/menu.html`, f));
  });

  it('keeps fetchDoc output unchanged for existing fixtures', async () => {
    for (const p of ['/about.html', '/guide.pdf']) {
      expect((await fetchDocWithMedia(`${ORIGIN}${p}`, stubFetch())).doc).toEqual(await fetchDoc(`${ORIGIN}${p}`, stubFetch()));
    }
  });

  it('does not flag a PDF with text as scanned', async () => {
    const got = await fetchDocWithMedia(`${ORIGIN}/guide.pdf`, stubFetch());
    expect(got.scannedPdf).toBeUndefined();
    expect(got.images).toEqual([]);
  });

  it('returns the bytes of a PDF with no text as scannedPdf', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    pdf.addPage();
    const bytes = await pdf.save();
    const f = stubFetch({ [`${ORIGIN}/scan.pdf`]: () => new Response(Buffer.from(bytes), { status: 200, headers: { 'content-type': 'application/pdf' } }) });
    const got = await fetchDocWithMedia(`${ORIGIN}/scan.pdf`, f);
    expect(got.doc.text).toBe('');
    expect(got.scannedPdf).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(got.scannedPdf!).equals(Buffer.from(bytes))).toBe(true);
  });
});

/** A whole fake site from a map of path -> body; everything else 404s. */
function siteFetch(pages: Record<string, string>, seen: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    seen.push(url.href);
    const body = url.origin === ORIGIN ? pages[url.pathname + url.search] : undefined;
    if (body === undefined) return new Response('missing', { status: 404 });
    const type = url.pathname.endsWith('.xml') ? 'application/xml' : url.pathname.endsWith('.txt') ? 'text/plain' : 'text/html';
    return new Response(body, { status: 200, headers: { 'content-type': type } });
  }) as typeof fetch;
}
const page = (title: string, body: string) => `<html><head><title>${title}</title></head><body>${body}</body></html>`;
const urlset = (...paths: string[]) => `<urlset>${paths.map((p) => `<url><loc>${ORIGIN}${p}</loc></url>`).join('')}</urlset>`;

describe('crawlSite', () => {
  it('uses a sitemap named by robots.txt, start page first', async () => {
    const f = siteFetch({
      '/robots.txt': 'User-agent: *\nDisallow: /private/\nSitemap: ' + ORIGIN + '/wp-sitemap.xml\nSitemap: https://evil.test/s.xml',
      '/wp-sitemap.xml': urlset('/a.html', '/private/x.html', '/'),
      '/': page('Home', '<p>home</p>'),
      '/a.html': page('A', '<p>a</p>'),
      '/private/x.html': page('X', '<p>x</p>'),
    });
    const r = await crawlSite(`${ORIGIN}/`, { maxPages: 20, fetchFn: f });
    expect(r.via).toBe('sitemap');
    expect(r.docs.map((d) => d.url)).toEqual([`${ORIGIN}/`, `${ORIGIN}/a.html`]);
  });

  it('prefers a sitemap under the start path and keeps only pages under it', async () => {
    const seen: string[] = [];
    const f = siteFetch({
      '/sitemap.xml': urlset('/other/z.html'),
      '/docs/sitemap.xml': urlset('/docs/b.html', '/other/y.html'),
      '/docs/': page('Docs', '<p>docs</p>'),
      '/docs/b.html': page('B', '<p>b</p>'),
      '/other/y.html': page('Y', '<p>y</p>'),
    }, seen);
    const r = await crawlSite(`${ORIGIN}/docs/`, { maxPages: 20, fetchFn: f });
    expect(r.via).toBe('sitemap');
    expect(r.docs.map((d) => d.url)).toEqual([`${ORIGIN}/docs/`, `${ORIGIN}/docs/b.html`]);
    expect(seen).not.toContain(`${ORIGIN}/sitemap.xml`);
  });

  it('follows links (nav included) when there is no usable sitemap, within origin, start path and robots', async () => {
    const seen: string[] = [];
    const f = siteFetch({
      '/robots.txt': 'User-agent: *\nDisallow: /docs/secret',
      '/sitemap.xml': urlset('/elsewhere.html'), // root sitemap with nothing under /docs/
      '/docs/': page('Docs', `<nav><a href="/docs/one/">One</a><a href="two.html#top">Two</a></nav>
        <p>start</p><a href="https://evil.test/docs/x">x</a><a href="/blog/">blog</a><a href="/docs/secret.html">s</a>
        <a href="/docs/style.css">css</a><a href="/docs/pic.png">png</a><a href="mailto:a@b.c">m</a>
        <a href="javascript:alert(1)">j</a><a href="/docs/two.html">dup</a><a href="/docs/guide.pdf">pdf</a>`),
      '/docs/one/': page('One', '<p>one</p><a href="../three.html">three</a>'),
      '/docs/two.html': page('Two', '<p>two</p>'),
      '/docs/three.html': page('Three', '<p>three</p>'),
      '/docs/guide.pdf': 'not really a pdf',
      '/blog/': page('Blog', '<p>blog</p>'),
    }, seen);
    const r = await crawlSite(`${ORIGIN}/docs/`, { maxPages: 20, fetchFn: f });
    expect(r.via).toBe('links');
    expect(r.docs.map((d) => d.url)).toEqual([`${ORIGIN}/docs/`, `${ORIGIN}/docs/one/`, `${ORIGIN}/docs/two.html`, `${ORIGIN}/docs/three.html`]);
    expect(seen.some((u) => u.startsWith('https://evil.test') || u.includes('/blog/') || u.includes('secret') || u.endsWith('.css') || u.endsWith('.png'))).toBe(false);
    expect(r.docs[0]!.text).not.toContain('One'); // nav text still dropped from the page text
  });

  it('stops the link crawl at maxPages', async () => {
    const links = Array.from({ length: 30 }, (_, i) => `<a href="/p${i}.html">${i}</a>`).join('');
    const pages: Record<string, string> = { '/': page('Home', `<p>home</p>${links}`) };
    for (let i = 0; i < 30; i++) pages[`/p${i}.html`] = page(`P${i}`, `<p>${i}</p>`);
    const seen: string[] = [];
    const r = await crawlSite(`${ORIGIN}/`, { maxPages: 5, fetchFn: siteFetch(pages, seen) });
    expect(r.docs).toHaveLength(5);
    expect(seen.filter((u) => /\/p\d+\.html$/.test(u))).toHaveLength(4);
  });

  it('returns no docs when robots.txt disallows the start page', async () => {
    const f = siteFetch({ '/robots.txt': 'User-agent: *\nDisallow: /', '/': page('Home', '<a href="/a.html">a</a>') });
    expect((await crawlSite(`${ORIGIN}/`, { maxPages: 20, fetchFn: f })).docs).toEqual([]);
  });
});

describe('cleanPdfText (Japanese PDFs)', () => {
  it('maps radical look-alikes back to kanji and drops control characters', () => {
    expect(cleanPdfText('精進定⾷ ⼩⻨\u0001')).toBe('精進定食 小麦 ');
  });
  it('leaves ordinary text, full-width punctuation and Latin ligature-free text unchanged', () => {
    expect(cleanPdfText('City bike: $9 per hour（税込）1,300円')).toBe('City bike: $9 per hour（税込）1,300円');
  });
});
