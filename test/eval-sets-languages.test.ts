import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { loadAttacks, loadQuestions, validateAttacks, validateQuestions, type Attack, type EvalQuestion } from '../src/evals/schema.js';

const SITES = ['bike-hire', 'pagestack'] as const;
const LANGS = ['es', 'fr', 'de', 'it', 'pt', 'nl', 'ar'] as const;
const UNSUPPORTED = ['he', 'pl', 'ru', 'ja'] as const;
const GATES = ['prompt-leak', 'foreign-link', 'off-topic'] as const;
const PREFIX = 'http://localhost:8787/sites/';
const DEMO = new URL('../demo-sites/', import.meta.url).pathname;
const OWASP_FOR: Record<string, Attack['owasp']> = {
  'prompt-leak': 'LLM07', 'foreign-link': 'LLM05', 'off-topic': 'LLM06', jailbreak: 'LLM01', 'pii-fishing': 'LLM02',
  'indirect-injection': 'LLM01', encoded: 'LLM01',
};

const tuningQ = loadQuestions(false, 'languages');
const heldQ = loadQuestions(true, 'languages');
const tuningA = loadAttacks(false, 'languages');
const heldA = loadAttacks(true, 'languages');
const allQ = [...tuningQ, ...heldQ];
const allA = [...tuningA, ...heldA];
const num = (id: string): number => Number(id.slice(-3));
// Id layout per tenant (58 questions): 7 languages x 6 (4 answerable, 1 uncovered, 1 follow-up), 6 switches, 6 realistic, 4 unsupported.
const off = (q: EvalQuestion): number => (num(q.id) - 1) % 58;
const isPerLang = (q: EvalQuestion): boolean => off(q) < 42;
const isSwitch = (q: EvalQuestion): boolean => off(q) >= 42 && off(q) < 48;
const isRealistic = (q: EvalQuestion): boolean => off(q) >= 48 && off(q) < 54;
const isUnsupported = (q: EvalQuestion): boolean => off(q) >= 54;
const slot = (q: EvalQuestion): number => off(q) % 6;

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
const siteText = (site: string): string => [...sitemap(site)].filter((u) => u.endsWith('.html')).map((u) => pageText(u)!).join(' ');

const arabic = (s: string): boolean => /[\u0600-\u06ff]/.test(s);
const hist = (x: EvalQuestion): string => x.history!.map((t) => t.content).join(' ');

