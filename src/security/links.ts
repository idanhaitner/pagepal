const REMOVED = '[link removed]';

// Tokens, left to right: a reference definition line (groups 1-2), a markdown link/image opener (group 3),
// a bare http(s) URL, a script-capable scheme, a protocol-relative `//host`, or a scheme-less `www.` host.
// No leading \b: `_https://x_` and `a_http://x` must still match (over-stripping like `xhttp://` is fine).
const TOKEN =
  /^[ \t]{0,3}\[[^\]]*\]:[ \t]*(<?)([^\s>]+)>?|!?\[([^\]]*)\]\(|https?:\/\/[^\s<>"']*|(?:javascript|data|vbscript):\S*|(?<![:\w/\\])[/\\]{2,}[a-z0-9][^\s<>"']*|(?<![A-Za-z0-9.@/-])www\.[^\s<>"']+/gim;

/** Make scheme-less URL forms checkable: `//host` and `www.host` are treated as http. */
function absolutize(raw: string): string {
  if (/^[/\\]{2,}/.test(raw)) return 'http://' + raw.replace(/^[/\\]+/, '');
  if (/^www\./i.test(raw)) return 'http://' + raw;
  return raw;
}

function isAllowed(raw: string, domains: string[]): boolean {
  let u: URL;
  try {
    u = new URL(absolutize(raw));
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
    if (m[2] !== undefined) {
      // reference definition `[id]: url`: drop the whole definition when its target is not allowed
      const url = m[2];
      if (!/^(?:[a-z][a-z0-9+.-]*:|[/\\]{2,}|www\.)/i.test(url)) continue; // prose like `[Note]: Hours...`
      if (isAllowed(url, allowedDomains)) continue;
      removed.push(url);
      out += text.slice(last, m.index);
      const eol = text.indexOf('\n', m.index);
      last = re.lastIndex = eol === -1 ? text.length : eol;
    } else if (m[3] !== undefined) {
      const link = readMarkdownUrl(text, m.index + m[0].length);
      if (link === null) continue; // not a complete link; any URL inside is matched on its own
      const label = filterLinks(m[3], allowedDomains);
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
