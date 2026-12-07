import * as cheerio from 'cheerio';
import { safeGet } from './crawl.js';

/**
 * Read a site's look from its start page and a few of its stylesheets: brand colour, fonts, a square logo icon
 * and the corner style of its buttons. Static only: no JavaScript is run and no AI is called. Everything here is
 * untrusted page content, so every value returned has passed a strict format check (hex colour, plain font name,
 * enum, http(s) URL) and is safe to put in a script-tag attribute or a CSS custom property.
 */

export type Corners = 'square' | 'soft' | 'round';

export type Brand = {
  /** #rrggbb */
  accent?: string;
  /** Plain family name (letters, digits, spaces, hyphens). */
  font?: string;
  /** Plain family name for headings, when the site uses a different one. */
  headingFont?: string;
  /** True when the site loads `font` from Google Fonts (so a page of ours may load the same family there). */
  fontFromGoogle?: boolean;
  /** True when headingFont is loaded from Google Fonts. */
  headingFontFromGoogle?: boolean;
  /** Generic family closest to the site's font, for pages that cannot load it. */
  fontGeneric?: 'sans' | 'serif' | 'mono';
  corners?: Corners;
  /** Square raster icon, http(s). */
  logoUrl?: string;
  /** Where each value came from, for the `npm run brand` report. Never logged. */
  from: Partial<Record<'accent' | 'font' | 'headingFont' | 'corners' | 'logo', string>>;
};

export type BrandLogo = { bytes: Uint8Array; mime: LogoMime };
export type LogoMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/x-icon';

export const MAX_STYLESHEETS = 3;
export const MAX_CSS_BYTES = 512 * 1024;
export const MAX_LOGO_BYTES = 100 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;

const HEX = /^#[0-9a-f]{6}$/;
import { FONT_NAME } from '../tenants/brand.js';
export { FONT_NAME };
const GENERIC_OR_SYSTEM = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded',
  '-apple-system', 'blinkmacsystemfont', 'segoe ui', 'inherit', 'initial', 'unset', 'revert', 'emoji', 'math',
  'apple color emoji', 'segoe ui emoji', 'segoe ui symbol', 'noto color emoji',
]);

// ---------- colours ----------

/** Parse a CSS colour token (#rgb, #rrggbb, #rrggbbaa, rgb()/rgba(), a few names) to #rrggbb, or null. Mostly-transparent colours are null. */
export function parseColor(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    const h = m[1]!;
    if (h.length === 3 || h.length === 4) {
      if (h.length === 4 && parseInt(h[3]! + h[3]!, 16) < 230) return null;
      return '#' + [...h.slice(0, 3)].map((c) => c + c).join('');
    }
    if (h.length === 6) return '#' + h;
    if (h.length === 8) return parseInt(h.slice(6), 16) < 230 ? null : '#' + h.slice(0, 6);
    return null;
  }
  m = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const ch = (v: string) => Math.max(0, Math.min(255, v.endsWith('%') ? (parseFloat(v) * 255) / 100 : parseFloat(v)));
    if (m[4] !== undefined) {
      const a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      if (!(a >= 0.9)) return null;
    }
    const out = '#' + [m[1]!, m[2]!, m[3]!].map((v) => Math.round(ch(v)).toString(16).padStart(2, '0')).join('');
    return HEX.test(out) ? out : null;
  }
  const named: Record<string, string> = { black: '#000000', white: '#ffffff' };
  return named[s] ?? null;
}

function hsl(hex: string): { s: number; l: number } {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { s, l };
}

/** A colour that reads as a brand colour: saturated and neither near-white nor near-black. */
export const isChromatic = (hex: string): boolean => {
  const { s, l } = hsl(hex);
  return s >= 0.25 && l >= 0.12 && l <= 0.88;
};
/** Near-black or deep charcoal: a legitimate brand colour for a button (minimal sites), never white or mid grey. */
const isDarkNeutral = (hex: string): boolean => hsl(hex).l <= 0.22;

// ---------- CSS reading ----------

type Rule = { selector: string; decls: Map<string, string> };

