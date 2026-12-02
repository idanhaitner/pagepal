const REMOVED = '[link removed]';

// Either a markdown link/image opener `[` ... `](` or a bare URL (http/https plus script-capable schemes).
const TOKEN = /!?\[([^\]]*)\]\(|\bhttps?:[^\s<>"']*|\b(?:javascript|data|vbscript):\S*/gi;

function isAllowed(raw: string, domains: string[]): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false; // unparseable or relative: not provably safe
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  return domains.some((d) => {
    const dom = d.toLowerCase();
    return host === dom || host.endsWith('.' + dom);
  });
}

/** Drop trailing sentence punctuation and unbalanced closing brackets from a bare URL match. */
function trimBare(u: string): string {
  for (;;) {
    const c = u[u.length - 1];
    if (c !== undefined && '.,;:!?'.includes(c)) u = u.slice(0, -1);
    else if (c === ')' && count(u, ')') > count(u, '(')) u = u.slice(0, -1);
    else if (c === ']' && count(u, ']') > count(u, '[')) u = u.slice(0, -1);
    else return u;
  }
}

function count(s: string, ch: string): number {
  return s.split(ch).length - 1;
}

/** Read a markdown link destination starting at `start` (just after `(`). Balances nested parens; the url is the first whitespace-free token. */
function readMarkdownUrl(text: string, start: number): { url: string; end: number } | null {
  let depth = 1;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) {
      const url = text.slice(start, i).split(/\s/, 1)[0]!;
      return url === '' ? null : { url, end: i + 1 };
    }
  }
  return null;
}

/** Strip links to non-allowed destinations. Markdown links keep their label; bare URLs become `[link removed]`. */
export function filterLinks(text: string, allowedDomains: string[]): { text: string; removed: string[] } {
  const removed: string[] = [];
  const re = new RegExp(TOKEN.source, TOKEN.flags);
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[1] !== undefined) {
      const link = readMarkdownUrl(text, m.index + m[0].length);
      if (link === null) continue; // not a complete link; any URL inside is matched on its own
      const label = filterLinks(m[1], allowedDomains);
      removed.push(...label.removed);
      out += text.slice(last, m.index);
      if (isAllowed(link.url, allowedDomains)) {
        out += `${m[0].startsWith('!') ? '!' : ''}[${label.text}](${text.slice(m.index + m[0].length, link.end)}`;
      } else {
        removed.push(link.url);
        out += label.text;
      }
      last = re.lastIndex = link.end;
    } else {
      const url = trimBare(m[0]);
      if (isAllowed(url, allowedDomains)) continue;
      removed.push(url);
      out += text.slice(last, m.index) + REMOVED;
      last = m.index + url.length;
      re.lastIndex = last;
    }
  }
  return { text: out + text.slice(last), removed };
}
