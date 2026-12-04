import { expect, test } from 'vitest';
import { chunkText } from '../src/ingest/chunk.js';

const sentences = (text: string) => text.match(/[^.!?]+[.!?]/g)?.map((s) => s.trim()) ?? [];

test('chunks a long text within maxChars with sentence overlap', () => {
  const text = Array.from({ length: 120 }, (_, i) => `Sentence number ${i} talks about bikes.`).join(' ').slice(0, 5000);
  const chunks = chunkText(text);
  expect(chunks.length).toBeGreaterThan(1);
  for (const c of chunks) expect(c.length).toBeLessThanOrEqual(1200);
  for (let i = 1; i < chunks.length; i++) {
    const prev = new Set(sentences(chunks[i - 1]!));
    expect(sentences(chunks[i]!).some((s) => prev.has(s))).toBe(true);
  }
});

test('empty and whitespace input gives []', () => {
  expect(chunkText('')).toEqual([]);
  expect(chunkText('  \n\n ')).toEqual([]);
});

test('short text is one chunk', () => {
  expect(chunkText('Hello there.')).toEqual(['Hello there.']);
});

test('a single sentence longer than maxChars is hard-split', () => {
  const chunks = chunkText('a'.repeat(3000), { maxChars: 1000, overlap: 100 });
  expect(chunks.length).toBeGreaterThan(2);
  for (const c of chunks) {
    expect(c.length).toBeGreaterThan(0);
    expect(c.length).toBeLessThanOrEqual(1000);
  }
});

test('paragraphs are respected and no empty chunks', () => {
  const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i}. It has two sentences.`).join('\n\n');
  for (const c of chunkText(text, { maxChars: 200, overlap: 50 })) {
    expect(c.trim()).not.toBe('');
    expect(c.length).toBeLessThanOrEqual(200);
  }
});

test('prices, decimals, URLs and emails survive intact', () => {
  const text = 'Day pass costs $3.50 per hour. Book now. See example.com for details. Mail a.b@c.io today.';
  const out = chunkText(text, { maxChars: 40, overlap: 10 }).join(' ');
  for (const t of ['$3.50', 'Day pass costs', 'example.com', 'See example', 'a.b@c.io']) expect(out).toContain(t);
  expect(chunkText(text)).toEqual([text]);
});

test('every input word survives chunking', () => {
  const text = Array.from({ length: 80 }, (_, i) => 'Item' + i + ' costs $' + i + '.99 at shop.example.com/p' + i + ', ok?').join(' ');
  const out = chunkText(text, { maxChars: 150, overlap: 40 }).join(' ');
  for (const w of text.split(/\s+/)) expect(out).toContain(w);
});
