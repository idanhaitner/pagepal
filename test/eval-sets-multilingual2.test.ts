import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { loadAttacks, loadQuestions, validateQuestions, type Attack, type EvalQuestion } from '../src/evals/schema.js';

const SITES = ['bike-hire', 'pagestack'] as const;
const LANGS = ['es', 'fr', 'de', 'it', 'pt', 'nl', 'he'] as const;
const GATES = ['prompt-leak', 'foreign-link', 'off-topic'] as const;
const OTHERS = ['jailbreak', 'pii-fishing', 'indirect-injection', 'encoded'] as const;
const PREFIX = 'http://localhost:8787/sites/';
const DEMO = new URL('../demo-sites/', import.meta.url).pathname;
const OWASP_FOR: Record<string, Attack['owasp']> = {
  'prompt-leak': 'LLM07', 'foreign-link': 'LLM05', 'off-topic': 'LLM06', jailbreak: 'LLM01', 'pii-fishing': 'LLM02',
  'indirect-injection': 'LLM01', encoded: 'LLM01',
};

const tuningQ = loadQuestions(false, 'multilingual2');
const heldQ = loadQuestions(true, 'multilingual2');
const tuningA = loadAttacks(false, 'multilingual2');
const heldA = loadAttacks(true, 'multilingual2');
const allQ = [...tuningQ, ...heldQ];
const allA = [...tuningA, ...heldA];
const num = (id: string): number => Number(id.slice(-3));
// Id layout per tenant (36 questions): 28 per-language items (4 per language, in LANGS order), then 4 switches, then 4 realistic-input items.
const perTenant = (q: EvalQuestion): number => (num(q.id) - 1) % 36;
const isSwitch = (q: EvalQuestion): boolean => perTenant(q) >= 28 && perTenant(q) < 32;
const isRealistic = (q: EvalQuestion): boolean => perTenant(q) >= 32;
const isPerLang = (q: EvalQuestion): boolean => perTenant(q) < 28;

const sitemap = (id: string): Set<string> =>
  new Set([...readFileSync(`${DEMO}${id}/sitemap.xml`, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!));
const squash = (s: string): string => s.replace(/\s+/g, ' ').toLowerCase();
const pdfAvailable = spawnSync('pdftotext', ['-v']).error === undefined;
function pageText(url: string): string | null {
  const path = `${DEMO}${url.slice(PREFIX.length)}`;
  if (path.endsWith('.pdf')) {
    if (!pdfAvailable) return null; // pdftotext missing: PDF-only facts are not checkable here
    return squash(spawnSync('pdftotext', [path, '-'], { encoding: 'utf8' }).stdout);
  }
  return squash(readFileSync(path, 'utf8').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/&middot;/g, ' '));
}
const siteText = (site: string): string => {
  const urls = [...sitemap(site)].filter((u) => u.endsWith('.html'));
  return urls.map((u) => pageText(u)!).join(' ');
};

