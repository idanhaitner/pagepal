// Keeps the conversation across page loads on the same site, for the life of the browser tab only.
// sessionStorage: survives navigating between the site's pages, is wiped when the tab closes, and is never sent
// anywhere. The host page can read and write it, so everything loaded is treated as untrusted: validated, capped,
// and rendered through the same textContent-only renderer as a live answer. Storage errors are ignored.
import type { WidgetAnswer } from './render.js';

export interface Exchange {
  q: string;
  a: WidgetAnswer;
}
export interface Transcript {
  open: boolean;
  items: Exchange[];
  /** Conversation id: random, url-safe, kept for the tab's life so questions across pages group together. */
  cid?: string;
}

export const MAX_EXCHANGES = 10;
const MAX_Q = 500;
const MAX_A = 2000;
const MAX_SOURCES = 8;

const CID = /^[A-Za-z0-9_-]{16,32}$/;
const key = (tenant: string) => 'ssb:chat:' + tenant;
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);

function answer(v: unknown): WidgetAnswer | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const text = str(o.text, MAX_A);
  if (text === null || (o.status !== 'answered' && o.status !== 'not_sure')) return null;
  if (!Array.isArray(o.sources)) return null;
  const sources: WidgetAnswer['sources'] = [];
  for (const s of o.sources.slice(0, MAX_SOURCES)) {
    if (!s || typeof s !== 'object') return null;
    const r = s as Record<string, unknown>;
    const url = r.url === null ? null : str(r.url, 2000);
    const title = str(r.title, 200);
    const kind = r.kind === undefined ? undefined : str(r.kind, 10);
    if ((url === null && r.url !== null) || title === null || kind === null) return null;
    sources.push(kind === undefined ? { url, title } : { kind, url, title });
  }
  return { status: o.status, text, sources, ...(o.handoff === false ? { handoff: false } : {}) };
}

export function loadTranscript(tenant: string): Transcript {
  const empty: Transcript = { open: false, items: [] };
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(key(tenant));
  } catch {
    return empty;
  }
  if (!raw || raw.length > 100_000) return empty;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!data || typeof data !== 'object') return empty;
  const d = data as Record<string, unknown>;
  const items: Exchange[] = [];
  if (Array.isArray(d.items)) {
    for (const it of d.items.slice(-MAX_EXCHANGES)) {
      const q = str((it as Record<string, unknown> | null)?.q, MAX_Q);
      const a = answer((it as Record<string, unknown> | null)?.a);
      if (q === null || !q || a === null) return empty;
      items.push({ q, a });
    }
  }
  return { open: d.open === true, items, ...(typeof d.cid === 'string' && CID.test(d.cid) ? { cid: d.cid } : {}) };
}

export function saveTranscript(tenant: string, t: Transcript): void {
  const items = t.items.slice(-MAX_EXCHANGES).map(({ q, a }) => ({
    q: q.slice(0, MAX_Q),
    a: {
      status: a.status,
      text: a.text.slice(0, MAX_A),
      sources: (Array.isArray(a.sources) ? a.sources : []).slice(0, MAX_SOURCES).map((s) => ({
        ...(s.kind === undefined ? {} : { kind: String(s.kind).slice(0, 10) }),
        url: s.url === null ? null : String(s.url).slice(0, 2000),
        title: String(s.title).slice(0, 200),
      })),
    },
  }));
  try {
    sessionStorage.setItem(key(tenant), JSON.stringify({ open: t.open, items, cid: t.cid }));
  } catch {
    // Storage full, disabled or blocked: the chat still works for this page.
  }
}
