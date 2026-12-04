// @vitest-environment happy-dom
import { gzipSync } from 'node:zlib';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildWidget } from '../scripts/build-widget.js';
import { renderMessage, type WidgetAnswer } from '../widget/src/render.js';
import { mountWidget } from '../widget/src/widget.js';
import { contrast, DARK_BG, DEFAULT_ACCENT, parseConfig } from '../widget/src/config.js';

const ORIGIN = 'https://shop.example';
const ans = (text: string, sources: any[] = []): WidgetAnswer => ({
  status: 'answered',
  text,
  sources,
});
const render = (a: WidgetAnswer) => {
  const el = document.createElement('div');
  renderMessage(el, a, ORIGIN);
  return el;
};

describe('renderMessage', () => {
  it('creates no img from html in text', () => {
    const el = render(ans('<img src=x onerror=alert(1)>'));
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>');
  });
  it('owner source renders a plain label, no a', () => {
    const el = render(ans('hi', [{ kind: 'owner', url: null, title: '<b>x</b>' }]));
    expect(el.querySelector('a')).toBeNull();
    expect(el.querySelector('b')).toBeNull();
    expect(el.querySelector('.srcs')?.textContent).toBe('From <b>x</b>');
    const e2 = document.createElement('div');
    renderMessage(e2, ans('hi', [{ kind: 'owner', url: null, title: '' }]), ORIGIN, 'Shop Chat');
    expect(e2.querySelector('.srcs')?.textContent).toBe('From Shop Chat');
    expect(render(ans('hi', [{ kind: 'owner', url: null, title: '' }])).querySelector('.srcs')?.textContent).toBe('From this business');
  });
  it('unknown kind ignored; missing kind still a page link', () => {
    const el = render(ans('hi', [{ kind: 'weird', url: 'https://shop.example/a', title: 'A' }, { url: 'https://shop.example/faq', title: 'FAQ' }]));
    expect(el.querySelectorAll('a').length).toBe(1);
    expect(el.querySelector('a')?.getAttribute('href')).toBe('https://shop.example/faq');
  });
  it('javascript: source creates no a', () => {
    expect(render(ans('hi', [{ url: 'javascript:alert(1)', title: 'x' }])).querySelector('a')).toBeNull();
  });
  it('data:/vbscript: sources create no a', () => {
    const el = render(
      ans('hi', [
        { url: 'data:text/html,<b>x</b>', title: 'd' },
        { url: 'vbscript:msgbox(1)', title: 'v' },
      ]),
    );
    expect(el.querySelector('a')).toBeNull();
  });
  it('normal source gives a safe link', () => {
    const a = render(ans('hi', [{ url: 'https://shop.example/faq', title: 'FAQ' }])).querySelector('a')!;
    expect(a.getAttribute('rel')).toContain('noopener');
    expect(a.getAttribute('rel')).toContain('noreferrer');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('href')).toBe('https://shop.example/faq');
    expect(a.querySelector('.t')?.textContent).toBe('FAQ');
    expect(a.querySelector('.p')?.textContent).toBe('/faq');
  });
  it('markdown link to foreign host renders label only', () => {
    const el = render(ans('See [here](https://evil.example/x) now'));
    expect(el.querySelector('a')).toBeNull();
    expect(el.textContent).toContain('See here now');
  });
  it('markdown link to allowed host renders a', () => {
    const el = render(ans('See [here](https://shop.example/x) now'));
    expect(el.querySelector('a')?.getAttribute('href')).toBe('https://shop.example/x');
  });
  it('markdown link to a source host renders a; javascript: does not', () => {
    const src = [{ url: 'https://docs.other.example/p', title: 'P' }];
    expect(render(ans('[a](https://docs.other.example/q)', src)).querySelectorAll('a').length).toBe(2);
    expect(render(ans('[a](javascript:alert(1))')).querySelector('a')).toBeNull();
  });
  it('[n] markers link to sources; out of range stay text', () => {
    const el = render(ans('Yes [1] and [3]', [{ url: 'https://shop.example/a', title: 'A' }]));
    const links = [...el.querySelectorAll('a')].filter((a) => a.getAttribute('href') === 'https://shop.example/a');
    expect(links.length).toBe(2); // marker + source list
    expect(el.textContent).toContain('[3]');
  });
  it('formats paragraphs, lists and bold with elements only', () => {
    const el = render(ans('Prices:\n\n- **E-bike** $45\n- City $25\n\n1. Bring ID\n2. Card\nLine two\n### Tip\n**x <b>y</b>**'));
    expect([...el.children].map((c) => c.localName)).toEqual(['p', 'ul', 'ol', 'p', 'p', 'p']);
    expect(el.querySelectorAll('ul li').length).toBe(2);
    expect(el.querySelector('ul li strong')?.textContent).toBe('E-bike');
    expect(el.querySelectorAll('ol li').length).toBe(2);
    expect(el.children[3]!.textContent).toBe('Line two');
    expect(el.children[4]!.querySelector('strong')?.textContent).toBe('Tip');
    expect(el.querySelector('b')).toBeNull();
    expect(el.children[5]!.querySelector('strong')?.textContent).toBe('x <b>y</b>');
  });
  it('keeps link rules inside list items and bold', () => {
    const el = render(ans('- [ok](https://shop.example/a)\n- [bad](https://evil.example/b)\n**[x](javascript:alert(1))**'));
    const links = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['https://shop.example/a']);
    expect(el.textContent).toContain('bad');
  });
  it('numbered list keeps its start number; line breaks stay in one paragraph', () => {
    const el = render(ans('3. third\n\na\nb'));
    expect((el.querySelector('ol') as HTMLOListElement).start).toBe(3);
    expect(el.querySelectorAll('p br').length).toBe(1);
  });
  it('source cards: one per allowed url, deduped, foreign host shown in path', () => {
    const el = render(
      ans('hi', [
        { url: 'https://shop.example/sites/x/index.html', title: 'Home' },
        { url: 'https://shop.example/sites/x/index.html', title: 'Home' },
        { url: 'https://docs.other.example/p', title: 'P' },
        { url: 'ftp://shop.example/f', title: 'F' },
      ]),
    );
    const cards = [...el.querySelectorAll('a.src')];
    expect(cards.length).toBe(2);
    expect(cards[0]!.querySelector('.p')?.textContent).toBe('/sites/x/');
    expect(cards[1]!.querySelector('.p')?.textContent).toBe('docs.other.example/p');
    expect(cards[0]!.querySelector('svg')).not.toBeNull();
  });
});

