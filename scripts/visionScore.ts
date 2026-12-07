// Scoring for the vision sample (scripts/vision-sample.ts). Kept apart so it can be unit-tested without AI.

export type SampleItem = { name: string; prices: string[]; note?: string };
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
  /** Items whose name and prices all appear somewhere, but not on one line. */
  split: number;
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
  const out: CaseScore = { exact: 0, split: 0, missed: [], invented: [] };
  for (const it of c.items) {
    const n = fold(it.name);
    if (lines.some((l, i) => l.includes(n) && it.prices.every((p) => hasPrice(raw[i]!, p)))) out.exact++;
    else if (all.includes(n) && it.prices.every((p) => hasPrice(text, p))) {
      out.split++;
      out.missed.push(`${it.name} (split across lines)`);
    } else out.missed.push(it.name);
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
