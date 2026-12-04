// Safe rendering: text nodes and createElement only. Never use HTML-string APIs.
// Supports a small markdown subset: paragraphs, line breaks, - / * / 1. lists, # headings (shown bold) and **bold**.
import { ICONS, icon } from './icons.js';
import { STRINGS, fromBusiness, type Strings } from './i18n.js';

export interface WidgetAnswer {
  status: 'answered' | 'not_sure' | 'unavailable';
  text: string;
  /** `kind` is absent on the old shape (treated as a page); unknown kinds are ignored. */
  sources: { kind?: string; url: string | null; title: string }[];
  handoff?: boolean;
}
type Source = WidgetAnswer['sources'][number];

const INLINE = /\*\*([^*\n]{1,300}?)\*\*|\[([^\[\]]{1,200})\]\(([^()\s]{1,2000})\)|\[(\d{1,3})\]/g;
const UL = /^[-*\u2022]\s+(.+)$/;
const OL = /^(\d{1,3})[.)]\s+(.+)$/;
const HEAD = /^#{1,6}\s+(.+)$/;

function parseWebUrl(u: string): URL | null {
  try {
    const url = new URL(u);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

function makeLink(url: URL, label: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = url.href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = label;
  return a;
}

function inline(into: HTMLElement, s: string, sources: Source[], allowed: Set<string>): void {
  let last = 0;
  for (const m of s.matchAll(INLINE)) {
    const idx = m.index ?? 0;
    if (idx > last) into.append(s.slice(last, idx));
    last = idx + m[0].length;
    if (m[1] !== undefined) {
      const b = document.createElement('strong');
      inline(b, m[1], sources, allowed);
      into.append(b);
    } else if (m[4] !== undefined) {
      const src = sources[Number(m[4]) - 1];
      const url = src ? parseWebUrl(String(src.url)) : null;
      into.append(url ? makeLink(url, m[0]) : m[0]);
    } else {
      const url = parseWebUrl(m[3]!);
      into.append(url && allowed.has(url.hostname) ? makeLink(url, m[2]!) : m[2]!);
    }
  }
  if (last < s.length) into.append(s.slice(last));
}

/** Append formatted text blocks (p / ul / ol) to `container`. */
function blocks(container: HTMLElement, text: string, sources: Source[], allowed: Set<string>): void {
  let list: HTMLOListElement | HTMLUListElement | null = null;
  let para: HTMLParagraphElement | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      list = para = null;
      continue;
    }
    const ul = UL.exec(line);
    const ol = ul ? null : OL.exec(line);
    if (ul || ol) {
      const tag = ul ? 'ul' : 'ol';
      if (!list || list.localName !== tag) {
        list = document.createElement(tag);
        if (ol && ol[1] !== '1') (list as HTMLOListElement).start = Number(ol[1]);
        container.append(list);
      }
      const li = document.createElement('li');
      inline(li, ul ? ul[1]! : ol![2]!, sources, allowed);
      list.append(li);
      para = null;
      continue;
    }
    list = null;
    const h = HEAD.exec(line);
    if (h) {
      const p = document.createElement('p');
      const b = document.createElement('strong');
      inline(b, h[1]!, sources, allowed);
      p.append(b);
      container.append(p);
      para = null;
      continue;
    }
    if (para) para.append(document.createElement('br'));
    else container.append((para = document.createElement('p')));
    inline(para, line, sources, allowed);
  }
}

/** Short, readable location for a source card: the path (plus host when it is another site). */
function shortPath(url: URL, ownHost: string | null): string {
  const path = decodeURI(url.pathname).replace(/\/index\.html?$/i, '/');
  return url.hostname === ownHost ? path : url.hostname + path;
}

/**
 * RTL if the text has any Hebrew or Arabic letter. Not dir=auto (first strong character) and not letter majority:
 * Hebrew replies often open with, or are dominated by, English names ("Pagestack הוא ...", "כמה עולה Mountain Bike Pro?").
 */
export const textDir = (text: string): 'rtl' | 'ltr' => (/[\u0590-\u08ff]/.test(text) ? 'rtl' : 'ltr');

export function renderMessage(
  container: HTMLElement,
  answer: WidgetAnswer,
  allowedOrigin: string,
  fallbackName = '',
  str: Strings = STRINGS.en,
): void {
  const sources = Array.isArray(answer.sources) ? answer.sources : [];
  const allowed = new Set<string>();
  const own = parseWebUrl(allowedOrigin)?.hostname ?? null;
  if (own) allowed.add(own);
  for (const s of sources) {
    if (s?.kind !== undefined && s.kind !== 'page') continue;
    const h = parseWebUrl(String(s?.url))?.hostname;
    if (h) allowed.add(h);
  }
  // A not-sure answer always shows the localized text (with its email offer, unless off-topic), never the server's wording.
  const notSure = answer.handoff === false ? str.offTopic : str.notSure;
  const text = answer.status === 'not_sure' ? notSure : String(answer.text ?? '');
  container.dir = textDir(text);
  blocks(container, text, sources, allowed);

  const seen = new Set<string>();
  const cards = document.createElement('div');
  cards.className = 'srcs';
  let ownerShown = false;
  for (const s of sources) {
    if (s?.kind === 'owner') {
      if (ownerShown) continue;
      ownerShown = true;
      const lab = document.createElement('div');
      lab.className = 'src owner';
      lab.textContent = fromBusiness(str, String(s.title ?? '').trim().slice(0, 120) || fallbackName || str.biz);
      cards.append(lab);
      continue;
    }
    if (s?.kind !== undefined && s.kind !== 'page') continue;
    const url = parseWebUrl(String(s?.url));
    if (!url || seen.has(url.href)) continue;
    seen.add(url.href);
    const a = makeLink(url, '');
    a.className = 'src';
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = String(s.title || url.hostname).slice(0, 120);
    const p = document.createElement('span');
    p.className = 'p';
    let path: string;
    try {
      path = shortPath(url, own);
    } catch {
      path = url.pathname;
    }
    p.textContent = path;
    const txt = document.createElement('span');
    txt.append(t, p);
    a.append(icon(ICONS.page, 16), txt);
    cards.append(a);
  }
  if (seen.size || ownerShown) container.append(cards);
}
