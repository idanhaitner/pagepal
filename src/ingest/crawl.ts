import * as cheerio from 'cheerio';
import { extractText, getDocumentProxy } from 'unpdf';
import { collectImageCandidates, type ImageCandidate } from './images.js';

export type Doc = { url: string; title: string; text: string };

export const MAX_PAGES_TENANT = 200;
export const MAX_PAGES_PROSPECT = 20;

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;
const MAX_CHILD_SITEMAPS = 20;

/**
 * Fetch with timeout, size guard and manual redirects (same-origin only unless `allowHop` says otherwise).
 * Never executes content.
 */
export async function safeGet(
  url: string,
  fetchFn: typeof fetch,
  opts: { maxRedirects?: number; allowHop?: (next: URL) => boolean } = {},
): Promise<{ res: Response; body: Uint8Array; finalUrl: string }> {
  const origin = new URL(url).origin;
  const { maxRedirects = MAX_REDIRECTS, allowHop = (next: URL) => next.origin === origin } = opts;
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetchFn(current, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      const next = new URL(res.headers.get('location')!, current);
      if (!allowHop(next)) throw new Error(`Refusing redirect (${res.status}) from ${current}`);
      current = next.href;
      continue;
    }
    if (res.status < 200 || res.status >= 300) throw new Error(`Fetch failed with status ${res.status} for ${current}`);
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > MAX_BYTES) throw new Error(`Response too large (${declared} bytes) for ${current}`);
    return { res, body: await readCapped(res, current), finalUrl: current };
  }
  throw new Error(`Too many redirects for ${url}`);
}

