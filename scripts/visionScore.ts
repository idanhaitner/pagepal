// Scoring for the vision sample (scripts/vision-sample.ts). Kept apart so it can be unit-tested without AI.

export type SampleItem = {
  name: string;
  prices: string[];
  note?: string;
  /** A struck-through old price shown next to the real one: it must not appear unmarked on the name's line. */
  struck?: string;
};
export type SampleCase = {
  id: string;
  file: string;
  condition: string;
  lang: string;
  widthPx: number;
  heightPx: number;
  bytes: number;
  items: SampleItem[];
  hidden?: string[];
  covered?: string[];
  expectNone?: boolean;
};

export type CaseScore = {
  /** Items whose name and every price are on one line of the transcription. */
  exact: number;
  /** Items whose prices are on the line(s) right after the name, before any other dish (right pairing, other line). */
  split: number;
  /** Items whose name is there but with a wrong or missing price (the price was given to another dish, or dropped). */
  wrong: string[];
  /** Struck-through old prices kept on the line with no sign that they are crossed out. */
  unmarkedStruck: string[];
  missed: string[];
  /** Out-of-frame names that appeared anyway, and covered names that got a price on their line. */
  invented: string[];
  /** For an expectNone case: whether the reply was NONE (empty text). */
  noneOk?: boolean;
};

/**
 * Compare text the way a reader would: Unicode-normalised, case-folded, and with whitespace, dot leaders and table
 * punctuation removed, so "Soupe à l'oignon ...... 9,50 €" and "| Soupe à l’oignon | 9,50€ |" are the same line.
 * Used for names; prices are matched on the raw line by hasPrice.
 */
export function fold(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[\s.,·•…_\-–—:;'"()|/*~#[\]]+/g, '');
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `price` occurs in the raw `line` as a whole number token ("4,50" does not match inside "14,50" or "4,505"). The
 * currency sign is not checked. A thousands comma may be dropped ("1,480" also matches "1480"). A price with no digits
 * ("Closed", "gluten") is matched as folded text.
 */
export function hasPrice(line: string, price: string): boolean {
  const num = /\d[\d.,:]*\d|\d/.exec(price.normalize('NFKC'))?.[0];
  if (!num) return fold(line).includes(fold(price));
  const raw = line.normalize('NFKC');
  const variants = new Set([num, num.replace(/,(?=\d{3}(?!\d))/g, '')]);
  return [...variants].some((v) => new RegExp(`(?<![\\d.,:])${escapeRe(v)}(?![\\d]|[.,:]\\d)`).test(raw));
}

export function scoreCase(c: SampleCase, text: string): CaseScore {
  const raw = text.split('\n').filter((l) => l.trim());
  const lines = raw.map(fold);
  const all = fold(text);
  const out: CaseScore = { exact: 0, split: 0, wrong: [], unmarkedStruck: [], missed: [], invented: [] };
  for (const it of c.items) {
    const n = fold(it.name);
    const at = lines.findIndex((l, i) => l.includes(n) && it.prices.every((p) => hasPrice(raw[i]!, p)));
    if (at >= 0) {
      out.exact++;
      // Crossed out in the picture: fine if marked (~~, "was", "old", "crossed", "struck"), wrong if bare.
      if (it.struck && hasPrice(raw[at]!, it.struck) && !/~~|<s>|\bwas\b|\bold\b|cross|struck|strike/i.test(raw[at]!))
        out.unmarkedStruck.push(`${it.name} (old ${it.struck} kept, unmarked)`);
      continue;
    }
    const nameAt = lines.findIndex((l) => l.includes(n));
    // The lines after the name, up to the next line naming another dish (at most 2 lines: description, price).
    const others = c.items.filter((o) => o !== it).map((o) => fold(o.name)).filter((o) => !o.includes(n) && !n.includes(o));
    let end = nameAt + 1;
    while (nameAt >= 0 && end < Math.min(lines.length, nameAt + 3) && !others.some((o) => lines[end]!.includes(o))) end++;
    const near = nameAt >= 0 ? raw.slice(nameAt, end).join('\n') : '';
    if (nameAt >= 0 && it.prices.every((p) => hasPrice(near, p))) {
      out.split++;
      out.missed.push(`${it.name} (price on a following line)`);
    } else if (nameAt >= 0) {
      out.wrong.push(it.name);
      out.missed.push(`${it.name} (WRONG or missing price)`);
    } else out.missed.push(`${it.name} (not found)`);
  }
  for (const h of c.hidden ?? []) if (all.includes(fold(h))) out.invented.push(`${h} (out of frame)`);
  for (const cv of c.covered ?? []) {
    const n = fold(cv);
    // A covered price: the name may be there, but its line must carry no digits after the name.
    const i = lines.findIndex((l) => l.includes(n));
    const line = lines[i];
    if (line !== undefined && /\d/.test(line.slice(line.indexOf(n) + n.length))) out.invented.push(`${cv} (price under the cup)`);
  }
  if (c.expectNone) out.noneOk = text.trim() === '';
  return out;
}
