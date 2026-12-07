import { describe, expect, it } from 'vitest';
import { brandAttributes, brandFromCss, cornersFromPx, extractBrand, googleFamilies, MAX_LOGO_BYTES, parseColor, sniffLogo } from '../src/ingest/brand.js';
import { cleanBrand } from '../src/tenants/brand.js';
import { demoFetch } from './brandFetch.js';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(200).fill(1)]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

/** A fake site: path -> body. Everything else is 404. Records every URL fetched. */
function site(files: Record<string, string | Uint8Array>) {
  const seen: string[] = [];
  const fetchFn: typeof fetch = async (input) => {
    const u = String(input instanceof Request ? input.url : input);
    seen.push(u);
    const body = files[u];
    return body === undefined ? new Response('no', { status: 404 }) : new Response(body as BodyInit, { status: 200 });
  };
  return { fetchFn, seen };
}

describe('parseColor', () => {
  it('reads hex, short hex and rgb(a); drops transparent and junk', () => {
    expect(parseColor('#0B6E6E')).toBe('#0b6e6e');
    expect(parseColor('#abc')).toBe('#aabbcc');
    expect(parseColor('rgb(11, 110, 110)')).toBe('#0b6e6e');
    expect(parseColor('rgb(11 110 110 / 1)')).toBe('#0b6e6e');
    expect(parseColor('rgba(11,110,110,.3)')).toBeNull();
    expect(parseColor('#0b6e6e33')).toBeNull();
    for (const bad of ['red;}', 'url(x)', 'expression(alert(1))', '#12', 'var(--x)']) expect(parseColor(bad)).toBeNull();
  });
});

describe('brandFromCss', () => {
  it('prefers the primary button colour over other buttons, variables and theme-color', () => {
    const css = `:root{--brand:#ff0000}
      .btn{background:#888888;border-radius:6px}
      .btn-secondary{background:#00aa00}
      .btn-primary{background-color:#5b3fd6}
      .btn-primary:hover{background:#000000}`;
    const b = brandFromCss(css, '#123456');
    expect(b.accent).toBe('#5b3fd6');
    expect(b.corners).toBe('soft');
  });
  it('resolves var() in button backgrounds, with fallbacks', () => {
    expect(brandFromCss(':root{--teal:#0b6e6e}.tw-btn--primary{background:var(--teal)}').accent).toBe('#0b6e6e');
    expect(brandFromCss('.cta{background:var(--missing, #c0392b)}').accent).toBe('#c0392b');
  });
  it('skips white and grey buttons; keeps a near-black one when that is all there is', () => {
    expect(brandFromCss('button{background:#ffffff}.btn{background:#9a9a9a}').accent).toBeUndefined();
    expect(brandFromCss('button{background:#111111}').accent).toBe('#111111');
  });
  it('falls back to a brand-named variable, then theme-color (if it is a real colour)', () => {
    expect(brandFromCss(':root{--color-primary:#e07a5f;--primary-light:#ffeeee;--text-primary:#222}').accent).toBe('#e07a5f');
    expect(brandFromCss('', '#9b2f22').accent).toBe('#9b2f22');
    expect(brandFromCss('', '#ffffff').accent).toBeUndefined();
  });
  it('reads body and heading fonts, skipping system stacks', () => {
    const b = brandFromCss('body{font-family:"Figtree", sans-serif} h1, h2{font-family:\'Young Serif\', Georgia, serif}');
    expect(b.font).toBe('Figtree');
    expect(b.headingFont).toBe('Young Serif');
    expect(brandFromCss('body{font:15px/1.5 system-ui,-apple-system,sans-serif}').font).toBeUndefined();
    expect(brandFromCss('body{font:16px/1.6 Inter, sans-serif}').font).toBe('Inter');
    expect(brandFromCss('.site{font-family:Lora,serif}', null, ['site'])).toMatchObject({ font: 'Lora', fontGeneric: 'serif' });
  });
  it('hostile font names never come out as anything but a plain name', () => {
    for (const f of ['"x;}*{color:red"', '"a\\"b"', 'url(evil)', '"' + 'x'.repeat(50) + '"', '"a,b"', "'</style><script>'"]) {
      const font = brandFromCss(`body{font-family:${f}, sans-serif}`).font;
      if (font !== undefined) expect(font).toMatch(/^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/);
    }
    expect(brandFromCss('body{font-family:url(evil), sans-serif}').font).toBeUndefined();
  });
  it('buckets corners', () => {
    expect(cornersFromPx(0)).toBe('square');
    expect(cornersFromPx(3)).toBe('square');
    expect(cornersFromPx(8)).toBe('soft');
    expect(cornersFromPx(999)).toBe('round');
    expect(brandFromCss('.button{border-radius:50%}').corners).toBe('round');
    expect(brandFromCss('.button{border-radius:.25rem}').corners).toBe('square');
  });
  it('ignores rules inside @media blocks only as plain rules (no crash on nesting)', () => {
    expect(brandFromCss('@media (min-width:600px){.btn-primary{background:#0b6e6e}}').accent).toBe('#0b6e6e');
  });
});

describe('googleFamilies', () => {
  it('reads css and css2 family params', () => {
    const f = googleFamilies([
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=Young+Serif&display=swap',
      'https://fonts.googleapis.com/css?family=Lora|Open+Sans:400',
      'https://evil.example/css2?family=Nope',
    ]);
    expect([...f].sort()).toEqual(['inter', 'lora', 'open sans', 'young serif']);
  });
});

