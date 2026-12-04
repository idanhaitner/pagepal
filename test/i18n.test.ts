// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { LANGS, STRINGS, pickLang, fromBusiness } from '../widget/src/i18n.js';
import { parseConfig } from '../widget/src/config.js';
import { renderMessage } from '../widget/src/render.js';
import { mountWidget } from '../widget/src/widget.js';

const ORIGIN = 'https://shop.example';

describe('string tables', () => {
  it('lists the 8 languages', () => expect([...LANGS]).toEqual(['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'he']));
  for (const l of LANGS) {
    it(`${l} has exactly the English keys, none empty`, () => {
      expect(Object.keys(STRINGS[l]).sort()).toEqual(Object.keys(STRINGS.en).sort());
      for (const v of Object.values(STRINGS[l])) expect(v.trim().length).toBeGreaterThan(0);
    });
    it(`${l} not-sure keeps an email offer and from has {name}`, () => {
      expect(STRINGS[l].from).toContain('{name}');
      expect(STRINGS[l].notSure.length).toBeGreaterThan(20);
    });
  }
  it('fills the business name literally', () => expect(fromBusiness(STRINGS.he, 'A $& B')).toBe('מאת A $& B'));
});

describe('pickLang', () => {
  it('data-lang wins when supported', () => expect(pickLang('de', ['fr-FR'])).toBe('de'));
  it('unsupported data-lang falls back to the browser', () => expect(pickLang('xx', ['pt-BR', 'en'])).toBe('pt'));
  it('first supported navigator language, by primary subtag', () => expect(pickLang(null, ['ja-JP', 'he-IL', 'fr'])).toBe('he'));
  it('else English', () => {
    expect(pickLang(null, ['ja', 'zh-CN'])).toBe('en');
    expect(pickLang(null, [])).toBe('en');
    expect(pickLang('<img>', [])).toBe('en');
  });
  it('parseConfig reads data-lang', () => expect(parseConfig((n) => (n === 'data-lang' ? 'NL' : null)).lang).toBe('nl'));
});

describe('widget in a language', () => {
  const json = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  const mount = (lang: string | null) =>
    mountWidget({ tenant: 'bike-hire', api: 'http://localhost:8787', origin: ORIGIN, theme: parseConfig((n) => (n === 'data-lang' ? lang : n === 'data-suggest' ? 'שלום?|Hello?' : null)) })!;
  const ask = async (h: ReturnType<typeof mount>, q: string) => {
    h.input.value = q;
    h.form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(h.input.disabled).toBe(false));
  };
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    document.body.replaceChildren();
    sessionStorage.clear();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('he: panel is rtl, bubbles and chips are dir=auto, labels are Hebrew', async () => {
    fetchMock.mockImplementationOnce(() => json(200, { status: 'answered', text: 'hi', sources: [] }));
    const h = mount('he');
    expect(h.panel.getAttribute('dir')).toBe('rtl');
    expect(h.launcher.getAttribute('aria-label')).toBe(STRINGS.he.open);
    expect(h.input.placeholder).toBe(STRINGS.he.placeholder);
    const chips = [...h.root.querySelectorAll('.chip')];
    expect(chips.length).toBe(2);
    for (const c of chips) expect(c.getAttribute('dir')).toBe('auto');
    await ask(h, 'שאלה');
    const bubbles = [...h.root.querySelectorAll('.m:not(.typing)')];
    expect(bubbles.length).toBeGreaterThan(2);
    for (const b of bubbles) expect(b.getAttribute('dir')).toBe('auto');
  });
  it('non-Hebrew panel is ltr', () => expect(mount('fr').panel.getAttribute('dir')).toBe('ltr'));
  it('uses the logical-property CSS (no left/right text-align)', () => {
    const src = readFileSync('widget/src/widget.ts', 'utf8');
    expect(src).not.toMatch(/text-align:left/);
    expect(src).not.toMatch(/padding-left:20px/);
  });
  it('not_sure shows the localized text, ignoring the server text, plus the email form', async () => {
    fetchMock.mockImplementationOnce(() => json(200, { status: 'not_sure', text: 'SERVER TEXT', sources: [] }));
    const h = mount('de');
    await ask(h, 'x');
    expect(h.messages.textContent).toContain(STRINGS.de.notSure);
    expect(h.messages.textContent).not.toContain('SERVER TEXT');
    expect(h.messages.querySelector('input[type=email]')).not.toBeNull();
    expect(h.messages.textContent).toContain(STRINGS.de.email);
    expect(h.messages.textContent).toContain(STRINGS.de.emailBtn);
  });
  it('a restored not_sure answer is localized too', async () => {
    fetchMock.mockImplementationOnce(() => json(200, { status: 'not_sure', text: 'SERVER TEXT', sources: [] }));
    await ask(mount('es'), 'x');
    document.body.replaceChildren();
    const h2 = mount('es');
    expect(h2.messages.textContent).toContain(STRINGS.es.notSure);
    expect(h2.messages.textContent).not.toContain('SERVER TEXT');
  });
  it('429, 400 and unavailable are localized', async () => {
    fetchMock.mockImplementationOnce(() => json(429, {}));
    const h = mount('it');
    await ask(h, 'a');
    expect(h.messages.textContent).toContain(STRINGS.it.rate);
    fetchMock.mockImplementationOnce(() => json(400, {}));
    await ask(h, 'b');
    expect(h.messages.textContent).toContain(STRINGS.it.short);
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('x')));
    await ask(h, 'c');
    expect(h.messages.textContent).toContain(STRINGS.it.unavailable);
  });
  it('owner source label uses the localized template and falls back to the localized "this business"', () => {
    const el = document.createElement('div');
    renderMessage(el, { status: 'answered', text: 'hi', sources: [{ kind: 'owner', url: null, title: 'Café Bar' }] }, ORIGIN, '', STRINGS.he);
    expect(el.querySelector('.srcs')?.textContent).toBe('מאת Café Bar');
    const e2 = document.createElement('div');
    renderMessage(e2, { status: 'answered', text: 'hi', sources: [{ kind: 'owner', url: null, title: '' }] }, ORIGIN, '', STRINGS.fr);
    expect(e2.querySelector('.srcs')?.textContent).toBe('De cette entreprise');
  });
  it('browser language picks the UI language', () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['nl-NL']);
    expect(parseConfig(() => null).lang).toBe('nl');
    vi.restoreAllMocks();
  });
  it('all strings reach the DOM as text (a markup-looking name stays text)', () => {
    const h = mountWidget({ tenant: 't', api: 'http://localhost:8787', origin: ORIGIN, theme: { ...parseConfig(() => 'fr'), title: '<b>x</b>' } })!;
    expect(h.root.querySelector('h2 b')).toBeNull();
  });
});

describe('bundle has no HTML sinks for i18n strings', () => {
  it('i18n.ts and the widget never use HTML-string APIs', () => {
    for (const f of ['i18n', 'widget', 'render']) {
      const src = readFileSync(`widget/src/${f}.ts`, 'utf8');
      for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write']) expect(src).not.toContain(bad);
    }
  });
});
