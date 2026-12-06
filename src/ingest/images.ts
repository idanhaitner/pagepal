import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';
import { defaultResolver, guardedFetch, type Resolver } from '../security/ssrf.js';
// Circular with crawl.ts (which imports collectImageCandidates); safe because both are only used at call time.
import { safeGet } from './crawl.js';

export type ImageCandidate = { url: string; alt: string };

// Free pre-filter: formats Claude vision cannot read or that never hold content, and decoration by name.
const SKIP_EXT = /\.(svg|ico|gif)$/i;
const DECORATION = /logo|icon|avatar|sprite|favicon/i;
const LINKED_IMAGE = /\.(jpe?g|png|webp)$/i;
const MIN_DECLARED_PX = 300;
const PIXELS = /^\s*\d+(\.\d+)?(px)?\s*$/;

/** The srcset entry with the largest width (`900w`) or density (`2x`) descriptor. */
function largestSrcset(srcset: string): string | undefined {
  let best: string | undefined;
  let bestSize = -1;
  // Candidates are separated by a comma plus whitespace; a bare comma can be part of a URL (CDN transforms).
  for (const part of srcset.split(/,\s+/)) {
    const [url, desc = '1x'] = part.trim().split(/\s+/);
    const size = parseFloat(desc) || 0;
    if (url && size > bestSize) [best, bestSize] = [url, size];
  }
  return best;
}

function resolve(raw: string, base: string): URL | null {
  try {
    const u = new URL(raw.trim(), base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u;
  } catch {
    return null;
  }
}

/** Image URLs on a page worth sending to vision, after the URL-level pre-filter. De-duplicated, page order. */
export function collectImageCandidates(html: string, pageUrl: string): ImageCandidate[] {
  const $ = cheerio.load(html);
  const raw: { src: string | undefined; alt: string; width?: string; height?: string }[] = [];
  $('img, a[href]').each((_, el) => {
    const $el = $(el);
    if (el.tagName === 'a') {
      const href = $el.attr('href') ?? '';
      if (LINKED_IMAGE.test(href.split(/[?#]/)[0]!)) raw.push({ src: href, alt: $el.text().replace(/\s+/g, ' ').trim() });
      return;
    }
    // Lazy-loaders keep the real image in data-* and a placeholder in src.
    const src = largestSrcset($el.attr('srcset') ?? '') ?? $el.attr('data-src') ?? $el.attr('data-lazy-src') ?? $el.attr('src');
    raw.push({ src, alt: ($el.attr('alt') ?? '').trim(), width: $el.attr('width'), height: $el.attr('height') });
  });

  const seen = new Set<string>();
  const out: ImageCandidate[] = [];
  for (const { src, alt, width, height } of raw) {
    const u = src ? resolve(src, pageUrl) : null;
    if (!u || seen.has(u.href)) continue;
    const file = u.pathname.split('/').pop() ?? '';
    if (SKIP_EXT.test(file) || DECORATION.test(file) || DECORATION.test(alt)) continue;
    // Only plain pixel sizes count; "100%", "20em" or "50vw" say nothing about the real size.
    if ([width, height].some((d) => d !== undefined && PIXELS.test(d) && parseFloat(d) < MIN_DECLARED_PX)) continue;
    seen.add(u.href);
    out.push({ url: u.href, alt });
  }
  return out;
}

export type FetchedImage = { bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' | 'image/webp'; sha256: string };

const MIN_IMAGE_BYTES = 20 * 1024;
const MAX_IMAGE_REDIRECTS = 3;

/**
 * Fetch an image URL found in untrusted HTML. Same-origin images use the plain `fetchFn` (the site itself, which may
 * be a local demo server) with same-origin redirects only. Cross-origin images must be https and go through the SSRF
 * guard, every redirect hop re-vetted. Returns null on every refusal or failure; never logs the URL.
 */
export async function fetchImage(
  url: string,
  opts: { siteOrigin: string; fetchFn?: typeof fetch; resolver?: Resolver },
): Promise<FetchedImage | null> {
  const { fetchFn = fetch, resolver = defaultResolver } = opts;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const sameOrigin = u.origin === new URL(opts.siteOrigin).origin;
    if (!sameOrigin && u.protocol !== 'https:') return null;
    const { body } = sameOrigin
      ? await safeGet(u.href, fetchFn, { maxRedirects: MAX_IMAGE_REDIRECTS })
      : await safeGet(u.href, guardedFetch(fetchFn, resolver), {
          maxRedirects: MAX_IMAGE_REDIRECTS,
          allowHop: (next) => next.protocol === 'https:',
        });
    if (body.byteLength < MIN_IMAGE_BYTES) return null;
    const mime = sniffImageType(body);
    if (!mime) return null;
    return { bytes: body, mime, sha256: createHash('sha256').update(body).digest('hex') };
  } catch {
    return null;
  }
}

/** The real image type by magic number; never trust a Content-Type header or file extension. */
export function sniffImageType(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}