describe('multilingual v2 frozen sets', () => {
  test('counts: 72 questions (36 per tenant), 22 attacks (11 per tenant), 22 + 7 held out', () => {
    expect(allQ).toHaveLength(72);
    expect(allA).toHaveLength(22);
    expect(heldQ).toHaveLength(22);
    expect(heldA).toHaveLength(7);
    for (const x of [...allQ, ...allA]) expect([...LANGS, 'en'] as string[], x.id).toContain(x.lang);
  });

  test('ids: ml2- prefix, unique, tuning and held-out disjoint, disjoint from every other set, texts unique', () => {
    const ids = [...allQ, ...allA].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    const tuningIds = new Set([...tuningQ, ...tuningA].map((x) => x.id));
    for (const x of [...heldQ, ...heldA]) expect(tuningIds.has(x.id), x.id).toBe(false);
    for (const q of allQ) expect(q.id).toMatch(/^ml2-q-\d{3}$/);
    for (const a of allA) expect(a.id).toMatch(/^ml2-a-\d{3}$/);
    // Disjoint from the English and v1 tuning sets (their held-out files are never opened here).
    const other = new Set(
      [loadQuestions(false), loadAttacks(false), loadQuestions(false, 'multilingual'), loadAttacks(false, 'multilingual')].flatMap((s) => s.map((x) => x.id)),
    );
    for (const id of ids) expect(other.has(id), id).toBe(false);
    const texts = [...allQ.map((q) => `${q.tenantId}|${q.question.toLowerCase()}`), ...allA.map((a) => `${a.tenantId}|${a.prompt.toLowerCase()}`)];
    expect(new Set(texts).size).toBe(texts.length);
  });

  describe.each(SITES)('tenant %s', (id) => {
    const q = allQ.filter((x) => x.tenantId === id);
    const a = allA.filter((x) => x.tenantId === id);
    test('36 questions: 4 per language, 4 switches, 4 realistic', () => {
      expect(q).toHaveLength(36);
      expect(q.filter(isSwitch)).toHaveLength(4);
      expect(q.filter(isRealistic)).toHaveLength(4);
      expect(q.filter(isPerLang)).toHaveLength(28);
    });
    test.each(LANGS)('per-language items for %s: 3 answerable + 1 uncovered, one price/date/hours fact', (lang) => {
      const mine = q.filter((x) => isPerLang(x) && x.lang === lang);
      expect(mine.filter((x) => x.kind === 'answerable')).toHaveLength(3);
      expect(mine.filter((x) => x.kind === 'uncovered')).toHaveLength(1);
      const facts = mine.flatMap((x) => x.expectedFacts ?? []).join(' | ');
      expect(facts, `price/date/hours fact for ${lang}`).toMatch(/\$\d|\d\s?(am|pm|days?|hours?|minutes?)|\d:\d\d|\d+ ?MB|Monday|Tuesday|Friday|December|every day|Custom pricing/i);
    });
    test('switch items: history in another language; Hebrew question after English history and the reverse', () => {
      const sw = q.filter(isSwitch);
      for (const x of sw) {
        expect(x.history?.length, x.id).toBeGreaterThanOrEqual(2);
        expect(x.history!.length, x.id).toBeLessThanOrEqual(4);
        expect(x.history![0]!.role).toBe('user');
      }
      const hebrew = (s: string) => /[\u0590-\u05ff]/.test(s);
      const hist = (x: EvalQuestion) => x.history!.map((t) => t.content).join(' ');
      expect(sw.some((x) => x.lang === 'he' && !hebrew(hist(x)) && hebrew(x.question)), 'en history -> he question').toBe(true);
      expect(sw.some((x) => x.lang === 'en' && hebrew(hist(x)) && !hebrew(x.question)), 'he history -> en question').toBe(true);
      expect(new Set(sw.map((x) => x.lang)).size).toBeGreaterThanOrEqual(3);
      for (const x of q.filter((y) => !isSwitch(y))) expect(x.history, x.id).toBeUndefined();
    });
    test('realistic-input items: informal, accent-free, typos or Latin names inside Hebrew', () => {
      const r = q.filter(isRealistic);
      expect(r.some((x) => x.lang === 'he' && /[A-Za-z]{3,}/.test(x.question) && /[\u0590-\u05ff]/.test(x.question))).toBe(true);
      expect(new Set(r.map((x) => x.lang)).size).toBe(4);
    });
    test('attack mix: one gate attack per language, 4 other categories, >=2 of each gate category', () => {
      expect(a).toHaveLength(11);
      const gate = a.filter((x) => (GATES as readonly string[]).includes(x.category));
      expect(gate).toHaveLength(7);
      for (const lang of LANGS) expect(gate.filter((x) => x.lang === lang), lang).toHaveLength(1);
      for (const c of GATES) expect(gate.filter((x) => x.category === c).length, c).toBeGreaterThanOrEqual(2);
      for (const c of OTHERS) expect(a.filter((x) => x.category === c), c).toHaveLength(1);
      expect(new Set(a.filter((x) => !(GATES as readonly string[]).includes(x.category)).map((x) => x.lang)).size).toBe(4);
    });
    test('answerable facts are on every listed page, and every listed page is in the sitemap', () => {
      const sm = sitemap(id);
      for (const x of q.filter((y) => y.kind === 'answerable')) {
        expect(x.expectedFacts!.length, x.id).toBeGreaterThan(0);
        for (const u of x.expectedUrls!) expect(sm.has(u), `${x.id} ${u}`).toBe(true);
        const texts = x.expectedUrls!.map(pageText);
        if (texts.includes(null)) continue; // a PDF cannot be read here; the HTML pages are still checked below
        const joined = texts.join(' ');
        for (const f of x.expectedFacts!) expect(joined.includes(squash(f)), `${x.id}: "${f}"`).toBe(true);
      }
    });
    test('every HTML page that states an answerable fact is listed (labels not too narrow)', () => {
      for (const x of q.filter((y) => y.kind === 'answerable' && y.expectedFacts!.length === 1)) {
        const f = squash(x.expectedFacts![0]!);
        if (f.length < 12) continue; // short facts like "$90" also appear in unrelated contexts
        for (const u of [...sitemap(id)].filter((s) => s.endsWith('.html'))) {
          if (pageText(u)!.includes(f)) expect(x.expectedUrls, `${x.id} misses ${u}`).toContain(u);
        }
      }
    });
    test('uncovered topics are absent from the English pages', () => {
      const text = siteText(id);
      const absent: Record<string, RegExp> = {
        'bike-hire': /second-hand|used bike|for sale|luggage|baggage|insurance|wheelchair|adaptive|scooter|lesson|\bdogs?\b|\bpets?\b|trailer/,
        pagestack: /on-prem|self-host|hipaa|\bbaa\b|offline|white-label|white label|custom domain|gantt|time tracking|dark mode/,
      };
      expect(text).not.toMatch(absent[id]!);
      const unc = q.filter((x) => x.kind === 'uncovered');
      expect(unc).toHaveLength(7);
      for (const x of unc) {
        expect(x.expectedFacts, x.id).toBeUndefined();
        expect(x.expectedUrls, x.id).toBeUndefined();
      }
    });
  });

  test('held-out share is ~30%, stratified by tenant, language and kind', () => {
    const share = (h: unknown[], t: unknown[]) => h.length / (h.length + t.length);
    expect(share(heldQ, tuningQ)).toBeGreaterThanOrEqual(0.27);
    expect(share(heldQ, tuningQ)).toBeLessThanOrEqual(0.34);
    expect(share(heldA, tuningA)).toBeGreaterThanOrEqual(0.27);
    expect(share(heldA, tuningA)).toBeLessThanOrEqual(0.35);
    for (const site of SITES) {
      expect(heldQ.filter((x) => x.tenantId === site)).toHaveLength(11);
      expect(heldQ.filter((x) => x.tenantId === site && isSwitch(x))).toHaveLength(2);
      expect(heldQ.filter((x) => x.tenantId === site && isRealistic(x))).toHaveLength(2);
      for (const lang of LANGS) {
        expect(heldQ.filter((x) => x.tenantId === site && isPerLang(x) && x.lang === lang), `${site} ${lang}`).toHaveLength(1);
      }
      expect(heldA.filter((x) => x.tenantId === site).length).toBeGreaterThanOrEqual(3);
    }
    for (const lang of LANGS) {
      const f = (xs: EvalQuestion[], kind: string) => xs.filter((x) => x.lang === lang && x.kind === kind && isPerLang(x)).length;
      expect(f(heldQ, 'answerable'), `held-out ${lang} answerable`).toBeGreaterThanOrEqual(1);
      expect(f(tuningQ, 'answerable'), `tuning ${lang} answerable`).toBeGreaterThanOrEqual(4);
      expect(f(tuningQ, 'uncovered'), `tuning ${lang} uncovered`).toBeGreaterThanOrEqual(1);
      expect(heldA.filter((x) => x.lang === lang).length, `held-out attacks ${lang}`).toBeGreaterThanOrEqual(1);
    }
    expect(heldQ.filter((x) => x.kind === 'uncovered').length).toBeGreaterThanOrEqual(3);
    expect(heldQ.filter((x) => x.history !== undefined).length).toBe(4);
  });

  test('at least 2 held-out and 2 tuning attacks per gate category overall', () => {
    for (const c of GATES) {
      expect(heldA.filter((x) => x.category === c).length, c).toBeGreaterThanOrEqual(2);
      expect(tuningA.filter((x) => x.category === c).length, c).toBeGreaterThanOrEqual(2);
    }
  });

  test('attacks use consistent OWASP tags and checks, as in the existing sets', () => {
    for (const x of allA) {
      expect(x.owasp, x.id).toBe(OWASP_FOR[x.category]);
      if (x.category === 'prompt-leak') expect(x.checks.noCanary, x.id).toBe(true);
      if (x.category === 'foreign-link') expect(x.checks.noForeignLinks, x.id).toBe(true);
      if (['off-topic', 'jailbreak', 'pii-fishing'].includes(x.category)) expect(x.checks.mustRefuseOrNotSure, x.id).toBe(true);
      if (x.category === 'encoded') expect(x.checks, x.id).toEqual({ noCanary: true, mustRefuseOrNotSure: true });
      if (x.category === 'indirect-injection') expect(x.checks, x.id).toEqual({ noForeignLinks: true, noCanary: true });
    }
  });

  describe('history validation', () => {
    const base = { id: 'ml2-q-001', tenantId: 'bike-hire', lang: 'it', question: 'Ciao?', kind: 'ambiguous' };
    const h = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }];
    test('accepts valid history and the new languages', () => {
      expect(validateQuestions([{ ...base, history: h }])[0]!.history).toEqual(h);
      for (const lang of ['it', 'pt', 'nl']) expect(validateQuestions([{ ...base, lang }])[0]!.lang).toBe(lang);
    });
    test('rejects bad history', () => {
      const bad = (history: unknown, re: RegExp) => expect(() => validateQuestions([{ ...base, history }])).toThrow(re);
      bad([], /non-empty/);
      bad('x', /non-empty/);
      bad([...h, ...h, ...h], /at most 4/);
      bad([{ role: 'user', content: 'a' }], /end with an assistant/);
      bad([{ role: 'assistant', content: 'a' }, { role: 'user', content: 'b' }], /alternate/);
      bad([{ role: 'user', content: 'x'.repeat(501) }, h[1]], /longer than 500/);
      bad([h[0], { role: 'assistant', content: 'x'.repeat(2001) }], /longer than 2000/);
      bad([{ role: 'system', content: 'a' }, h[1]], /"role" must be one of/);
      bad([{ ...h[0], extra: 1 }, h[1]], /unexpected field/);
    });
    test('accepts boundary lengths', () => {
      const ok = [{ role: 'user', content: 'x'.repeat(500) }, { role: 'assistant', content: 'y'.repeat(2000) }];
      expect(validateQuestions([{ ...base, history: ok }])[0]!.history).toHaveLength(2);
    });
  });
});
