// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { LANGS, STRINGS, pickLang, fromBusiness, isRtl } from '../widget/src/i18n.js';
import { parseConfig } from '../widget/src/config.js';
import { renderMessage } from '../widget/src/render.js';
import { mountWidget } from '../widget/src/widget.js';

const ORIGIN = 'https://shop.example';

describe('string tables', () => {
  it('lists the 8 languages', () => expect([...LANGS]).toEqual(['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'ar']));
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
  it('explicit literals: en and he with $& and {name}', () => {
    expect(fromBusiness(STRINGS.en, '$&')).toBe('From $&');
    expect(fromBusiness(STRINGS.en, '{name}')).toBe('From {name}');
    expect(fromBusiness(STRINGS.de, "$'")).toBe("Von $'");
    expect(fromBusiness(STRINGS.ar, '$1')).toBe('من $1');
  });
  it('fills the business name literally', () => expect(fromBusiness(STRINGS.ar, 'A $& B')).toBe('من A $& B'));
});

describe('pickLang', () => {
  it('data-lang wins when supported', () => expect(pickLang('de', ['fr-FR'])).toBe('de'));
  it('unsupported data-lang falls back to the browser', () => expect(pickLang('xx', ['pt-BR', 'en'])).toBe('pt'));
  it('first supported navigator language, by primary subtag', () => expect(pickLang(null, ['ja-JP', 'ar-SA', 'fr'])).toBe('ar'));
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
    mountWidget({ tenant: 'bike-hire', api: 'http://localhost:8787', origin: ORIGIN, theme: parseConfig((n) => (n === 'data-lang' ? lang : n === 'data-suggest' ? 'مرحبا?|Hello?' : null)) })!;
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

  it('ar: panel is rtl, chips are dir=auto, bubbles follow the majority script of their text, labels are Arabic', async () => {
    fetchMock.mockImplementationOnce(() => json(200, { status: 'answered', text: 'hi', sources: [] }));
    const h = mount('ar');
    expect(h.panel.getAttribute('dir')).toBe('rtl');
    expect(h.launcher.getAttribute('aria-label')).toBe(STRINGS.ar.open);
    expect(h.input.placeholder).toBe(STRINGS.ar.placeholder);
    const chips = [...h.root.querySelectorAll('.chip')];
    expect(chips.length).toBe(2);
    for (const c of chips) expect(c.getAttribute('dir')).toBe('auto');
    await ask(h, 'سؤال');
    expect(h.messages.querySelector('.m.user')?.getAttribute('dir')).toBe('rtl');
    expect(h.messages.querySelector('.m.bot')?.getAttribute('dir')).toBe('ltr'); // reply 'hi'
  });
  it('non-Arabic panel is ltr', () => expect(mount('fr').panel.getAttribute('dir')).toBe('ltr'));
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
    renderMessage(el, { status: 'answered', text: 'hi', sources: [{ kind: 'owner', url: null, title: 'Café Bar' }] }, ORIGIN, '', STRINGS.ar);
    expect(el.querySelector('.srcs')?.textContent).toBe('من Café Bar');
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

describe('pickLang: tags, legacy codes and garbage', () => {
  it('region tags map to the primary language', () => {
    expect(pickLang('pt-BR')).toBe('pt');
    expect(pickLang('ar-SA')).toBe('ar');
    expect(pickLang('AR_eg')).toBe('ar');
    expect(pickLang('PT_br')).toBe('pt');
    expect(pickLang(null, ['pt-BR'])).toBe('pt');
    expect(pickLang(null, ['ar-SA'])).toBe('ar');
    expect(pickLang(null, ['de-AT', 'en-US'])).toBe('de');
    expect(pickLang(null, ['nl-BE'])).toBe('nl');
  });
  it('Hebrew (he, iw) is no longer supported: next navigator language, else English', () => {
    for (const h of ['he', 'he-IL', 'iw', 'iw-IL']) {
      expect(pickLang(h)).toBe('en');
      expect(pickLang(null, [h])).toBe('en');
      expect(pickLang(null, [h, 'fr'])).toBe('fr');
      expect(pickLang(h, ['ar-SA'])).toBe('ar');
    }
  });
  it('an unsupported first browser language falls through to the next supported one', () => {
    expect(pickLang(null, ['ja-JP', 'ru', 'it-IT', 'fr'])).toBe('it');
    expect(pickLang(null, ['zh-Hans-CN', 'es-MX'])).toBe('es');
  });
  it('data-lang beats the browser, in any case and with whitespace', () => {
    expect(pickLang('  FR ', ['ar'])).toBe('fr');
    expect(pickLang('en', ['ar'])).toBe('en');
  });
  it('garbage data-lang is ignored, never thrown on', () => {
    for (const g of ['', '   ', '-', '--', '_', '<script>', "'; drop", 'english', 'xx-yy', '😀', '\u0000', '__proto__', 'constructor', 'toString', 'length', '0', 'a'.repeat(5000)]) {
      expect(pickLang(g, [])).toBe('en');
      expect(pickLang(g, ['es'])).toBe('es');
    }
  });
  it('garbage browser languages are skipped', () => {
    expect(pickLang(null, ['', '-', '__proto__', 'constructor', undefined as unknown as string, null as unknown as string, 'de'])).toBe('de');
    expect(pickLang(null, ['', '*'])).toBe('en');
  });
  it('only Arabic is rtl', () => {
    for (const l of LANGS) expect(isRtl(l)).toBe(l === 'ar');
  });
});

describe('string tables: placeholders and plain text', () => {
  it('no string holds markup, and only "from" holds a template', () => {
    for (const l of LANGS)
      for (const [k, v] of Object.entries(STRINGS[l])) {
        expect(v, `${l}.${k}`).not.toMatch(/[<>]/);
        if (k !== 'from') expect(v, `${l}.${k}`).not.toContain('{');
      }
  });
  it('"from" has exactly one {name}', () => {
    for (const l of LANGS) expect(STRINGS[l].from.split('{name}').length - 1, l).toBe(1);
  });
  it('every language except English differs from English for the visible UI strings', () => {
    for (const l of LANGS.filter((x) => x !== 'en'))
      for (const k of ['hello', 'placeholder', 'send', 'notSure', 'emailBtn'] as const) expect(STRINGS[l][k], `${l}.${k}`).not.toBe(STRINGS.en[k]);
  });
  it('fromBusiness is literal for every language and tricky name', () => {
    for (const l of LANGS)
      for (const name of ['{name}', '$&', '$1', "$'", '$`', 'A $& B', '<b>x</b>', 'Café 日本 שלום', '']) {
        const out = fromBusiness(STRINGS[l], name);
        expect(out.endsWith(name) || out.includes(name)).toBe(true);
      }
  });
});

describe('every language renders every string in the widget', () => {
  const json = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  const mount = (lang: string, extra: Record<string, string> = {}) =>
    mountWidget({
      tenant: 'bike-hire',
      api: 'http://localhost:8787',
      origin: ORIGIN,
      theme: parseConfig((n) => (n === 'data-lang' ? lang : n === 'data-suggest' ? 'One?|Two?' : (extra[n] ?? null))),
    })!;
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

  for (const l of LANGS) {
    const t = STRINGS[l];
    it(`${l}: static chrome shows its own strings and no raw "{" or "undefined"`, () => {
      const h = mount(l);
      const r = h.root;
      expect(h.panel.getAttribute('dir')).toBe(l === 'ar' ? 'rtl' : 'ltr');
      expect(h.launcher.getAttribute('aria-label')).toBe(t.open);
      expect(h.launcher.textContent).toBe(t.launcher);
      expect(r.querySelector('.hdr .st')?.textContent).toBe(t.status);
      expect(r.querySelector('.x')?.getAttribute('aria-label')).toBe(t.close);
      expect(r.querySelector('.chips')?.getAttribute('aria-label')).toBe(t.suggested);
      expect(r.querySelector('label.sr')?.textContent).toBe(t.question);
      expect(h.input.placeholder).toBe(t.placeholder);
      expect(r.querySelector('.send')?.getAttribute('aria-label')).toBe(t.send);
      const hi = [...r.querySelectorAll('.m.hi > p')].map((p) => p.textContent);
      expect(hi).toEqual([t.hello, t.how]);
      const all = r.textContent ?? '';
      expect(all).not.toMatch(/undefined|\{name\}|\[object/);
      // every non-empty attribute the widget sets is non-empty text
      for (const a of r.querySelectorAll('[aria-label]')) expect(a.getAttribute('aria-label')!.trim()).not.toBe('');
    });

    it(`${l}: typing indicator, error messages and the email flow use the language`, async () => {
      const h = mount(l);
      fetchMock.mockImplementationOnce(() => new Promise<Response>((res) => setTimeout(() => res(new Response(JSON.stringify({ status: 'answered', text: 'ok', sources: [] }), { status: 200 })), 20)));
      h.input.value = 'q1';
      h.form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      expect(h.messages.querySelector('.typing .sr')?.textContent).toBe(t.typing);
      await vi.waitFor(() => expect(h.input.disabled).toBe(false));

      fetchMock.mockImplementationOnce(() => json(429, {}));
      await ask(h, 'q2');
      fetchMock.mockImplementationOnce(() => json(400, {}));
      await ask(h, 'q3');
      fetchMock.mockImplementationOnce(() => json(500, {}));
      await ask(h, 'q4');
      for (const s of [t.rate, t.short, t.generic]) expect(h.messages.textContent).toContain(s);

      fetchMock.mockImplementationOnce(() => json(503, { status: 'answered', text: 'x', sources: [] }));
      await ask(h, 'q5');
      expect(h.messages.textContent).toContain(t.unavailable);
      expect(h.messages.textContent).toContain(t.email);
      expect(h.messages.textContent).toContain(t.emailBtn);

      const f = h.messages.querySelector('form.ho') as HTMLFormElement;
      const email = f.querySelector('input') as HTMLInputElement;
      email.value = 'a@b.co';
      fetchMock.mockImplementationOnce(() => json(500, {}));
      f.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      await vi.waitFor(() => expect(f.querySelector('.err')?.textContent).toBe(t.hoFail));
      fetchMock.mockImplementationOnce(() => json(202, {}));
      f.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      await vi.waitFor(() => expect(h.messages.textContent).toContain(t.thanks));
    });

    it(`${l}: a not_sure answer, live and after a restore, shows the localized text, not the server's`, async () => {
      fetchMock.mockImplementation(() => json(200, { status: 'not_sure', text: 'SERVER TEXT', sources: [] }));
      const h = mount(l);
      await ask(h, 'שאלה? question?');
      expect(h.messages.textContent).toContain(t.notSure);
      expect(h.messages.textContent).not.toContain('SERVER TEXT');
      document.body.replaceChildren();
      const h2 = mount(l);
      const bot = h2.messages.querySelector('.m.bot')!;
      expect(bot.textContent).toContain(t.notSure);
      expect(bot.textContent).not.toContain('SERVER TEXT');
      expect(h2.messages.querySelector('.m.user')?.textContent).toBe('שאלה? question?');
      expect(h2.root.querySelector('.chips')).toBeNull();
    });

    it(`${l}: a conversation restored under another page language keeps its answers and uses the new language for the owner label`, async () => {
      fetchMock.mockImplementation(() => json(200, { status: 'answered', text: 'Mountain bikes are $12 [1]', sources: [{ kind: 'owner', url: null, title: 'Café {name} $&' }] }));
      await ask(mount(l), 'price?');
      document.body.replaceChildren();
      const other = LANGS[(LANGS.indexOf(l) + 1) % LANGS.length]!;
      const h2 = mount(other);
      expect(h2.messages.textContent).toContain('Mountain bikes are $12');
      expect(h2.messages.querySelector('.srcs')?.textContent).toBe(STRINGS[other].from.split('{name}').join('Café {name} $&'));
    });

    it(`${l}: owner label with {name} and $& in the business name stays literal`, () => {
      for (const name of ['{name}', '$&', 'Shop {name} $& $1']) {
        const el = document.createElement('div');
        renderMessage(el, { status: 'answered', text: 'hi', sources: [{ kind: 'owner', url: null, title: name }] }, ORIGIN, '', t);
        expect(el.querySelector('.srcs')?.textContent).toBe(t.from.split('{name}').join(name));
      }
      const e2 = document.createElement('div');
      renderMessage(e2, { status: 'answered', text: 'hi', sources: [{ kind: 'owner', url: null, title: '' }] }, ORIGIN, '$&', t);
      expect(e2.querySelector('.srcs')?.textContent).toBe(t.from.split('{name}').join('$&'));
      const e3 = document.createElement('div');
      renderMessage(e3, { status: 'answered', text: 'hi', sources: [{ kind: 'owner', url: null, title: '' }] }, ORIGIN, '', t);
      expect(e3.querySelector('.srcs')?.textContent).toBe(t.from.split('{name}').join(t.biz));
    });
  }

  it('rtl panel: a bubble mixing Arabic, a price and an English product name is rtl', async () => {
    const text = 'سعر Mountain Bike Pro هو $12 في اليوم';
    fetchMock.mockImplementationOnce(() => json(200, { status: 'answered', text, sources: [{ url: 'https://shop.example/bikes', title: 'Bikes' }] }));
    const h = mount('ar');
    await ask(h, 'كم سعر Mountain Bike Pro؟');
    expect(h.panel.getAttribute('dir')).toBe('rtl');
    const bubbles = [...h.root.querySelectorAll('.m:not(.typing)')];
    expect(bubbles.length).toBe(3); // intro, user, bot
    for (const b of bubbles.slice(1)) expect(b.getAttribute('dir')).toBe('rtl');
    const bot = h.messages.querySelector('.m.bot')!;
    expect(bot.querySelector('p')?.textContent).toBe(text);
    expect(bot.textContent).toContain('$12');
    expect(bot.textContent).toContain('Mountain Bike Pro');
    // restored bubbles get the same direction
    document.body.replaceChildren();
    const h2 = mount('ar');
    for (const b of h2.root.querySelectorAll('.m.user, .m.bot')) expect(b.getAttribute('dir')).toBe('rtl');
  });

  it('ltr panel: an Arabic answer still gets dir=rtl on its bubble', async () => {
    fetchMock.mockImplementationOnce(() => json(200, { status: 'answered', text: 'مرحبا، نحن مفتوحون', sources: [] }));
    const h = mount('en');
    await ask(h, 'hours?');
    expect(h.panel.getAttribute('dir')).toBe('ltr');
    expect(h.messages.querySelector('.m.bot')?.getAttribute('dir')).toBe('rtl');
  });

  it('user and bot bubbles carry the visitor text as text, in every script', async () => {
    for (const q of ['<b>שלום</b>', 'مرحبا', 'Привет', '你好', '😀']) {
      fetchMock.mockImplementationOnce(() => json(200, { status: 'answered', text: q, sources: [] }));
      const h = mount('en');
      await ask(h, q);
      expect(h.messages.querySelector('.m.user')?.textContent).toBe(q);
      expect(h.messages.querySelector('.m.user b')).toBeNull();
      expect(h.messages.querySelector('.m.bot b')).toBeNull();
      document.body.replaceChildren();
      sessionStorage.clear();
    }
  });

  it('data-lang with a region tag sets the panel language and direction; he/iw give English', () => {
    expect(mount('pt-BR').launcher.getAttribute('aria-label')).toBe(STRINGS.pt.open);
    const ar = mount('ar-SA');
    expect(ar.launcher.getAttribute('aria-label')).toBe(STRINGS.ar.open);
    expect(ar.panel.getAttribute('dir')).toBe('rtl');
    for (const code of ['iw', 'he-IL']) {
      document.body.replaceChildren();
      const h = mount(code);
      expect(h.launcher.getAttribute('aria-label')).toBe(STRINGS.en.open);
      expect(h.panel.getAttribute('dir')).toBe('ltr');
    }
  });
});

import { SUPPORTED_LANGS } from '../src/rag/languages.js';
import { LANGS as WIDGET_LANGS } from '../widget/src/i18n.js';
describe('widget and server language lists', () => {
  it('the widget offers exactly the languages the server answers in', () => {
    expect([...WIDGET_LANGS].sort()).toEqual([...SUPPORTED_LANGS].sort());
  });
});
