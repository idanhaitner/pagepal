import * as cheerio from 'cheerio';
import { extractText, getDocumentProxy } from 'unpdf';

export type Doc = { url: string; title: string; text: string };

export const MAX_PAGES_TENANT = 200;
export const MAX_PAGES_PROSPECT = 20;

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;
const MAX_CHILD_SITEMAPS = 20;

/** Fetch with timeout, size guard and same-origin-only redirects. Never executes content. */
async function safeGet(url: string, fetchFn: typeof fetch): Promise<{ res: Response; body: Uint8Array }> {
  const origin = new URL(url).origin;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetchFn(current, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      const next = new URL(res.headers.get('location')!, current);
      if (next.origin !== origin) throw new Error(`Refusing cross-origin redirect (${res.status}) from ${current}`);
      current = next.href;
      continue;
    }
    if (res.status < 200 || res.status >= 300) throw new Error(`Fetch failed with status ${res.status} for ${current}`);
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > MAX_BYTES) throw new Error(`Response too large (${declared} bytes) for ${current}`);
    return { res, body: await readCapped(res, current) };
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

/** Disallow prefixes from the `User-agent: *` group. Missing/errored robots means allow all. */
async function loadDisallows(origin: string, fetchFn: typeof fetch): Promise<string[]> {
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
      if (inStar && key === 'disallow' && val) out.push(val);
    }
    return out;
  } catch {
    return [];
  }
}

function locs(xml: string, parent: 'url' | 'sitemap'): string[] {
  const $ = cheerio.load(xml, { xml: true });
  return $(parent).children('loc').map((_, el) => $(el).text()).get();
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
  if (src.sitemapUrl) {
    const { body } = await safeGet(src.sitemapUrl, fetchFn);
    const xml = Buffer.from(body).toString('utf8');
    if (/<sitemapindex[\s>]/i.test(xml)) {
      const children = locs(xml, 'sitemap')
        .map((l) => normalise(l))
        .filter((l): l is string => !!l && new URL(l).origin === origin)
        .slice(0, MAX_CHILD_SITEMAPS);
      for (const child of children) {
        try {
          const r = await safeGet(child, fetchFn);
          candidates.push(...locs(Buffer.from(r.body).toString('utf8'), 'url'));
        } catch {
          // skip unreadable child sitemap
        }
      }
    } else {
      candidates.push(...locs(xml, 'url'));
    }
  }
  candidates.push(...(src.urls ?? []));

  const disallows = await loadDisallows(origin, fetchFn);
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

export async function fetchDoc(url: string, fetchFn: typeof fetch = fetch): Promise<Doc> {
  const { res, body } = await safeGet(url, fetchFn);
  const type = (res.headers.get('content-type') ?? '').toLowerCase();
  const isPdf = type.includes('application/pdf') || new URL(url).pathname.toLowerCase().endsWith('.pdf');

  if (isPdf) {
    const pdf = await getDocumentProxy(new Uint8Array(body));
    const { text } = await extractText(pdf, { mergePages: true });
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || url);
    return { url, title: name, text: collapse(text) };
  }

  const $ = cheerio.load(Buffer.from(body).toString('utf8'));
  const title = collapse($('title').first().text());
  $('script, style, nav, footer, header, form').remove();
  // Block boundaries and <br> must not glue neighbouring text together.
  $('br').replaceWith(' ');
  $(BLOCKS).append(' ').prepend(' ');
  return { url, title, text: collapse($('body').text()) };
}
