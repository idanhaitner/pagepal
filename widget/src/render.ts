// Safe rendering: text nodes and createElement only. Never use HTML-string APIs.
export interface WidgetAnswer {
  status: 'answered' | 'not_sure' | 'unavailable';
  text: string;
  sources: { url: string; title: string }[];
  handoff?: boolean;
}

const TOKEN = /\[([^\[\]]{1,200})\]\(([^()\s]{1,2000})\)|\[(\d{1,3})\]/g;

function parseWebUrl(u: string): URL | null {
  try {
    const url = new URL(u);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

function hostOf(u: string): string | null {
  return parseWebUrl(u)?.hostname ?? null;
}

function makeLink(url: URL, label: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = url.href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = label;
  return a;
}

export function renderMessage(container: HTMLElement, answer: WidgetAnswer, allowedOrigin: string): void {
  const sources = Array.isArray(answer.sources) ? answer.sources : [];
  const allowed = new Set<string>();
  const own = hostOf(allowedOrigin);
  if (own) allowed.add(own);
  for (const s of sources) {
    const h = hostOf(String(s?.url));
    if (h) allowed.add(h);
  }
  const text = String(answer.text ?? '');
  const p = document.createElement('p');
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    const idx = m.index ?? 0;
    if (idx > last) p.append(document.createTextNode(text.slice(last, idx)));
    last = idx + m[0].length;
    if (m[3] !== undefined) {
      const src = sources[Number(m[3]) - 1];
      const url = src ? parseWebUrl(String(src.url)) : null;
      p.append(url ? makeLink(url, m[0]) : document.createTextNode(m[0]));
    } else {
      const label = m[1]!;
      const url = parseWebUrl(m[2]!);
      p.append(url && allowed.has(url.hostname) ? makeLink(url, label) : document.createTextNode(label));
    }
  }
  if (last < text.length) p.append(document.createTextNode(text.slice(last)));
  container.append(p);

  const items = sources.flatMap((s) => {
    const url = parseWebUrl(String(s?.url));
    return url ? [{ url, title: String(s.title || url.hostname) }] : [];
  });
  if (items.length) {
    const ul = document.createElement('ul');
    ul.className = 'sources';
    for (const it of items) {
      const li = document.createElement('li');
      li.append(makeLink(it.url, it.title));
      ul.append(li);
    }
    container.append(ul);
  }
}