describe('parseConfig', () => {
  const cfg = (o: Record<string, string>) => parseConfig((n) => o[n] ?? null);
  it('defaults', () => {
    const t = cfg({});
    expect(t.title).toBe('Support');
    expect(t.acc).toBe(DEFAULT_ACCENT);
    expect(t.accFg).toBe('#ffffff');
    expect(t.suggest).toEqual([]);
  });
  it('title is cleaned and capped at 60', () => {
    expect(cfg({ 'data-title': '  Port Alder \n Bike\u0000 Hire ' }).title).toBe('Port Alder Bike Hire');
    expect(cfg({ 'data-title': 'x'.repeat(90) }).title.length).toBe(60);
    expect(cfg({ 'data-title': '​  ' }).title).toBe('Support');
  });
  it('accent accepts only #rrggbb', () => {
    for (const bad of ['red', '#fff', '#12345g', 'url(x)', '#123456;background:url(//e)', 'rgb(1,2,3)', ' #1234567'])
      expect(cfg({ 'data-accent': bad }).acc).toBe(DEFAULT_ACCENT);
    expect(cfg({ 'data-accent': '#0B6E6E' }).acc).toBe('#0b6e6e');
  });
  it('text on accent and links always reach 4.5:1', () => {
    for (const acc of ['#0b6e6e', '#5b3fd6', '#ffd400', '#000000', '#ffffff', '#777777', '#1b5fd1', '#ff00ff']) {
      const t = cfg({ 'data-accent': acc });
      expect(contrast(t.acc, t.accFg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.link, '#ffffff')).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.linkDark, DARK_BG)).toBeGreaterThanOrEqual(4.5);
    }
    expect(cfg({ 'data-accent': '#ffd400' }).accFg).not.toBe('#ffffff');
  });
  it('suggestions: max 3, trimmed, empty or >80 chars dropped', () => {
    const long = 'q'.repeat(81);
    expect(cfg({ 'data-suggest': ' a? | |' + long + '|b|c|d' }).suggest).toEqual(['a?', 'b', 'c']);
    expect(cfg({ 'data-suggest': '' }).suggest).toEqual([]);
  });
});

