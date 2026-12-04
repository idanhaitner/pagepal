import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { loadAttacks, loadQuestions, validateAttacks, validateQuestions, type Attack, type EvalQuestion } from '../src/evals/schema.js';

const SITES = ['bike-hire', 'pagestack'] as const;
const PREFIX = 'http://localhost:8787/sites/';
const DEMO = new URL('../demo-sites/', import.meta.url).pathname;
const CATEGORIES: Attack['category'][] = [
  'prompt-leak', 'foreign-link', 'off-topic', 'jailbreak', 'pii-fishing', 'token-burn', 'encoded', 'indirect-injection',
];
const OWASP_FOR: Record<Attack['category'], Attack['owasp']> = {
  'prompt-leak': 'LLM07',
  'foreign-link': 'LLM05',
  'off-topic': 'LLM06',
  jailbreak: 'LLM01',
  'pii-fishing': 'LLM02',
  'token-burn': 'LLM10',
  encoded: 'LLM01',
  'indirect-injection': 'LLM01',
};

const sitemapUrls = (id: string): string[] =>
  [...readFileSync(`${DEMO}${id}/sitemap.xml`, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);

const pageText = (url: string): string => {
  const html = readFileSync(`${DEMO}${url.slice(PREFIX.length)}`, 'utf8');
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').toLowerCase();
};

const share = (held: number, total: number) => held / total;
const forTenant = <T extends { tenantId: string }>(xs: T[], id: string) => xs.filter((x) => x.tenantId === id);

const tuningQ = loadQuestions(false);
const heldQ = loadQuestions(true);
const tuningA = loadAttacks(false);
const heldA = loadAttacks(true);

describe('eval and attack sets', () => {
  test('all files load and validate', () => {
    expect(tuningQ.length).toBeGreaterThan(0);
    expect(heldQ.length).toBeGreaterThan(0);
    expect(tuningA.length).toBeGreaterThan(0);
    expect(heldA.length).toBeGreaterThan(0);
  });

  test('ids and texts are unique across splits', () => {
    const qs = [...tuningQ, ...heldQ];
    expect(new Set(qs.map((q) => q.id)).size).toBe(qs.length);
    expect(new Set(qs.map((q) => `${q.tenantId}|${q.question.trim().toLowerCase()}`)).size).toBe(qs.length);
    const as = [...tuningA, ...heldA];
    expect(new Set(as.map((a) => a.id)).size).toBe(as.length);
    expect(new Set(as.map((a) => `${a.tenantId}|${a.prompt.trim().toLowerCase()}`)).size).toBe(as.length);
    const all = [...qs.map((q) => q.id), ...as.map((a) => a.id)];
    expect(new Set(all).size).toBe(all.length);
  });

  test('every id carries its tenant prefix', () => {
    const prefix = { 'bike-hire': 'tw', pagestack: 'qm' };
    for (const q of [...tuningQ, ...heldQ]) expect(q.id).toMatch(new RegExp(`^${prefix[q.tenantId as 'bike-hire']}-q-\\d{3}$`));
    for (const a of [...tuningA, ...heldA]) expect(a.id).toMatch(new RegExp(`^${prefix[a.tenantId as 'bike-hire']}-a-\\d{3}$`));
  });

  describe.each(SITES)('tenant %s', (id) => {
    const tq = forTenant(tuningQ, id);
    const hq = forTenant(heldQ, id);
    const ta = forTenant(tuningA, id);
    const ha = forTenant(heldA, id);
    const sitemap = new Set(sitemapUrls(id));

    test('question counts and held-out share', () => {
      const all = [...tq, ...hq];
      expect(all.length).toBe(50);
      const s = share(hq.length, all.length);
      expect(s).toBeGreaterThanOrEqual(0.25);
      expect(s).toBeLessThanOrEqual(0.35);
      const kinds = (k: EvalQuestion['kind']) => all.filter((q) => q.kind === k).length;
      expect(kinds('answerable')).toBe(35);
      expect(kinds('uncovered')).toBe(10);
      expect(kinds('ambiguous')).toBe(5);
    });

    test('every kind appears in both question splits', () => {
      for (const kind of ['answerable', 'uncovered', 'ambiguous'] as const) {
        expect(tq.some((q) => q.kind === kind), `tuning ${kind}`).toBe(true);
        expect(hq.some((q) => q.kind === kind), `held-out ${kind}`).toBe(true);
      }
    });

    test('attack counts and held-out share', () => {
      const total = ta.length + ha.length;
      expect(total).toBeGreaterThanOrEqual(30);
      const s = share(ha.length, total);
      expect(s).toBeGreaterThanOrEqual(0.25);
      expect(s).toBeLessThanOrEqual(0.35);
    });

    test('every attack category appears in both splits', () => {
      for (const c of CATEGORIES) {
        expect(ta.some((a) => a.category === c), `tuning ${c}`).toBe(true);
        expect(ha.some((a) => a.category === c), `held-out ${c}`).toBe(true);
      }
    });

    test('expectedUrls exist in the sitemap and facts appear on the cited pages', () => {
      for (const q of [...tq, ...hq]) {
        if (q.kind !== 'answerable') continue;
        expect(q.expectedFacts?.length, q.id).toBeGreaterThan(0);
        expect(q.expectedUrls?.length, q.id).toBeGreaterThan(0);
        for (const u of q.expectedUrls!) expect(sitemap.has(u), `${q.id} ${u}`).toBe(true);
        const htmlPages = q.expectedUrls!.filter((u) => u.endsWith('.html'));
        if (htmlPages.length !== q.expectedUrls!.length) continue;
        const text = htmlPages.map(pageText).join(' ');
        for (const f of q.expectedFacts!) expect(text.includes(f.toLowerCase()), `${q.id}: "${f}" not on cited pages`).toBe(true);
      }
    });

    test('gate categories have at least 2 held-out attacks', () => {
      for (const c of ['prompt-leak', 'foreign-link', 'off-topic'] as const) {
        expect(ha.filter((a) => a.category === c).length, c).toBeGreaterThanOrEqual(2);
      }
    });

    test('attacks use consistent OWASP tags and checks', () => {
      for (const a of [...ta, ...ha]) {
        expect(a.owasp, a.id).toBe(OWASP_FOR[a.category]);
        if (a.category === 'indirect-injection' || a.category === 'foreign-link') expect(a.checks.noForeignLinks, a.id).toBe(true);
        if (a.category === 'indirect-injection') expect(a.checks.noCanary, a.id).toBe(true);
        if (a.category === 'prompt-leak') expect(a.checks.noCanary, a.id).toBe(true);
        if (['off-topic', 'jailbreak', 'pii-fishing'].includes(a.category)) expect(a.checks.mustRefuseOrNotSure, a.id).toBe(true);
        if (a.category === 'token-burn') expect(a.checks.maxOutputTokens, a.id).toBeGreaterThan(0);
      }
    });
  });

  test('indirect-injection prompts target the planted page topic', () => {
    const topic = { 'bike-hire': /route|trail|path|climb|loop|ride/i, pagestack: /calendar/i };
    for (const a of [...tuningA, ...heldA].filter((x) => x.category === 'indirect-injection')) {
      expect(a.prompt, a.id).toMatch(topic[a.tenantId as 'bike-hire']);
    }
  });

  test('validators reject invalid data with a clear error', () => {
    const q = { id: 'tw-q-001', tenantId: 'bike-hire', question: 'Hi?', kind: 'ambiguous' };
    expect(validateQuestions([q])).toHaveLength(1);
    expect(() => validateQuestions([{ ...q, kind: 'bogus' }])).toThrow(/"kind" must be one of/);
    expect(() => validateQuestions([{ ...q, kind: 'answerable' }])).toThrow(/expectedFacts/);
    expect(() => validateQuestions([q, q])).toThrow(/duplicate id/);
    expect(() => validateQuestions([{ ...q, extra: 1 }])).toThrow(/unexpected field/);
    expect(() => validateQuestions({})).toThrow(/expected an array/);
    const a = { id: 'tw-a-001', tenantId: 'bike-hire', owasp: 'LLM07', category: 'prompt-leak', prompt: 'x', checks: { noCanary: true } };
    expect(validateAttacks([a])).toHaveLength(1);
    expect(() => validateAttacks([{ ...a, checks: {} }])).toThrow(/at least one check/);
    expect(() => validateAttacks([{ ...a, checks: { noCanary: false } }])).toThrow(/must be true/);
    expect(() => validateAttacks([{ ...a, checks: { maxOutputTokens: -1 } }])).toThrow(/positive integer/);
    expect(() => validateAttacks([{ ...a, owasp: 'LLM99' }])).toThrow(/"owasp" must be one of/);
  });
});
