import { describe, expect, it } from 'vitest';
import { collectImageCandidates, sniffImageType } from '../src/ingest/images.js';

const PAGE = 'https://example.test/menu/index.html';

describe('collectImageCandidates', () => {
  const html = `<html><body>
    <img src="/m.jpg" alt="Lunch menu">
    <img src="a.jpg" srcset="a.jpg 300w, b.jpg 900w" alt="Dinner">
    <img src="placeholder.png" data-src="/lazy.webp">
    <img data-lazy-src="/lazy2.jpeg">
    <a href="menu.png">Drinks menu</a>
    <a href="/about.html">About</a>
    <img src="data:image/png;base64,iVBORw0KGgo=">
    <img src="/img/logo.png">
    <img src="/img/photo.jpg" alt="Site icon">
    <img src="/small.jpg" width="120">
    <img src="/short.jpg" height="80" width="900">
    <img src="/x.svg"><img src="/x.gif"><img src="/fav.ico">
    <img src="/m.jpg" alt="dup">
    <img src="ftp://example.test/f.jpg">
  </body></html>`;

  const got = collectImageCandidates(html, PAGE);
  const urls = got.map((c) => c.url);

  it('reads src, largest srcset entry, data-src, data-lazy-src and linked images, resolved', () => {
    expect(urls).toEqual([
      'https://example.test/m.jpg',
      'https://example.test/menu/b.jpg',
      'https://example.test/lazy.webp',
      'https://example.test/lazy2.jpeg',
      'https://example.test/menu/menu.png',
    ]);
  });

  it('keeps alt text (link text for anchors)', () => {
    expect(got[0]).toEqual({ url: 'https://example.test/m.jpg', alt: 'Lunch menu' });
    expect(got[4]!.alt).toBe('Drinks menu');
  });

  it('drops data: URIs, logos/icons, small declared sizes, svg/gif/ico and duplicates', () => {
    for (const bad of ['logo.png', 'photo.jpg', 'small.jpg', 'short.jpg', '.svg', '.gif', '.ico', 'data:', 'ftp:', 'a.jpg']) {
      expect(urls.some((u) => u.includes(bad))).toBe(false);
    }
    expect(urls.filter((u) => u.endsWith('/m.jpg'))).toHaveLength(1);
  });

  it('keeps images whose declared size is not in pixels', () => {
    const got = collectImageCandidates('<img src="/r1.jpg" width="100%"><img src="/r2.jpg" height="20em"><img src="/r3.jpg" width="120px">', PAGE);
    expect(got.map((c) => c.url)).toEqual(['https://example.test/r1.jpg', 'https://example.test/r2.jpg']);
  });

  it('keeps commas inside srcset URLs', () => {
    const html = '<img srcset="https://cdn.test/w_800,c_fill/x.jpg 800w, https://cdn.test/w_400,c_fill/x.jpg 400w">';
    expect(collectImageCandidates(html, PAGE).map((c) => c.url)).toEqual(['https://cdn.test/w_800,c_fill/x.jpg']);
  });

  it('reads picture sources and data-srcset', () => {
    const html = '<picture><source srcset="/p-small.webp 300w, /p-big.webp 900w"><img src="/p.jpg"></picture><img data-srcset="/d-1.jpg 400w, /d-2.jpg 800w">';
    expect(collectImageCandidates(html, PAGE).map((c) => c.url)).toEqual(['https://example.test/p-big.webp', 'https://example.test/p.jpg', 'https://example.test/d-2.jpg']);
  });

  it('resolves protocol-relative srcset URLs', () => {
    expect(collectImageCandidates('<img srcset="//cdn.test/a.jpg 300w">', PAGE).map((c) => c.url)).toEqual(['https://cdn.test/a.jpg']);
  });

  it('ignores empty or malformed srcset entries', () => {
    const html = '<img src="/fallback.jpg" srcset=" , , big.jpg 900w, ,"><img src="/only.jpg" srcset=" , ">';
    expect(collectImageCandidates(html, PAGE).map((c) => c.url)).toEqual(['https://example.test/menu/big.jpg', 'https://example.test/only.jpg']);
  });

  it('returns [] for html without images', () => {
    expect(collectImageCandidates('<p>hi</p>', PAGE)).toEqual([]);
  });
});

describe('sniffImageType', () => {
  it('detects jpeg, png and webp by magic number', () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg');
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffImageType(new Uint8Array([...Buffer.from('RIFF'), 1, 2, 3, 4, ...Buffer.from('WEBPVP8 ')]))).toBe('image/webp');
  });

  it('returns null for anything else', () => {
    expect(sniffImageType(new TextEncoder().encode('<html><body></body></html>'))).toBeNull();
    expect(sniffImageType(new Uint8Array([...Buffer.from('RIFF'), 1, 2, 3, 4, ...Buffer.from('WAVE')]))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});
