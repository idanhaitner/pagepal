// Parses the script tag's data attributes. The host page is untrusted input: everything is validated here,
// and nothing returned is ever used as HTML (title and suggestions go through textContent; colours are #rrggbb).

import { pickLang, type Lang } from './i18n.js';

export interface Theme {
  lang: Lang;
  title: string;
  suggest: string[];
  /** 'static' turns the per-page lookup off. */
  staticChips: boolean;
  /** Brand colour and the text colour placed on it (both #rrggbb). */
  acc: string;
  accFg: string;
  /** Accent adjusted to ≥4.5:1 on the light and dark panel backgrounds, for links and focus rings. */
  link: string;
  linkDark: string;
  /** 'page' = use the host page's own font; otherwise a plain family name (validated), or undefined for system-ui. */
  font?: string;
  headingFont?: string;
  /** Raw logo URL (http/https, no credentials). mountWidget also requires the page's or the API's origin. */
  logo?: string;
  corners: Corners;
  position: 'left' | 'right';
}

export type Corners = 'square' | 'soft' | 'round';
/** Plain family names only: no quotes, commas, semicolons or braces can reach CSS. */
export const FONT_NAME = /^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/;

function logoUrl(raw: string | null): string | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(raw.trim());
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return undefined;
    return u.href;
  } catch {
    return undefined;
  }
}

export const DEFAULT_ACCENT = '#1b5fd1';
export const DEFAULT_TITLE = 'Support';
export const LIGHT_BG = '#ffffff';
export const DARK_BG = '#16181c';
const INK = '#0f1115';
const HEX = /^#[0-9a-f]{6}$/i;

export const clean = (s: string): string =>
  s.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();

const rgb = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c: number[]): string => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

function lum(h: string): number {
  const [r, g, b] = rgb(h).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrast(a: string, b: string): number {
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Mix `fg` toward white or black (whichever moves away from `bg`) until it reaches `min` contrast on `bg`. */
export function ensureContrast(fg: string, bg: string, min = 4.5): string {
  const to = lum(bg) < 0.4 ? [255, 255, 255] : [0, 0, 0];
  const from = rgb(fg);
  let out = fg;
  for (let t = 0; t <= 1 && contrast(out, bg) < min; t += 0.05) out = hex(from.map((v, i) => v + (to[i]! - v) * t));
  return out;
}

export function parseConfig(attr: (name: string) => string | null): Theme {
  const title = clean(attr('data-title') ?? '').slice(0, 60) || DEFAULT_TITLE;
  const rawAcc = (attr('data-accent') ?? '').trim();
  const raw = HEX.test(rawAcc) ? rawAcc.toLowerCase() : DEFAULT_ACCENT;
  const accFg = contrast(raw, '#ffffff') >= contrast(raw, INK) ? '#ffffff' : INK;
  const acc = ensureContrast(raw, accFg); // mid-tones that pass with neither are nudged until the text does
  const suggest = (attr('data-suggest') ?? '')
    .split('|')
    .map(clean)
    .filter((q) => q.length > 0 && q.length <= 80)
    .slice(0, 3);
  const nav = typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language];
  const fontAttr = (n: string) => {
    const v = (attr(n) ?? '').trim();
    return v === 'page' || FONT_NAME.test(v) ? v : undefined;
  };
  const font = fontAttr('data-font');
  const headingFont = fontAttr('data-heading-font');
  const logo = logoUrl(attr('data-logo'));
  const c = attr('data-corners');
  const corners: Corners = c === 'square' || c === 'soft' ? c : 'round';
  return {
    lang: pickLang(attr('data-lang'), nav),
    title,
    suggest,
    staticChips: attr('data-suggest-mode') === 'static',
    acc,
    accFg,
    link: ensureContrast(acc, LIGHT_BG),
    linkDark: ensureContrast(acc, DARK_BG),
    ...(font ? { font } : {}),
    ...(headingFont ? { headingFont } : {}),
    ...(logo ? { logo } : {}),
    corners,
    position: attr('data-position') === 'left' ? 'left' : 'right',
  };
}