describe('sniffLogo', () => {
  it('accepts PNG, JPEG, WebP, ICO and refuses SVG and HTML', () => {
    expect(sniffLogo(PNG)).toBe('image/png');
    expect(sniffLogo(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffLogo(new Uint8Array([0, 0, 1, 0, 1, 0]))).toBe('image/x-icon');
    expect(sniffLogo(SVG)).toBeNull();
    expect(sniffLogo(new TextEncoder().encode('<!doctype html>'))).toBeNull();
  });
});

describe('extractBrand', () => {
  const page = 'https://shop.example/';
  it('reads same-origin stylesheets, Google Fonts and the apple-touch-icon', async () => {
    const html = `<html><head>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400&display=swap">
      <link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="https://cdn.other.example/b.css">
      <link rel="apple-touch-icon" href="/apple.png"><link rel="icon" href="/icon.svg" type="image/svg+xml">
      </head><body></body></html>`;
    const { fetchFn, seen } = site({ 'https://shop.example/a.css': 'body{font-family:Inter,sans-serif}.btn-primary{background:#c0392b;border-radius:0}', 'https://shop.example/apple.png': PNG });
    const { brand, logo } = await extractBrand(html, page, fetchFn);
    expect(brand).toMatchObject({ accent: '#c0392b', font: 'Inter', fontFromGoogle: true, corners: 'square', logoUrl: 'https://shop.example/apple.png' });
    expect(logo?.mime).toBe('image/png');
    expect(seen).not.toContain('https://cdn.other.example/b.css'); // stylesheets are same-origin only
    expect(seen).not.toContain('https://shop.example/icon.svg'); // SVG never fetched
  });
  it('refuses an SVG served as a .png, an oversized logo, and non-http icon URLs', async () => {
    const html = `<link rel="apple-touch-icon" href="javascript:alert(1)"><link rel="apple-touch-icon" sizes="152x152" href="/fake.png"><link rel="icon" sizes="192x192" href="/big.png">`;
    const { fetchFn } = site({ 'https://shop.example/fake.png': SVG, 'https://shop.example/big.png': new Uint8Array(MAX_LOGO_BYTES + 1).fill(1) });
    const { brand, logo } = await extractBrand(html, page, fetchFn);
    expect(logo).toBeUndefined();
    expect(brand.logoUrl).toBeUndefined();
  });
  it('a cross-origin logo must be https', async () => {
    const { fetchFn, seen } = site({ 'http://cdn.example/a.png': PNG });
    const { logo } = await extractBrand('<link rel="apple-touch-icon" href="http://cdn.example/a.png">', page, fetchFn);
    expect(logo).toBeUndefined();
    expect(seen).not.toContain('http://cdn.example/a.png');
  });
  it('reads manifest icons (not monochrome, not SVG)', async () => {
    const manifest = JSON.stringify({ icons: [{ src: '/m.svg', sizes: '512x512', type: 'image/svg+xml' }, { src: '/mono.png', sizes: '192x192', purpose: 'monochrome' }, { src: '/i192.png', sizes: '192x192' }] });
    const { fetchFn } = site({ 'https://shop.example/site.webmanifest': manifest, 'https://shop.example/i192.png': PNG, 'https://shop.example/mono.png': PNG });
    const { brand } = await extractBrand('<link rel="manifest" href="/site.webmanifest">', page, fetchFn);
    expect(brand.logoUrl).toBe('https://shop.example/i192.png');
  });
  it('fetches at most 3 stylesheets', async () => {
    const links = Array.from({ length: 6 }, (_, i) => `<link rel="stylesheet" href="/s${i}.css">`).join('');
    const { fetchFn, seen } = site({});
    await extractBrand(links, page, fetchFn);
    expect(seen.filter((u) => u.endsWith('.css'))).toHaveLength(3);
  });
});

describe('our three fictional demo sites', () => {
  const run = async (id: string) => {
    const url = `http://localhost:8787/sites/${id}/`;
    return (await extractBrand(await (await demoFetch(url)).text(), url, demoFetch)).brand;
  };
  it('bike hire: teal pill buttons, Figtree with Young Serif headings', async () => {
    expect(await run('bike-hire')).toMatchObject({ accent: '#0b6e6e', corners: 'round', font: 'Figtree', headingFont: 'Young Serif' });
  });
  it('Pagestack: violet accent, Schibsted Grotesk', async () => {
    expect(await run('pagestack')).toMatchObject({ accent: '#5b3fd6', font: 'Schibsted Grotesk' });
  });
  it('Kirihama: vermilion accent, a Mincho serif', async () => {
    expect(await run('kirihama')).toMatchObject({ accent: '#9b2f22', fontGeneric: 'serif' });
  });
});

describe('brandAttributes and cleanBrand', () => {
  it('maps a brand to script attributes', () => {
    expect(brandAttributes({ accent: '#0b6e6e', font: 'Figtree', corners: 'soft', from: {} }, 'https://shop.example/a.png')).toEqual({
      'data-accent': '#0b6e6e', 'data-font': 'Figtree', 'data-corners': 'soft', 'data-logo': 'https://shop.example/a.png',
    });
  });
  it('cleanBrand drops anything invalid instead of throwing', () => {
    expect(cleanBrand({ accent: 'red', font: 'x;}', corners: 'blob', fontGeneric: 'comic', hasLogo: 'yes', fontFromGoogle: true })).toEqual({});
    expect(cleanBrand('nope')).toEqual({});
    expect(cleanBrand({ accent: '#0b6e6e', font: 'Inter', fontFromGoogle: true, corners: 'soft', hasLogo: true })).toEqual({ accent: '#0b6e6e', font: 'Inter', fontFromGoogle: true, corners: 'soft', hasLogo: true });
  });
});
