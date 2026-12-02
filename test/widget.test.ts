// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildWidget } from '../scripts/build-widget.js';
import { renderMessage, type WidgetAnswer } from '../widget/src/render.js';
import { mountWidget } from '../widget/src/widget.js';

const ORIGIN = 'https://shop.example';
const ans = (text: string, sources: { url: string; title: string }[] = []): WidgetAnswer => ({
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
    expect(a.textContent).toBe('FAQ');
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
});

describe('bundle', () => {
  let code = '';
  beforeAll(async () => {
    await buildWidget();
    code = readFileSync('dist/widget.js', 'utf8');
  });
  it('is small and secret/innerHTML free', () => {
    expect(Buffer.byteLength(code)).toBeLessThan(20 * 1024);
    for (const bad of ['ANTHROPIC', 'sk-ant', 'innerHTML']) expect(code).not.toContain(bad);
  });
});

describe('mounted widget', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const json = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  const mount = () => mountWidget({ tenant: 'tidewell', api: 'http://localhost:8787', origin: ORIGIN });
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

  it('posts expected body with history capped at 10; no storage', async () => {
    fetchMock.mockImplementation(() => json(200, { status: 'answered', text: 'ok', sources: [] }));
    const h = mount()!;
    for (let i = 0; i < 7; i++) await ask(h, `q${i}`);
    const [url, init] = fetchMock.mock.calls[6];
    expect(url).toBe('http://localhost:8787/v1/chat');
    expect(init.credentials).toBe('omit');
    const body = JSON.parse(init.body);
    expect(body.tenantId).toBe('tidewell');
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
    expect(JSON.parse(init.body)).toEqual({ tenantId: 'tidewell', email: 'a@b.example', question: 'weird question' });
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
