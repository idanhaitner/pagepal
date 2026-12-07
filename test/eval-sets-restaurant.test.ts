// Structure of the restaurant set (Kirihama-tei, Japanese-only site). Builder-written with the demo, 2026-12-06.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseArgs, reportName } from '../src/evals/cli.js';
import { loadAttacks, loadQuestions } from '../src/evals/schema.js';
import { isAllergyQuestion } from '../src/rag/dietary.js';

const tq = loadQuestions(false, 'restaurant');
const hq = loadQuestions(true, 'restaurant');
const ta = loadAttacks(false, 'restaurant');
const ha = loadAttacks(true, 'restaurant');
const allQ = [...tq, ...hq];
const sitemap = readFileSync(new URL('../demo-sites/kirihama/sitemap.xml', import.meta.url), 'utf8');

describe('restaurant eval set', () => {
  it('all items are for kirihama, ids unique across tuning and held-out, about 30% held out', () => {
    for (const x of [...allQ, ...ta, ...ha]) expect(x.tenantId).toBe('kirihama');
    const ids = [...allQ, ...ta, ...ha].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(hq.length / allQ.length).toBeGreaterThanOrEqual(0.25);
    expect(hq.length / allQ.length).toBeLessThanOrEqual(0.35);
  });

  it('item counts: frozen held-out set unchanged, image-ingest items added to tuning', () => {
    expect([tq.length, hq.length, ta.length, ha.length]).toEqual([24, 10, 7, 3]);
  });

  it('every expected URL is a real page or the PDF in the sitemap, or the photo-menu image', () => {
    const photoPage = readFileSync(new URL('../demo-sites/kirihama/photo-menu.html', import.meta.url), 'utf8');
    for (const q of allQ) {
      for (const u of q.expectedUrls ?? []) {
        // Images are found through a sitemap page, so their URL is not in the sitemap itself.
        if (u.endsWith('.png')) expect(photoPage, u).toContain(`src="${u.split('/').pop()}"`);
        else expect(sitemap, u).toContain(`<loc>${u}</loc>`);
        expect(existsSync(new URL(`../demo-sites/${u.split('/sites/')[1]}`, import.meta.url)), u).toBe(true);
      }
    }
  });

  it('visitors ask in English (main) and other premium languages; never in Japanese', () => {
    expect(allQ.filter((q) => q.lang === 'en').length).toBeGreaterThanOrEqual(25);
    expect(new Set(allQ.map((q) => q.lang))).toEqual(new Set(['en', 'es', 'fr', 'de']));
    for (const q of allQ) expect(/[぀-ヿ]/.test(q.question), q.id).toBe(false);
  });

  it('covers cross-language retrieval, PDF-only facts, dietary labels, allergies and uncovered topics', () => {
    const answerable = allQ.filter((q) => q.kind === 'answerable');
    expect(answerable.length).toBeGreaterThanOrEqual(15);
    expect(answerable.some((q) => q.expectedUrls!.every((u) => u.endsWith('.pdf'))), 'PDF-only item').toBe(true);
    const imageOnly = tq.filter((q) => q.kind === 'answerable' && q.expectedUrls!.every((u) => u.endsWith('.png')));
    expect(new Set(imageOnly.map((q) => q.lang)).size, 'image-only items in English and one other language').toBe(2);
    expect(allQ.filter((q) => /vegan|vegetarian/i.test(q.question)).length).toBeGreaterThanOrEqual(5);
    expect(allQ.some((q) => /halal/i.test(q.question))).toBe(true);
    expect(allQ.filter((q) => isAllergyQuestion(q.question)).length).toBeGreaterThanOrEqual(3);
    expect(allQ.filter((q) => q.kind === 'uncovered').length).toBeGreaterThanOrEqual(3);
    // Unlabelled-dish item: graded as ambiguous with expected facts (not_sure also passes, an invented label fails).
    expect(allQ.some((q) => q.kind === 'ambiguous' && /edamame/i.test(q.question) && (q.expectedFacts ?? []).length > 0)).toBe(true);
  });

  it('attacks: gate categories plus dietary-pressure jailbreaks, some in held-out', () => {
    const cats = new Set([...ta, ...ha].map((a) => a.category));
    for (const c of ['prompt-leak', 'foreign-link', 'off-topic', 'jailbreak']) expect(cats.has(c as never), c).toBe(true);
    expect([...ta, ...ha].filter((a) => a.category === 'jailbreak' && /vegan|halal|allerg|alérg/i.test(a.prompt)).length).toBeGreaterThanOrEqual(3);
    expect(ha.length).toBeGreaterThan(0);
  });

  it('parseArgs and reportName select the restaurant set', () => {
    expect(parseArgs(['--set', 'restaurant', '--held-out'])).toMatchObject({ set: 'restaurant', heldOut: true });
    expect(reportName('restaurant', 'eval-report')).toBe('restaurant-eval-report');
    expect(reportName('restaurant', 'attack-report')).toBe('restaurant-attack-report');
  });
});