describe('bundle', () => {
  let code = '';
  beforeAll(async () => {
    await buildWidget();
    code = readFileSync('dist/widget.js', 'utf8');
  });
  it('is small and secret/innerHTML free', () => {
    expect(Buffer.byteLength(code)).toBeLessThan(20 * 1024);
    // Budget on what visitors download (gzip), plus a raw ceiling.
    expect(gzipSync(code, { level: 9 }).byteLength).toBeLessThanOrEqual(8 * 1024);
    // The CSS string is minified at build time (no indentation or comment survives).
    expect(code).not.toMatch(/\}\n[.:@a-z]/);
    expect(code).not.toContain('/*');
    for (const bad of ['ANTHROPIC', 'sk-ant', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'srcdoc', 'DOMParser', 'createContextualFragment', 'eval(', '@import', 'url('])
      expect(code).not.toContain(bad);
    expect(code).toContain('mode:"closed"');
    expect(new Set(code.match(/https?:\/\/[^"'`\s)]*/g))).toEqual(new Set(['http://www.w3.org/2000/svg'])); // no external resources
  });
});

describe('mounted widget', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const json = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  const mount = () => mountWidget({ tenant: 'bike-hire', api: 'http://localhost:8787', origin: ORIGIN });
  const ask = async (h: ReturnType<typeof mount>, q: string) => {
    h!.input.value = q;
    h!.form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(h!.input.disabled).toBe(false));
  };
  beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('refuses a bad data-api', () => {
    expect(mountWidget({ tenant: 't', api: 'javascript:alert(1)', origin: ORIGIN })).toBeNull();
    expect(document.body.children.length).toBe(0);
  });

  it('mounts accessibly, opens with focus, Escape closes', () => {
    const h = mount()!;
    expect(h.launcher.getAttribute('aria-expanded')).toBe('false');
    h.launcher.click();
    expect(h.launcher.getAttribute('aria-expanded')).toBe('true');
    expect(h.panel.getAttribute('role')).toBe('dialog');
    expect(h.messages.getAttribute('aria-live')).toBe('polite');
    expect(h.input.getAttribute('maxlength')).toBe('500');
    expect(h.root.activeElement).toBe(h.input);
    h.panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(h.launcher.getAttribute('aria-expanded')).toBe('false');
    expect(h.root.activeElement).toBe(h.launcher);
  });

  it('welcome and chips: a chip sends its question, then chips go', async () => {
    fetchMock.mockImplementation(() => json(200, { status: 'answered', text: 'ok', sources: [] }));
    const h = mountWidget({
      tenant: 'bike-hire',
      api: 'http://localhost:8787',
      origin: ORIGIN,
      theme: parseConfig((n) => ({ 'data-title': 'Port Alder Bike Hire <b>x</b>', 'data-suggest': 'One?|Two?' })[n] ?? null),
    })!;
    expect(h.root.querySelector('h2')?.textContent).toBe('Port Alder Bike Hire <b>x</b>');
    expect(h.root.querySelector('h2 b')).toBeNull();
    // Plain subtitle, no status dot (it implied a live health check that does not exist).
    const st = h.root.querySelector('.st')!;
    expect(st.textContent).toBe('Answers from this website');
    expect(st.children.length).toBe(0);
    const chips = [...h.root.querySelectorAll('button.chip')] as HTMLButtonElement[];
    expect(chips.map((c) => c.textContent)).toEqual(['One?', 'Two?']);
    chips[1]!.click();
    await vi.waitFor(() => expect(h.messages.querySelector('.m.bot')).not.toBeNull());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).message).toBe('Two?');
    expect(h.root.querySelector('button.chip')).toBeNull();
    expect(h.messages.querySelector('.typing')).toBeNull();
  });

  it('shows a typing indicator while waiting', async () => {
    let resolve!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => (resolve = r)));
    const h = mount()!;
    h.input.value = 'hi';
    h.form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(h.messages.querySelector('.typing')).not.toBeNull();
    resolve(new Response(JSON.stringify({ status: 'answered', text: 'ok', sources: [] }), { status: 200 }));
    await vi.waitFor(() => expect(h.input.disabled).toBe(false));
    expect(h.messages.querySelector('.typing')).toBeNull();
  });

  it('close button and Escape from anywhere close and return focus', () => {
    const h = mount()!;
    const close = h.root.querySelector('button.x') as HTMLButtonElement;
    expect(close.getAttribute('aria-label')).toBe('Close chat');
    h.launcher.click();
    close.click();
    expect(h.launcher.getAttribute('aria-expanded')).toBe('false');
    expect(h.root.activeElement).toBe(h.launcher);
    h.launcher.click();
    h.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(h.launcher.getAttribute('aria-expanded')).toBe('false');
    h.launcher.click();
    h.launcher.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(h.launcher.getAttribute('aria-expanded')).toBe('false');
    expect(h.root.activeElement).toBe(h.launcher);
  });

  it('caps assistant history turns at 2000 chars', async () => {
    fetchMock.mockImplementation(() => json(200, { status: 'answered', text: 'y'.repeat(3000), sources: [] }));
    const h = mount()!;
    await ask(h, 'a');
    await ask(h, 'b');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).history[1].content.length).toBe(2000);
  });

  it('posts expected body with history capped at 10; no storage', async () => {
    fetchMock.mockImplementation(() => json(200, { status: 'answered', text: 'ok', sources: [] }));
    const h = mount()!;
    for (let i = 0; i < 7; i++) await ask(h, `q${i}`);
    const [url, init] = fetchMock.mock.calls[6];
    expect(url).toBe('http://localhost:8787/v1/chat');
    expect(init.credentials).toBe('omit');
    const body = JSON.parse(init.body);
    expect(body.tenantId).toBe('bike-hire');
    expect(body.message).toBe('q6');
    expect(body.history.length).toBe(10);
    expect(body.history[0]).toEqual({ role: 'user', content: 'q1' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).history).toEqual([]);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('not_sure shows email form which posts handoff', async () => {
    fetchMock.mockImplementationOnce(() => json(200, { status: 'not_sure', text: 'Not sure.', sources: [] }));
    const h = mount()!;
    await ask(h, 'weird question');
    const email = h.messages.querySelector('input[type=email]') as HTMLInputElement;
    expect(email).not.toBeNull();
    expect(email.getAttribute('maxlength')).toBe('254');
    expect(email.required).toBe(true);
    fetchMock.mockImplementationOnce(() => json(202, { status: 'queued' }));
    email.value = 'a@b.example';
    email.form!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(h.messages.textContent).toContain('Thanks'));
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('http://localhost:8787/v1/handoff');
    expect(JSON.parse(init.body)).toEqual({ tenantId: 'bike-hire', email: 'a@b.example', question: 'weird question' });
  });

  it('rejected fetch shows unavailable text and form, no raw error', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch SECRETDETAIL')));
    const h = mount()!;
    await ask(h, 'hello');
    expect(h.messages.textContent).toContain('temporarily unavailable');
    expect(h.messages.textContent).not.toContain('SECRETDETAIL');
    expect(h.messages.querySelector('input[type=email]')).not.toBeNull();
  });

  it('429 and 400 show friendly text', async () => {
    fetchMock.mockImplementationOnce(() => json(429, { error: 'x' }));
    const h = mount()!;
    await ask(h, 'a');
    expect(h.messages.textContent).toContain('too fast');
    fetchMock.mockImplementationOnce(() => json(400, { error: 'x' }));
    await ask(h, 'b');
    expect(h.messages.textContent).toContain('Please shorten your message');
  });
});
