import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverUrls, fetchDoc, MAX_PAGES_PROSPECT, MAX_PAGES_TENANT } from '../src/ingest/crawl.js';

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
