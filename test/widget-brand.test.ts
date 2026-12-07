// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { mountWidget } from '../widget/src/widget.js';
import { parseConfig } from '../widget/src/config.js';

const ORIGIN = 'https://shop.example';
const API = 'https://api.example';
const cfg = (o: Record<string, string>) => parseConfig((n) => o[n] ?? null);
const mount = (o: Record<string, string>) => mountWidget({ tenant: 't', api: API, origin: ORIGIN, theme: cfg(o) })!;
const wrapOf = (h: ReturnType<typeof mount>) => h.root.querySelector('.w') as HTMLElement;

describe('brand options: parseConfig', () => {
  it('defaults: round corners, right side, system font, no logo', () => {
    const t = cfg({});
    expect(t.corners).toBe('round');
    expect(t.position).toBe('right');
    expect(t.font).toBeUndefined();
    expect(t.headingFont).toBeUndefined();
    expect(t.logo).toBeUndefined();
  });
  it('font names: plain names and "page" only', () => {
    expect(cfg({ 'data-font': 'Inter' }).font).toBe('Inter');
    expect(cfg({ 'data-font': 'Source Sans 3' }).font).toBe('Source Sans 3');
    expect(cfg({ 'data-font': 'page' }).font).toBe('page');
    expect(cfg({ 'data-heading-font': 'Fraunces' }).headingFont).toBe('Fraunces');
    for (const bad of ['"Inter"', 'Inter;color:red', 'a}b', 'Inter, serif', 'x'.repeat(41), "Comic'", 'url(x)', '-x'])
      expect(cfg({ 'data-font': bad }).font).toBeUndefined();
  });
  it('corners and position are enums', () => {
    expect(cfg({ 'data-corners': 'square' }).corners).toBe('square');
    expect(cfg({ 'data-corners': 'soft' }).corners).toBe('soft');
    expect(cfg({ 'data-corners': '0px' }).corners).toBe('round');
    expect(cfg({ 'data-position': 'left' }).position).toBe('left');
    expect(cfg({ 'data-position': 'top' }).position).toBe('right');
  });
  it('logo: http(s) without credentials only', () => {
    expect(cfg({ 'data-logo': 'https://shop.example/icon.png' }).logo).toBe('https://shop.example/icon.png');
    for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA', 'https://u:p@shop.example/i.png', 'not a url', '//shop.example/i.png'])
      expect(cfg({ 'data-logo': bad }).logo).toBeUndefined();
  });
});

describe('brand options: mounted widget', () => {
  it('sets fonts as CSS variables and corner/position classes', () => {
    const h = mount({ 'data-font': 'Inter', 'data-heading-font': 'Fraunces', 'data-corners': 'square', 'data-position': 'left' });
    const w = wrapOf(h);
    expect(w.style.getPropertyValue('--ff')).toContain('"Inter"');
    expect(w.style.getPropertyValue('--fh')).toContain('"Fraunces"');
    expect(w.classList.contains('square')).toBe(true);
    expect(w.classList.contains('left')).toBe(true);
  });
  it('font "page" makes the widget inherit the page font', () => {
    const h = mount({ 'data-font': 'page' });
    expect(h.host.style.getPropertyValue('font-family')).toBe('inherit');
    expect(wrapOf(h).style.getPropertyValue('--ff')).toBe('inherit');
  });
  it('logo from the page origin or the API origin is shown; from anywhere else it is ignored', () => {
    for (const src of ['https://shop.example/apple-touch-icon.png', 'https://api.example/p/x/logo?t=1']) {
      const h = mount({ 'data-title': 'Shop', 'data-logo': src });
      const img = h.root.querySelector('.av img') as HTMLImageElement | null;
      expect(img?.getAttribute('src')).toBe(src);
      expect(img?.alt).toBe('');
    }
    const h = mount({ 'data-title': 'Shop', 'data-logo': 'https://evil.example/x.png' });
    expect(h.root.querySelector('.av img')).toBeNull();
    expect(h.root.querySelector('.av')?.textContent).toBe('S');
  });
  it('a logo that fails to load falls back to the initial', () => {
    const h = mount({ 'data-title': 'Shop', 'data-logo': 'https://shop.example/missing.png' });
    const img = h.root.querySelector('.av img') as HTMLImageElement;
    img.dispatchEvent(new Event('error'));
    expect(h.root.querySelector('.av img')).toBeNull();
    expect(h.root.querySelector('.av')?.textContent).toBe('S');
  });
});
