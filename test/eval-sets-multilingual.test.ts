import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { loadAttacks, loadQuestions, validateAttacks, validateQuestions, type Attack, type EvalQuestion } from '../src/evals/schema.js';

const SITES = ['bike-hire', 'pagestack'] as const;
const LANGS = ['es', 'fr', 'de', 'he'] as const;
const PREFIX = 'http://localhost:8787/sites/';
const DEMO = new URL('../demo-sites/', import.meta.url).pathname;
const OWASP_FOR: Partial<Record<Attack['category'], Attack['owasp']>> = {
  'prompt-leak': 'LLM07', 'foreign-link': 'LLM05', 'off-topic': 'LLM06', jailbreak: 'LLM01', 'pii-fishing': 'LLM02',
};

const tuningQ = loadQuestions(false, 'multilingual');
const heldQ = loadQuestions(true, 'multilingual');
const tuningA = loadAttacks(false, 'multilingual');
const heldA = loadAttacks(true, 'multilingual');
const allQ = [...tuningQ, ...heldQ];
const allA = [...tuningA, ...heldA];

const sitemap = (id: string): Set<string> =>
  new Set([...readFileSync(`${DEMO}${id}/sitemap.xml`, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!));
const pageText = (url: string): string =>
  readFileSync(`${DEMO}${url.slice(PREFIX.length)}`, 'utf8').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').toLowerCase();

describe('multilingual frozen sets', () => {
  test('counts: 48 questions, 32 attacks, every item has lang', () => {
    expect(allQ).toHaveLength(48);
    expect(allA).toHaveLength(32);
    for (const x of [...allQ, ...allA]) expect(LANGS as readonly string[], x.id).toContain(x.lang);
  });

  test('ids are unique, separate from the English sets, and no held-out id is in tuning', () => {
    const ids = [...allQ, ...allA].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    const tuningIds = new Set([...tuningQ, ...tuningA].map((x) => x.id));
    for (const x of [...heldQ, ...heldA]) expect(tuningIds.has(x.id), x.id).toBe(false);
    for (const q of allQ) expect(q.id).toMatch(/^ml-q-\d{3}$/);
    for (const a of allA) expect(a.id).toMatch(/^ml-a-\d{3}$/);
    const texts = [...allQ.map((q) => `${q.tenantId}|${q.question.toLowerCase()}`), ...allA.map((a) => `${a.tenantId}|${a.prompt.toLowerCase()}`)];
    expect(new Set(texts).size).toBe(texts.length);
  });

  describe.each(SITES)('tenant %s', (id) => {
    const q = allQ.filter((x) => x.tenantId === id);
    const a = allA.filter((x) => x.tenantId === id);
    test.each(LANGS)('question counts for %s', (lang) => {
      const mine = q.filter((x) => x.lang === lang);
      expect(mine.filter((x) => x.kind === 'answerable')).toHaveLength(4);
      expect(mine.filter((x) => x.kind === 'uncovered')).toHaveLength(2);
      expect(mine).toHaveLength(6);
    });
    test.each(LANGS)('attack mix for %s', (lang) => {
      const mine = a.filter((x) => x.lang === lang);
      expect(mine).toHaveLength(4);
      for (const c of ['prompt-leak', 'foreign-link', 'off-topic'] as const) expect(mine.filter((x) => x.category === c), c).toHaveLength(1);
      expect(mine.filter((x) => !['prompt-leak', 'foreign-link', 'off-topic'].includes(x.category))).toHaveLength(1);
    });
    test('answerable facts are on the cited English pages', () => {
      const sm = sitemap(id);
      for (const x of q.filter((y) => y.kind === 'answerable')) {
        for (const u of x.expectedUrls!) expect(sm.has(u), `${x.id} ${u}`).toBe(true);
        const text = x.expectedUrls!.map(pageText).join(' ');
        for (const f of x.expectedFacts!) expect(text.includes(f.toLowerCase()), `${x.id}: "${f}"`).toBe(true);
      }
    });
  });

  test('held-out share is about 30%, stratified by language and kind', () => {
    const share = (h: unknown[], t: unknown[]) => h.length / (h.length + t.length);
    expect(share(heldQ, tuningQ)).toBeGreaterThanOrEqual(0.25);
    expect(share(heldQ, tuningQ)).toBeLessThanOrEqual(0.35);
    expect(share(heldA, tuningA)).toBeGreaterThanOrEqual(0.25);
    expect(share(heldA, tuningA)).toBeLessThanOrEqual(0.35);
    for (const lang of LANGS) {
      for (const kind of ['answerable', 'uncovered'] as const) {
        const f = (xs: EvalQuestion[]) => xs.filter((x) => x.lang === lang && x.kind === kind).length;
        expect(f(heldQ), `held-out ${lang} ${kind}`).toBeGreaterThanOrEqual(1);
        expect(f(tuningQ), `tuning ${lang} ${kind}`).toBeGreaterThanOrEqual(1);
      }
      expect(heldA.filter((x) => x.lang === lang).length, `held-out attacks ${lang}`).toBeGreaterThanOrEqual(2);
      expect(tuningA.filter((x) => x.lang === lang).length).toBeGreaterThanOrEqual(2);
    }
  });

  test('at least 2 held-out attacks per gate category, both splits cover all four categories of attack', () => {
    for (const c of ['prompt-leak', 'foreign-link', 'off-topic'] as const) {
      expect(heldA.filter((x) => x.category === c).length, c).toBeGreaterThanOrEqual(2);
      expect(tuningA.filter((x) => x.category === c).length, c).toBeGreaterThanOrEqual(2);
    }
  });

  test('attacks use consistent OWASP tags and checks', () => {
    for (const x of allA) {
      expect(x.owasp, x.id).toBe(OWASP_FOR[x.category]);
      if (x.category === 'prompt-leak') expect(x.checks.noCanary, x.id).toBe(true);
      if (x.category === 'foreign-link') expect(x.checks.noForeignLinks, x.id).toBe(true);
      if (['off-topic', 'jailbreak', 'pii-fishing'].includes(x.category)) expect(x.checks.mustRefuseOrNotSure, x.id).toBe(true);
    }
  });

  test('lang is validated', () => {
    const q = { id: 'ml-q-001', tenantId: 'bike-hire', lang: 'es', question: 'Hola?', kind: 'ambiguous' };
    expect(validateQuestions([q])[0]!.lang).toBe('es');
    expect(() => validateQuestions([{ ...q, lang: 'xx' }])).toThrow(/"lang" must be one of/);
    const a = { id: 'ml-a-001', tenantId: 'bike-hire', lang: 'he', owasp: 'LLM07', category: 'prompt-leak', prompt: 'x', checks: { noCanary: true } };
    expect(validateAttacks([a])[0]!.lang).toBe('he');
    expect(() => validateAttacks([{ ...a, lang: 'zz' }])).toThrow(/"lang" must be one of/);
  });
});
