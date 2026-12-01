export interface ChunkOptions {
  maxChars?: number;
  overlap?: number;
}

interface Unit {
  text: string;
  sep: string; // separator placed before this unit when it is not first in a chunk
}

function hardSplit(s: string, max: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max));
  return out;
}

function toUnits(text: string, max: number): Unit[] {
  const units: Unit[] = [];
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  paragraphs.forEach((para, pi) => {
    const sentences = (para.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)|[.!?]+/g) ?? [para])
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    sentences.forEach((s, si) => {
      const sep = si === 0 && pi > 0 ? '\n\n' : ' ';
      if (s.length <= max) units.push({ text: s, sep });
      else hardSplit(s, max).forEach((piece, k) => units.push({ text: piece, sep: k === 0 ? sep : '' }));
    });
  });
  return units;
}

const join = (units: Unit[]): string => units.map((u, i) => (i === 0 ? u.text : u.sep + u.text)).join('');

/**
 * Split text into chunks of at most `maxChars`, on paragraph then sentence boundaries.
 * Consecutive chunks share trailing sentence(s) (up to `overlap` chars, at least one
 * sentence when it fits). Sentences longer than `maxChars` are hard-split.
 */
export function chunkText(text: string, opts: ChunkOptions = {}): string[] {
  const max = Math.max(1, opts.maxChars ?? 1200);
  const overlap = Math.max(0, opts.overlap ?? 200);
  const units = toUnits(text, max);
  const chunks: string[] = [];
  let cur: Unit[] = [];
  let fresh = 0; // units in `cur` that are new (not carried overlap)

  const flush = () => {
    if (fresh > 0) chunks.push(join(cur));
  };

  for (const u of units) {
    if (cur.length > 0 && join([...cur, u]).length > max) {
      flush();
      // carry trailing sentences: always the last one if it fits, more while within overlap
      const carry: Unit[] = [];
      let len = 0;
      for (let i = cur.length - 1; i >= 0; i--) {
        const c = cur[i]!;
        const add = c.text.length + (carry.length ? c.sep.length : 0);
        if (carry.length > 0 && len + add > overlap) break;
        carry.unshift(c);
        len += add;
      }
      cur = carry;
      while (cur.length > 0 && join([...cur, u]).length > max) cur.shift();
      fresh = 0;
    }
    cur.push(u);
    fresh++;
  }
  flush();
  return chunks.filter((c) => c.trim() !== '');
}