async function readCapped(res: Response, url: string): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error(`Response too large (>${MAX_BYTES} bytes) for ${url}`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function normalise(raw: string, base?: string): string | null {
  try {
    const u = new URL(raw.trim(), base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

/**
 * Disallow prefixes from the `User-agent: *` group, plus every `Sitemap:` line (those apply to all
 * agents). Missing/errored robots means allow all, no sitemaps.
 */
async function loadRobots(origin: string, fetchFn: typeof fetch): Promise<{ disallows: string[]; sitemaps: string[] }> {
  const sitemaps: string[] = [];
  try {
    const { body } = await safeGet(`${origin}/robots.txt`, fetchFn);
    const out: string[] = [];
    let inStar = false;
    let prevWasAgent = false;
    for (const rawLine of Buffer.from(body).toString('utf8').split(/\r?\n/)) {
      const line = rawLine.replace(/#.*/, '').trim();
      const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
      if (!m) continue;
      const key = m[1]!.toLowerCase();
      const val = m[2]!.trim();
      if (key === 'user-agent') {
        inStar = prevWasAgent ? inStar || val === '*' : val === '*';
        prevWasAgent = true;
        continue;
      }
      prevWasAgent = false;
      if (key === 'sitemap' && val) sitemaps.push(val);
      else if (inStar && key === 'disallow' && val) out.push(val);
    }
    return { disallows: out, sitemaps };
  } catch {
    return { disallows: [], sitemaps };
  }
}

function locs(xml: string, parent: 'url' | 'sitemap'): string[] {
  const $ = cheerio.load(xml, { xml: true });
  return $(parent).children('loc').map((_, el) => $(el).text()).get();
}

/** Page URLs listed in a sitemap or (same-origin children of) a sitemap index. Throws if unreadable. */
async function sitemapLocs(sitemapUrl: string, origin: string, fetchFn: typeof fetch): Promise<string[]> {
  const { body } = await safeGet(sitemapUrl, fetchFn);
  const xml = Buffer.from(body).toString('utf8');
  if (!/<sitemapindex[\s>]/i.test(xml)) return locs(xml, 'url');
  const out: string[] = [];
  const children = locs(xml, 'sitemap')
    .map((l) => normalise(l))
    .filter((l): l is string => !!l && new URL(l).origin === origin)
    .slice(0, MAX_CHILD_SITEMAPS);
  for (const child of children) {
    try {
      const r = await safeGet(child, fetchFn);
      out.push(...locs(Buffer.from(r.body).toString('utf8'), 'url'));
    } catch {
      // skip unreadable child sitemap
    }
  }
  return out;
}

export async function discoverUrls(
  src: { sitemapUrl?: string; urls?: string[] },
  opts: { maxPages: number; fetchFn?: typeof fetch },
): Promise<string[]> {
  const fetchFn = opts.fetchFn ?? fetch;
  const first = src.sitemapUrl ?? src.urls?.[0];
  const base = first ? normalise(first) : null;
  if (!base) return [];
  const origin = new URL(base).origin;

  const candidates: string[] = [];
  if (src.sitemapUrl) candidates.push(...(await sitemapLocs(src.sitemapUrl, origin, fetchFn)));
  candidates.push(...(src.urls ?? []));

  const { disallows } = await loadRobots(origin, fetchFn);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of candidates) {
    const n = normalise(c);
    if (!n || seen.has(n)) continue;
    const u = new URL(n);
    if (u.origin !== origin) continue;
    if (disallows.some((d) => (u.pathname + u.search).startsWith(d))) continue;
    seen.add(n);
    out.push(n);
    if (out.length >= opts.maxPages) break;
  }
  return out;
}

const BLOCKS =
  'p, div, section, article, aside, main, h1, h2, h3, h4, h5, h6, ul, ol, li, dl, dt, dd, table, thead, tbody, tfoot, tr, td, th, blockquote, pre, figure, figcaption, address, details, summary, hr';

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** CJK Radicals Supplement look-alikes some Japanese fonts map to (Kangxi radicals are handled by NFKC). */
const RADICAL_SUPPLEMENT: Record<string, string> = {
  '⻨': '麦', '⻑': '長', '⻘': '青', '⻝': '食', '⻩': '黄', '⻤': '鬼', '⻄': '西', '⻆': '角',
};

/**
 * PDF text from Japanese fonts often maps kanji to look-alike radical code points (食 as U+2FB7, 麦 as U+2EE8),
 * so "定食" would never match the page text or a visitor's search. Map them back; drop stray control characters.
 */
export const cleanPdfText = (text: string): string =>
  text
    .replace(/[⼀-⿟]/g, (c) => c.normalize('NFKC'))
    .replace(/[⺀-⻿]/g, (c) => RADICAL_SUPPLEMENT[c] ?? c)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');

export type FetchedDoc = { doc: Doc; images: ImageCandidate[]; scannedPdf?: Uint8Array };

// A PDF with less extracted text than this per page is treated as scanned (image-only).
const SCANNED_PDF_CHARS_PER_PAGE = 30;

export async function fetchDoc(url: string, fetchFn: typeof fetch = fetch): Promise<Doc> {
  return (await fetchDocWithMedia(url, fetchFn)).doc;
}

/** A page's Doc plus its image candidates, and the PDF bytes when the PDF looks scanned. */
export async function fetchDocWithMedia(url: string, fetchFn: typeof fetch = fetch): Promise<FetchedDoc> {
  const { links: _links, ...fetched } = await fetchPage(url, fetchFn);
  return fetched;
}

/** A page's Doc, image candidates, scanned-PDF bytes, and the http(s) links in it (nav included), resolved against the final URL. */
async function fetchPage(url: string, fetchFn: typeof fetch): Promise<FetchedDoc & { links: string[] }> {
  const { res, body, finalUrl } = await safeGet(url, fetchFn);
  const type = (res.headers.get('content-type') ?? '').toLowerCase();
  const isPdf = type.includes('application/pdf') || new URL(url).pathname.toLowerCase().endsWith('.pdf');

  if (isPdf) {
    const pdf = await getDocumentProxy(new Uint8Array(body));
    const { text } = await extractText(pdf, { mergePages: true });
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || url);
    const clean = collapse(cleanPdfText(text));
    const scanned = clean.length < SCANNED_PDF_CHARS_PER_PAGE * pdf.numPages;
    return { doc: { url, title: name, text: clean }, images: [], links: [], ...(scanned ? { scannedPdf: new Uint8Array(body) } : {}) };
  }

  const html = Buffer.from(body).toString('utf8');
  // Images come from the whole document, before nav/header/footer are stripped for text.
  const images = collectImageCandidates(html, finalUrl);
  const $ = cheerio.load(html);
  const title = collapse($('title').first().text());
  const links = $('a[href]')
    .map((_, el) => normalise($(el).attr('href') ?? '', finalUrl))
    .get()
    .filter((l): l is string => !!l);
  $('script, style, nav, footer, header, form').remove();
  // Block boundaries and <br> must not glue neighbouring text together.
  $('br').replaceWith(' ');
  $(BLOCKS).append(' ').prepend(' ');
  return { doc: { url, title, text: collapse($('body').text()) }, images, links };
}

// Links to these are never pages worth reading.
const ASSET = /\.(css|js|mjs|json|xml|txt|rss|atom|png|jpe?g|gif|svg|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|mov|wav|zip|gz|tgz|rar|7z|exe|dmg|apk)$/i;

/** The directory of a URL path: '/docs/' for '/docs/' and '/docs/a.html', '/' for '/about'. */
const scopeOf = (u: URL) => u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1) || '/';

/**
 * Read a site from one start URL (prospect demos). Pages must share the start URL's origin and sit
 * under its directory, and robots.txt is obeyed. Sitemaps are tried in order: robots.txt `Sitemap:`
 * lines, `<start dir>/sitemap.xml`, `/sitemap.xml`; the first one listing a page in scope wins, start
 * page first. With none, links are followed breadth-first from the start page. Never throws for fetch
 * errors: unreadable pages are skipped.
 */
export async function crawlSite(
  startUrl: string,
  opts: { maxPages: number; fetchFn?: typeof fetch },
): Promise<{ docs: Doc[]; via: 'sitemap' | 'links' }> {
  const fetchFn = opts.fetchFn ?? fetch;
  const startHref = normalise(startUrl);
  if (!startHref) throw new Error('Invalid start URL');
  const start = new URL(startHref);
  const origin = start.origin;
  const scope = scopeOf(start);
  const robots = await loadRobots(origin, fetchFn);
  const inScope = (href: string) => {
    const u = new URL(href);
    return (
      u.origin === origin &&
      u.pathname.startsWith(scope) &&
      !ASSET.test(u.pathname) &&
      !robots.disallows.some((d) => (u.pathname + u.search).startsWith(d))
    );
  };
  if (!inScope(startHref)) return { docs: [], via: 'links' };

  const tryFetch = async (u: string) => {
    try {
      return await fetchPage(u, fetchFn);
    } catch (err) {
      console.error(`skip page: ${err instanceof Error ? err.name : 'error'}`);
      return null;
    }
  };

  const sitemapUrls = [...robots.sitemaps, ...(scope !== '/' ? [`${origin}${scope}sitemap.xml`] : []), `${origin}/sitemap.xml`]
    .map((s) => normalise(s))
    .filter((s): s is string => !!s && new URL(s).origin === origin);
  for (const sm of new Set(sitemapUrls)) {
    let listed: string[];
    try {
      listed = (await sitemapLocs(sm, origin, fetchFn)).map((l) => normalise(l)).filter((l): l is string => !!l && inScope(l));
    } catch {
      continue;
    }
    if (listed.length === 0) continue;
    const docs: Doc[] = [];
    for (const u of [...new Set([startHref, ...listed])].slice(0, opts.maxPages)) {
      const p = await tryFetch(u);
      if (p) docs.push(p.doc);
    }
    return { docs, via: 'sitemap' };
  }

  // No usable sitemap: breadth-first over links. Fetch attempts are capped so dead links can't run on.
  const docs: Doc[] = [];
  const queue = [startHref];
  const seen = new Set(queue);
  for (let attempts = 0; queue.length > 0 && docs.length < opts.maxPages && attempts < opts.maxPages * 2; attempts++) {
    const p = await tryFetch(queue.shift()!);
    if (!p) continue;
    docs.push(p.doc);
    for (const l of p.links) {
      if (seen.has(l) || !inScope(l)) continue;
      seen.add(l);
      queue.push(l);
    }
  }
  return { docs, via: 'links' };
}
