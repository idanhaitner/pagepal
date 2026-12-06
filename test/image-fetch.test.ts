import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fetchImage } from '../src/ingest/images.js';
import type { Resolver } from '../src/security/ssrf.js';

const SITE = 'http://localhost:4000';

function jpeg(size: number): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(size).fill(7);
  b.set([0xff, 0xd8, 0xff]);
  return b;
}

const resolver: Resolver = async (host) => {
  if (host === 'cdn.test') return ['93.184.216.34'];
  if (host === 'evil.test') return ['10.0.0.5'];
  throw new Error('unknown host');
};

/** Stub fetch serving fixed responses by URL and recording every call. */
function stub(routes: Record<string, () => Response>) {
  const calls: string[] = [];
  const fn = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const r = routes[url];
    return r ? r() : new Response('missing', { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}

const ok = (bytes: Uint8Array<ArrayBuffer>, type = 'image/jpeg') => () => new Response(bytes, { headers: { 'content-type': type } });

describe('fetchImage', () => {
  it('fetches a same-origin http image with the plain fetchFn', async () => {
    const { fn, calls } = stub({ [`${SITE}/m.jpg`]: ok(jpeg(30_000)) });
    const got = await fetchImage(`${SITE}/m.jpg`, { siteOrigin: SITE, fetchFn: fn, resolver });
    expect(got?.mime).toBe('image/jpeg');
    expect(calls).toEqual([`${SITE}/m.jpg`]);
  });

  it('fetches a cross-origin https image that resolves to a public address', async () => {
    const { fn } = stub({ 'https://cdn.test/a.jpg': ok(jpeg(30_000)) });
    const got = await fetchImage('https://cdn.test/a.jpg', { siteOrigin: SITE, fetchFn: fn, resolver });
    expect(got?.mime).toBe('image/jpeg');
  });

  it('refuses a cross-origin host resolving to a private address without fetching', async () => {
    const { fn, calls } = stub({ 'https://evil.test/a.jpg': ok(jpeg(30_000)) });
    expect(await fetchImage('https://evil.test/a.jpg', { siteOrigin: SITE, fetchFn: fn, resolver })).toBeNull();
    expect(calls).toEqual([]);
  });

  it('refuses cross-origin plain http', async () => {
    const { fn, calls } = stub({ 'http://cdn.test/a.jpg': ok(jpeg(30_000)) });
    expect(await fetchImage('http://cdn.test/a.jpg', { siteOrigin: SITE, fetchFn: fn, resolver })).toBeNull();
    expect(calls).toEqual([]);
  });

  it('refuses non-http schemes', async () => {
    const { fn } = stub({});
    expect(await fetchImage('file:///etc/passwd', { siteOrigin: SITE, fetchFn: fn, resolver })).toBeNull();
  });

  it('refuses a redirect from a public host to a private-resolving host', async () => {
    const { fn, calls } = stub({
      'https://cdn.test/a.jpg': () => new Response(null, { status: 302, headers: { location: 'https://evil.test/a.jpg' } }),
      'https://evil.test/a.jpg': ok(jpeg(30_000)),
    });
    expect(await fetchImage('https://cdn.test/a.jpg', { siteOrigin: SITE, fetchFn: fn, resolver })).toBeNull();
    expect(calls).toEqual(['https://cdn.test/a.jpg']);
  });

  it('refuses a cross-origin redirect to plain http', async () => {
    const { fn, calls } = stub({
      'https://cdn.test/a.jpg': () => new Response(null, { status: 302, headers: { location: 'http://cdn.test/b.jpg' } }),
      'http://cdn.test/b.jpg': ok(jpeg(30_000)),
    });
    expect(await fetchImage('https://cdn.test/a.jpg', { siteOrigin: SITE, fetchFn: fn, resolver })).toBeNull();
    expect(calls).toEqual(['https://cdn.test/a.jpg']);
  });

  it('refuses a same-origin image redirecting off-origin', async () => {
    const { fn, calls } = stub({
      [`${SITE}/m.jpg`]: () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:9/x.jpg' } }),
    });
    expect(await fetchImage(`${SITE}/m.jpg`, { siteOrigin: SITE, fetchFn: fn, resolver })).toBeNull();
    expect(calls).toEqual([`${SITE}/m.jpg`]);
  });

  it('refuses more than 3 redirect hops', async () => {
    const hop = (n: number) => () => new Response(null, { status: 302, headers: { location: `https://cdn.test/${n}.jpg` } });
    const { fn } = stub({
      'https://cdn.test/0.jpg': hop(1),
      'https://cdn.test/1.jpg': hop(2),
      'https://cdn.test/2.jpg': hop(3),
      'https://cdn.test/3.jpg': hop(4),
      'https://cdn.test/4.jpg': ok(jpeg(30_000)),
    });
    expect(await fetchImage('https://cdn.test/0.jpg', { siteOrigin: SITE, fetchFn: fn, resolver })).toBeNull();
    // Exactly 3 hops still works.
    expect(await fetchImage('https://cdn.test/1.jpg', { siteOrigin: SITE, fetchFn: fn, resolver })).not.toBeNull();
  });

  it('refuses non-2xx, under 20 KB, non-image bytes, and over 5 MB (streamed or declared)', async () => {
    const html = new TextEncoder().encode('<html>' + 'x'.repeat(30_000) + '</html>');
    const { fn } = stub({
      [`${SITE}/404.jpg`]: () => new Response(jpeg(30_000), { status: 404 }),
      [`${SITE}/small.jpg`]: ok(jpeg(10_000)),
      [`${SITE}/html.jpg`]: ok(html),
      [`${SITE}/big.jpg`]: ok(jpeg(6 * 1024 * 1024)),
      [`${SITE}/declared.jpg`]: () => new Response(jpeg(30_000), { headers: { 'content-length': String(6 * 1024 * 1024) } }),
    });
    for (const p of ['404', 'small', 'html', 'big', 'declared']) {
      expect(await fetchImage(`${SITE}/${p}.jpg`, { siteOrigin: SITE, fetchFn: fn, resolver }), p).toBeNull();
    }
  });

  it('returns null when the fetch itself throws (timeout, network error)', async () => {
    const fn = (async () => {
      throw new DOMException('timed out', 'TimeoutError');
    }) as typeof fetch;
    expect(await fetchImage(`${SITE}/m.jpg`, { siteOrigin: SITE, fetchFn: fn, resolver })).toBeNull();
  });

  it('returns bytes, mime and a hex sha256 for a valid 30 KB JPEG', async () => {
    const bytes = jpeg(30_000);
    const { fn } = stub({ 'https://cdn.test/a.jpg': ok(bytes, 'application/octet-stream') });
    const got = await fetchImage('https://cdn.test/a.jpg', { siteOrigin: SITE, fetchFn: fn, resolver });
    expect(got).not.toBeNull();
    expect(got!.mime).toBe('image/jpeg');
    expect(got!.bytes.byteLength).toBe(30_000);
    expect(got!.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
  });
});