/** A deliberately small CSS reader: flat rules, last declaration wins, nested @media rules read as plain rules. */
export function parseCss(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const selector = m[1]!.replace(/^[\s\S]*;/, '').trim();
    if (!selector || selector.startsWith('@')) continue;
    const decls = new Map<string, string>();
    for (const d of m[2]!.split(';')) {
      const i = d.indexOf(':');
      if (i <= 0) continue;
      const prop = d.slice(0, i).trim();
      const val = d.slice(i + 1).replace(/!important/i, '').trim();
      if (prop && val) decls.set(prop.startsWith('--') ? prop : prop.toLowerCase(), val);
    }
    rules.push({ selector, decls });
  }
  return rules;
}

function resolveVars(value: string, vars: Map<string, string>, depth = 0): string {
  if (depth > 4) return value;
  return value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, (_, name: string, fb?: string) => {
    const v = vars.get(name) ?? fb ?? '';
    return resolveVars(v, vars, depth + 1);
  });
}

const PSEUDO_STATE = /:(hover|focus|focus-visible|focus-within|active|disabled|visited|checked|not)\b|::|\[disabled\]|\[aria-disabled/i;
const BUTTONISH = /(^|[\s,>+~(])button\b|\.[\w-]*(btn|button|cta)[\w-]*|\[class[*^|~]?=["']?[^"'\]]*(btn|button|cta)|\.wp-block-button__link|input\[type=["']?submit/i;
const SECONDARY = /secondary|outline|ghost|link|light|white|tertiary|text|close|toggle|menu|nav|icon|social|cookie|search|disabled|plain|clear|transparent/i;
const PRIMARY = /primary|cta|main|brand|accent|book|buy|signup|sign-up|order|reserve/i;

const firstColor = (v: string): string | null => {
  for (const tok of v.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|\b(black|white)\b/gi) ?? []) {
    const c = parseColor(tok);
    if (c) return c;
  }
  return null;
};

function toPx(v: string): number | null {
  const m = /^(-?[\d.]+)(px|rem|em|%)?$/.exec(v.trim().split(/\s+/)[0] ?? '');
  if (!m) return null;
  const n = parseFloat(m[1]!);
  if (!Number.isFinite(n)) return null;
  if (m[2] === 'rem' || m[2] === 'em') return n * 16;
  if (m[2] === '%') return n >= 25 ? 999 : n; // 50% on a button is a pill or circle
  return n;
}

export const cornersFromPx = (px: number): Corners => (px <= 4 ? 'square' : px <= 12 ? 'soft' : 'round');

function familyList(v: string): string[] {
  return v
    .split(',')
    .map((f) => f.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
}

/** The font-family value inside a `font:` shorthand (everything after the size / line-height). */
function shorthandFamily(v: string): string | null {
  const m = /(?:^|\s)[\d.]+(?:px|rem|em|pt|%)(?:\s*\/\s*[\d.]+(?:px|rem|em|%)?)?\s+(.+)$/.exec(v.trim());
  return m ? m[1]! : null;
}

function pickFamily(stack: string): { name?: string; generic: 'sans' | 'serif' | 'mono' } {
  const fams = familyList(stack);
  const lower = fams.map((f) => f.toLowerCase());
  const generic = lower.includes('monospace') || lower.includes('ui-monospace') ? 'mono' : lower.includes('serif') && !lower.includes('sans-serif') ? 'serif' : 'sans';
  const first = fams[0];
  // A stack that starts with the system font means "no brand font".
  if (!first || GENERIC_OR_SYSTEM.has(first.toLowerCase()) || !FONT_NAME.test(first)) return { generic };
  return { name: first, generic };
}

/** Family names a page loads from Google Fonts (link tags and @import lines). */
export function googleFamilies(urls: string[]): Set<string> {
  const out = new Set<string>();
  for (const raw of urls) {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      continue;
    }
    if (u.hostname !== 'fonts.googleapis.com') continue;
    for (const fam of u.searchParams.getAll('family')) for (const f of fam.split('|')) {
      const name = f.split(':')[0]!.replace(/\+/g, ' ').trim();
      if (FONT_NAME.test(name)) out.add(name.toLowerCase());
    }
  }
  return out;
}

/** Brand values from page CSS alone (inline styles plus fetched stylesheets, in page order). */
export function brandFromCss(
  css: string,
  themeColor?: string | null,
  bodyClasses: string[] = [],
): Omit<Brand, 'logoUrl' | 'fontFromGoogle' | 'headingFontFromGoogle'> {
  const rules = parseCss(css);
  // Selectors that style the whole page: :root, html, body, and the body's own classes (`.site`, `body.site`).
  const pageSel = new Set([':root', 'html', 'body', ...bodyClasses.flatMap((c) => [`.${c}`, `body.${c}`])].map((x) => x.toLowerCase()));
  const isPage = (sel: string) => sel.split(',').some((s) => pageSel.has(s.trim().toLowerCase()));
  const vars = new Map<string, string>();
  for (const r of rules) {
    if (!isPage(r.selector)) continue;
    for (const [k, v] of r.decls) if (k.startsWith('--')) vars.set(k, v);
  }
  const from: Brand['from'] = {};
  const out: Omit<Brand, 'logoUrl' | 'fontFromGoogle' | 'headingFontFromGoogle'> = { from };

  // Button colours and radii, scored: a primary-looking selector counts more, secondary ones are skipped.
  const colorScore = new Map<string, number>();
  const radii: { px: number; score: number }[] = [];
  for (const r of rules) {
    const sel = r.selector;
    if (!BUTTONISH.test(sel) || PSEUDO_STATE.test(sel)) continue;
    const named = sel.match(/[.#[][^\s,>+~]*/g)?.join(' ') ?? '';
    if (SECONDARY.test(named) && !PRIMARY.test(named)) continue;
    const weight = PRIMARY.test(named) ? 3 : 1;
    const bg = r.decls.get('background-color') ?? r.decls.get('background');
    const c = bg ? firstColor(resolveVars(bg, vars)) : null;
    if (c && (isChromatic(c) || isDarkNeutral(c))) colorScore.set(c, (colorScore.get(c) ?? 0) + weight * (isChromatic(c) ? 2 : 1));
    const rad = r.decls.get('border-radius');
    const px = rad ? toPx(resolveVars(rad, vars)) : null;
    if (px !== null && px >= 0) radii.push({ px, score: weight });
  }
  const best = [...colorScore].sort((a, b) => b[1] - a[1])[0];
  if (best) {
    out.accent = best[0];
    from.accent = 'main button colour';
  } else {
    // CSS variables with brand-like names.
    const NAME = /^--[\w-]*(primary|brand|accent)[\w-]*$/i;
    const NOT = /(text|fg|foreground|contrast|on-|hover|active|focus|light|lighter|soft|muted|subtle|bg|background|border|shadow|rgb|hsl|\d{2,3}$)/i;
    for (const [k, v] of vars) {
      if (!NAME.test(k) || NOT.test(k.replace(/^--/, '').replace(/(primary|brand|accent)/i, ''))) continue;
      const c = firstColor(resolveVars(v, vars));
      if (c && isChromatic(c)) {
        out.accent = c;
        from.accent = `CSS variable ${k}`;
        break;
      }
    }
  }
  if (!out.accent && themeColor) {
    const c = parseColor(themeColor);
    if (c && isChromatic(c)) {
      out.accent = c;
      from.accent = 'theme-color meta tag';
    }
  }

  if (radii.length) {
    const top = radii.sort((a, b) => b.score - a.score)[0]!;
    out.corners = cornersFromPx(top.px);
    from.corners = `button border-radius ${top.px >= 999 ? 'pill' : Math.round(top.px) + 'px'}`;
  } else {
    // No buttons: the site's most common corner radius (cards, inputs, menus), leaving out circles and pills (avatars, dots).
    const count = new Map<string, number>();
    for (const r of rules) {
      const rad = r.decls.get('border-radius');
      const px = rad ? toPx(resolveVars(rad, vars)) : null;
      if (px === null || px < 0 || px >= 100) continue;
      const k = cornersFromPx(px);
      count.set(k, (count.get(k) ?? 0) + 1);
    }
    const top = [...count].sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] >= 2) {
      out.corners = top[0] as Corners;
      from.corners = 'most common border-radius';
    }
  }

  // Fonts: body (or html) for text, h1 for headings. Last matching rule wins, like the cascade.
  let bodyStack: string | null = null;
  let headStack: string | null = null;
  for (const r of rules) {
    const sels = r.selector.split(',').map((s) => s.trim().toLowerCase());
    const fam = r.decls.get('font-family') ?? (r.decls.get('font') ? shorthandFamily(resolveVars(r.decls.get('font')!, vars)) : null);
    if (!fam) continue;
    const stack = resolveVars(fam, vars);
    if (isPage(r.selector)) bodyStack = stack;
    if (sels.some((s) => /^(\S+\s+)?h1$/.test(s))) headStack = stack;
  }
  if (bodyStack) {
    const p = pickFamily(bodyStack);
    out.fontGeneric = p.generic;
    if (p.name) {
      out.font = p.name;
      from.font = 'body font-family';
    }
  }
  if (headStack) {
    const p = pickFamily(headStack);
    if (p.name && p.name.toLowerCase() !== out.font?.toLowerCase()) {
      out.headingFont = p.name;
      from.headingFont = 'h1 font-family';
    }
  }
  return out;
}

// ---------- page + fetches ----------

type IconCandidate = { url: string; size: number; source: string };

const isRasterName = (u: string) => !/\.svg(z)?$/i.test(new URL(u).pathname);
const sizeOf = (sizes: string | undefined): number => {
  const m = /(\d+)x(\d+)/i.exec(sizes ?? '');
  return m ? Math.min(Number(m[1]), Number(m[2])) : 0;
};

/** Sniff a logo by magic number; SVG (and everything else) is refused. */
export function sniffLogo(b: Uint8Array): LogoMime | null {
  if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') return 'image/webp';
  if (b.length >= 6 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0 && b[4]! > 0) return 'image/x-icon';
  return null;
}

const httpUrl = (raw: string | undefined, base: string): string | null => {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim(), base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
};

/**
 * Read the brand of the page at `pageUrl` (its HTML already fetched). `fetchFn` must already be SSRF-guarded by the
 * caller for anything that is not the trusted demo server. Stylesheets and the manifest are same-origin only; the
 * logo may be on another https host (CDNs are common). Never throws for fetch errors; never logs URLs.
 */
export async function extractBrand(
  html: string,
  pageUrl: string,
  fetchFn: typeof fetch,
): Promise<{ brand: Brand; logo?: BrandLogo }> {
  const $ = cheerio.load(html);
  const origin = new URL(pageUrl).origin;
  const sameOrigin = (u: string) => new URL(u).origin === origin;

  // CSS in page order: linked stylesheets (first MAX_STYLESHEETS same-origin), then <style> blocks.
  const sheetUrls: string[] = [];
  const fontLinks: string[] = [];
  $('link[rel~="stylesheet"][href]').each((_, el) => {
    const u = httpUrl($(el).attr('href'), pageUrl);
    if (!u) return;
    if (new URL(u).hostname === 'fonts.googleapis.com') fontLinks.push(u);
    else if (sameOrigin(u) && sheetUrls.length < MAX_STYLESHEETS) sheetUrls.push(u);
  });
  $('link[rel~="preload"][as="style"][href], link[rel~="preconnect"][href]').each((_, el) => {
    const u = httpUrl($(el).attr('href'), pageUrl);
    if (u && new URL(u).hostname === 'fonts.googleapis.com') fontLinks.push(u);
  });
  let css = '';
  for (const u of sheetUrls) {
    try {
      const { body } = await safeGet(u, fetchFn);
      if (body.byteLength <= MAX_CSS_BYTES) css += '\n' + Buffer.from(body).toString('utf8');
    } catch {
      /* unreadable stylesheet: skip */
    }
  }
  $('style').each((_, el) => {
    css += '\n' + $(el).text().slice(0, MAX_CSS_BYTES);
  });
  for (const m of css.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)/gi)) {
    const u = httpUrl(m[1], pageUrl);
    if (u) fontLinks.push(u);
  }

  const themeColor = $('meta[name="theme-color"]').first().attr('content') ?? null;
  const bodyClasses = ($('body').attr('class') ?? '').split(/\s+/).filter((c) => /^[\w-]{1,40}$/.test(c)).slice(0, 10);
  const base = brandFromCss(css, themeColor, bodyClasses);
  const brand: Brand = { ...base };
  const google = googleFamilies(fontLinks);
  if (brand.font && google.has(brand.font.toLowerCase())) brand.fontFromGoogle = true;
  if (brand.headingFont && google.has(brand.headingFont.toLowerCase())) brand.headingFontFromGoogle = true;

  // Logo: a square raster icon, biggest first. apple-touch-icon, then manifest icons, then rel=icon.
  const icons: IconCandidate[] = [];
  $('link[rel][href]').each((_, el) => {
    const rel = ($(el).attr('rel') ?? '').toLowerCase().split(/\s+/);
    const u = httpUrl($(el).attr('href'), pageUrl);
    if (!u || !isRasterName(u) || /svg/i.test($(el).attr('type') ?? '')) return;
    if (rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed'))
      icons.push({ url: u, size: sizeOf($(el).attr('sizes')) || 180, source: 'apple-touch-icon' });
    else if (rel.includes('icon')) {
      const size = sizeOf($(el).attr('sizes'));
      if (size >= 64) icons.push({ url: u, size, source: 'site icon' });
    }
  });
  const manifest = httpUrl($('link[rel~="manifest"][href]').first().attr('href'), pageUrl);
  if (manifest && sameOrigin(manifest)) {
    try {
      const { body } = await safeGet(manifest, fetchFn);
      if (body.byteLength <= MAX_MANIFEST_BYTES) {
        const j = JSON.parse(Buffer.from(body).toString('utf8')) as { icons?: { src?: unknown; sizes?: unknown; type?: unknown; purpose?: unknown }[] };
        for (const ic of Array.isArray(j.icons) ? j.icons.slice(0, 20) : []) {
          if (typeof ic.src !== 'string' || (typeof ic.type === 'string' && /svg/i.test(ic.type))) continue;
          if (typeof ic.purpose === 'string' && /monochrome/i.test(ic.purpose)) continue;
          const u = httpUrl(ic.src, manifest);
          const size = sizeOf(typeof ic.sizes === 'string' ? ic.sizes : '');
          if (u && isRasterName(u) && size >= 96) icons.push({ url: u, size, source: 'web app manifest icon' });
        }
      }
    } catch {
      /* no manifest */
    }
  }
  if (icons.length === 0) icons.push({ url: `${origin}/apple-touch-icon.png`, size: 180, source: 'apple-touch-icon (default path)' });
  // Prefer sizes near 180 (big enough for 2x screens, small enough to stay under the byte cap).
  icons.sort((a, b) => Math.abs(Math.min(a.size, 512) - 180) - Math.abs(Math.min(b.size, 512) - 180));

  let logo: BrandLogo | undefined;
  const tried = new Set<string>();
  for (const ic of icons) {
    if (tried.has(ic.url) || tried.size >= 3) continue;
    tried.add(ic.url);
    const cross = !sameOrigin(ic.url);
    if (cross && !ic.url.startsWith('https:')) continue;
    try {
      const { body } = await safeGet(ic.url, fetchFn, {
        maxRedirects: 3,
        allowHop: (next) => (cross ? next.protocol === 'https:' : next.origin === origin),
      });
      if (body.byteLength === 0 || body.byteLength > MAX_LOGO_BYTES) continue;
      const mime = sniffLogo(body);
      if (!mime) continue;
      logo = { bytes: new Uint8Array(body), mime };
      brand.logoUrl = ic.url;
      brand.from.logo = ic.source;
      break;
    } catch {
      /* try the next */
    }
  }
  return logo ? { brand, logo } : { brand };
}

/** The script-tag attributes this brand maps to (values already validated). `logoUrl` is the URL the widget should load. */
export function brandAttributes(brand: Brand, logoUrl?: string): Record<string, string> {
  const a: Record<string, string> = {};
  if (brand.accent) a['data-accent'] = brand.accent;
  if (brand.font) a['data-font'] = brand.font;
  if (brand.headingFont) a['data-heading-font'] = brand.headingFont;
  if (brand.corners) a['data-corners'] = brand.corners;
  if (logoUrl) a['data-logo'] = logoUrl;
  return a;
}