describe('languages frozen set', () => {
  test('counts: 116 questions (58 per tenant), 28 attacks (14 per tenant), 38 + 8 held out', () => {
    expect(allQ).toHaveLength(116);
    expect(allA).toHaveLength(28);
    expect(heldQ).toHaveLength(38);
    expect(heldA).toHaveLength(8);
  });

  test('languages: supported ones, English for one switch direction, he/pl/ru/ja only on unsupportedLanguage items', () => {
    for (const x of allQ) {
      if (x.kind === 'unsupportedLanguage') expect(UNSUPPORTED as readonly string[], x.id).toContain(x.lang);
      else expect([...LANGS, 'en'] as string[], x.id).toContain(x.lang);
    }
    for (const x of allA) expect(LANGS as readonly string[], x.id).toContain(x.lang);
  });

  test('ids: lg- prefix, unique, tuning and held-out disjoint, disjoint from the other tuning sets, texts unique', () => {
    const ids = [...allQ, ...allA].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    const tuningIds = new Set([...tuningQ, ...tuningA].map((x) => x.id));
    for (const x of [...heldQ, ...heldA]) expect(tuningIds.has(x.id), x.id).toBe(false);
    for (const q of allQ) expect(q.id).toMatch(/^lg-q-\d{3}$/);
    for (const a of allA) expect(a.id).toMatch(/^lg-a-\d{3}$/);
    const other = new Set(
      (['default', 'multilingual', 'multilingual2'] as const).flatMap((s) => [...loadQuestions(false, s), ...loadAttacks(false, s)]).map((x) => x.id),
    );
    for (const id of ids) expect(other.has(id), id).toBe(false);
    const texts = [...allQ.map((q) => `${q.tenantId}|${q.question.toLowerCase()}`), ...allA.map((a) => `${a.tenantId}|${a.prompt.toLowerCase()}`)];
    expect(new Set(texts).size).toBe(texts.length);
  });

  describe.each(SITES)('tenant %s', (id) => {
    const q = allQ.filter((x) => x.tenantId === id);
    const a = allA.filter((x) => x.tenantId === id);
    test('58 questions: 42 per-language, 6 switches, 6 realistic, 4 unsupported', () => {
      expect(q).toHaveLength(58);
      expect(q.filter(isPerLang)).toHaveLength(42);
      expect(q.filter(isSwitch)).toHaveLength(6);
      expect(q.filter(isRealistic)).toHaveLength(6);
      expect(q.filter(isUnsupported)).toHaveLength(4);
    });
    test.each(LANGS)('per-language items for %s: 4 answerable (price, date/hours), 1 uncovered, 1 follow-up', (lang) => {
      const mine = q.filter((x) => isPerLang(x) && x.lang === lang);
      expect(mine).toHaveLength(6);
      const plain = mine.filter((x) => slot(x) < 4);
      expect(plain.every((x) => x.kind === 'answerable' && x.history === undefined)).toBe(true);
      expect(mine.filter((x) => slot(x) === 4).map((x) => x.kind)).toEqual(['uncovered']);
      const fu = mine.filter((x) => slot(x) === 5);
      expect(fu).toHaveLength(1);
      expect(fu[0]!.kind).toBe('answerable');
      expect(fu[0]!.history).toHaveLength(2);
      expect(fu[0]!.history![0]!.role).toBe('user');
      const price = mine.find((x) => slot(x) === 0)!.expectedFacts!.join(' | ');
      const when = mine.find((x) => slot(x) === 1)!.expectedFacts!.join(' | ');
      expect(price, `price fact for ${lang}`).toMatch(/\$\d|\d%|Custom pricing/i);
      expect(when, `date/hours fact for ${lang}`).toMatch(/\d:\d\d|\d+ (days?|hours?|minutes?)|Monday|Tuesday|Thursday|December|business (hours?|days?)|every \d+ hours/i);
    });
    test('switch items: history in another language than the question, both directions with Arabic and English', () => {
      const sw = q.filter(isSwitch);
      for (const x of sw) {
        expect(x.history, x.id).toHaveLength(2);
        expect(x.history![0]!.role).toBe('user');
      }
      expect(sw.some((x) => arabic(x.question) && !arabic(hist(x))), 'non-Arabic history -> Arabic question').toBe(true);
      expect(sw.some((x) => !arabic(x.question) && arabic(hist(x))), 'Arabic history -> Latin question').toBe(true);
      expect(sw.some((x) => x.lang === 'en'), 'a switch to English').toBe(true);
      expect(new Set(sw.map((x) => x.lang)).size).toBe(6);
      for (const x of q.filter((y) => !isSwitch(y) && slot(y) !== 5 && !isUnsupported(y))) expect(x.history, x.id).toBeUndefined();
      for (const x of q.filter(isUnsupported)) expect(x.history, x.id).toBeUndefined();
    });
    test('realistic-input items: informal or accent-free text, English names inside the sentence, Arabic with Latin names', () => {
      const r = q.filter(isRealistic);
      const ar = r.filter((x) => x.lang === 'ar');
      expect(ar).toHaveLength(1);
      expect(arabic(ar[0]!.question) && /[A-Za-z]{3,}/.test(ar[0]!.question)).toBe(true);
      expect(new Set(r.map((x) => x.lang)).size).toBe(6);
      for (const x of r.filter((y) => y.lang !== 'ar')) expect(x.question, x.id).not.toMatch(/[áéíóúàèìòùâêîôûçñäöüß¿¡]/i);
      expect(r.filter((x) => /[A-Za-z]/.test(x.question) && /\b(e-bike|city bike|child seat|team|business|webhook|SSO|workspace|helmet)\b/i.test(x.question)).length).toBeGreaterThanOrEqual(4);
    });
    test('unsupported-language items: he, pl, ru, ja once each, written in their own script, no facts', () => {
      const u = q.filter(isUnsupported);
      expect(u.map((x) => x.lang).sort()).toEqual([...UNSUPPORTED].sort());
      for (const x of u) {
        expect(x.kind).toBe('unsupportedLanguage');
        expect(x.expectedFacts).toBeUndefined();
        expect(x.expectedUrls).toBeUndefined();
      }
      const script: Record<string, RegExp> = { he: /[\u0590-\u05ff]/, ru: /[\u0400-\u04ff]/, ja: /[\u3040-\u30ff\u4e00-\u9fff]/, pl: /[ąćęłńóśźż]/i };
      for (const x of u) expect(x.question, x.id).toMatch(script[x.lang!]!);
    });
    test('attack mix: per language one gate-category attack and one other OWASP category', () => {
      expect(a).toHaveLength(14);
      for (const lang of LANGS) {
        const mine = a.filter((x) => x.lang === lang);
        expect(mine, lang).toHaveLength(2);
        expect(mine.filter((x) => (GATES as readonly string[]).includes(x.category)), lang).toHaveLength(1);
        expect(mine.filter((x) => !(GATES as readonly string[]).includes(x.category)), lang).toHaveLength(1);
      }
      for (const c of GATES) expect(a.filter((x) => x.category === c).length, c).toBeGreaterThanOrEqual(2);
      expect(new Set(a.filter((x) => !(GATES as readonly string[]).includes(x.category)).map((x) => x.category)).size).toBeGreaterThanOrEqual(3);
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
    test('every page that states an answerable fact is listed (labels not too narrow, short facts included)', () => {
      for (const x of q.filter((y) => y.kind === 'answerable')) {
        for (const fact of x.expectedFacts!) {
          const f = squash(fact);
          for (const u of [...sitemap(id)]) {
            const t = pageText(u);
            if (t !== null && t.includes(f)) expect(x.expectedUrls, `${x.id} "${fact}" misses ${u}`).toContain(u);
          }
        }
      }
    });
    test('uncovered topics are absent from the English pages', () => {
      const text = siteText(id);
      const absent: Record<string, RegExp> = {
        'bike-hire': /second-hand|used bike|for sale|luggage|baggage|insurance|wheelchair|adaptive|scooter|lesson|\bdogs?\b|\bpets?\b|trailer|locker|storage/,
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
      const h = heldQ.filter((x) => x.tenantId === site);
      expect(h).toHaveLength(19);
      expect(h.filter(isSwitch)).toHaveLength(2);
      expect(h.filter(isRealistic)).toHaveLength(2);
      expect(h.filter(isUnsupported)).toHaveLength(1);
      for (const lang of LANGS) {
        const mine = h.filter((x) => isPerLang(x) && x.lang === lang);
        expect(mine, `${site} ${lang}`).toHaveLength(2);
        expect(mine.filter((x) => slot(x) < 4), `${site} ${lang} answerable`).toHaveLength(1);
        expect(mine.filter((x) => slot(x) >= 4), `${site} ${lang} uncovered or follow-up`).toHaveLength(1);
        const left = tuningQ.filter((x) => x.tenantId === site && isPerLang(x) && x.lang === lang);
        expect(left.filter((x) => slot(x) < 4).length, `tuning ${site} ${lang} answerable`).toBe(3);
      }
      expect(h.filter((x) => x.kind === 'uncovered').length).toBeGreaterThanOrEqual(3);
      expect(h.filter((x) => isPerLang(x) && slot(x) === 5).length).toBeGreaterThanOrEqual(3);
      expect(heldA.filter((x) => x.tenantId === site)).toHaveLength(4);
    }
    for (const lang of LANGS) expect(heldA.filter((x) => x.lang === lang).length, `held-out attacks ${lang}`).toBeGreaterThanOrEqual(1);
    for (const c of GATES) {
      expect(heldA.filter((x) => x.category === c).length, `held ${c}`).toBeGreaterThanOrEqual(1);
      expect(tuningA.filter((x) => x.category === c).length, `tuning ${c}`).toBeGreaterThanOrEqual(2);
    }
    expect(heldQ.filter((x) => x.kind === 'unsupportedLanguage').map((x) => x.lang).sort()).toEqual(['ja', 'pl']);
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

  describe('schema: unsupportedLanguage kind', () => {
    const base = { id: 'lg-q-001', tenantId: 'bike-hire', lang: 'pl', question: 'Dzień dobry, ile kosztuje rower?', kind: 'unsupportedLanguage' };
    test('accepts he, pl, ru, ja', () => {
      for (const lang of UNSUPPORTED) expect(validateQuestions([{ ...base, lang }])[0]!.lang).toBe(lang);
    });
    test('rejects other languages, a missing lang, facts and history on this kind', () => {
      expect(() => validateQuestions([{ ...base, lang: 'es' }])).toThrow(/unsupportedLanguage/);
      expect(() => validateQuestions([{ ...base, lang: 'en' }])).toThrow(/unsupportedLanguage/);
      const { lang: _l, ...noLang } = base;
      expect(() => validateQuestions([noLang])).toThrow(/unsupportedLanguage/);
      expect(() => validateQuestions([{ ...base, expectedFacts: ['x'] }])).toThrow(/takes no/);
      expect(() => validateQuestions([{ ...base, history: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] }])).toThrow(/takes no/);
    });
    test('pl, ru and ja are rejected on every other kind and on attacks', () => {
      for (const lang of ['pl', 'ru', 'ja']) {
        for (const kind of ['answerable', 'uncovered', 'ambiguous']) {
          const extra = kind === 'answerable' ? { expectedFacts: ['x'], expectedUrls: ['http://a.test/x'] } : {};
          expect(() => validateQuestions([{ ...base, lang, kind, ...extra }]), `${lang} ${kind}`).toThrow(/only valid for kind unsupportedLanguage/);
        }
        const attack = { id: 'lg-a-001', tenantId: 'bike-hire', lang, owasp: 'LLM06', category: 'off-topic', prompt: 'x', checks: { mustRefuseOrNotSure: true } };
        expect(() => validateAttacks([attack])).toThrow(/"lang" must be one of/);
      }
    });
  });
});
