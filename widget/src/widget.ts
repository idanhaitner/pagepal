import { renderMessage, type WidgetAnswer } from './render.js';

export interface WidgetConfig {
  tenant: string;
  api: string;
  origin: string;
}
export interface WidgetHandles {
  host: HTMLElement;
  root: ShadowRoot;
  launcher: HTMLButtonElement;
  panel: HTMLElement;
  messages: HTMLElement;
  form: HTMLFormElement;
  input: HTMLInputElement;
}
interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

const CSS = `
:host{all:initial}
*{box-sizing:border-box;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.w{--bg:#fff;--fg:#1a1a1a;--mut:#f1f3f5;--acc:#1b5fd1;--accfg:#fff;--bd:#d0d5db;position:fixed;right:16px;bottom:16px;z-index:2147483000;color:var(--fg)}
@media (prefers-color-scheme:dark){.w{--bg:#1e2126;--fg:#eceff3;--mut:#2b3037;--acc:#6ea2ff;--accfg:#10131a;--bd:#3d444d}}
button{font:inherit;cursor:pointer}
.launcher{background:var(--acc);color:var(--accfg);border:0;border-radius:24px;padding:12px 18px;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,.3)}
.panel{display:none;flex-direction:column;width:min(360px,calc(100vw - 32px));height:min(500px,calc(100vh - 100px));background:var(--bg);border:1px solid var(--bd);border-radius:12px;margin-bottom:8px;box-shadow:0 4px 20px rgba(0,0,0,.3)}
.open .panel{display:flex}
.hdr{padding:10px 14px;border-bottom:1px solid var(--bd);font-weight:600}
.msgs{flex:1;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:8px}
.m{padding:8px 10px;border-radius:10px;max-width:90%;overflow-wrap:anywhere;font-size:14px;line-height:1.4}
.m p{margin:0}
.user{align-self:flex-end;background:var(--acc);color:var(--accfg)}
.bot{align-self:flex-start;background:var(--mut)}
.bot a{color:var(--acc)}
.sources{margin:6px 0 0;padding-left:18px;font-size:13px}
form{display:flex;gap:6px;padding:8px;border-top:1px solid var(--bd)}
form.ho{flex-direction:column;border:0;padding:6px 0 0}
label{font-size:12px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
input{flex:1;min-width:0;padding:8px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);color:var(--fg);font-size:14px}
.send,.ho button{background:var(--acc);color:var(--accfg);border:0;border-radius:8px;padding:8px 12px}
button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
button:disabled{opacity:.6;cursor:default}
`;

const MSG = {
  unavailable: "Our assistant is temporarily unavailable. Leave your email and we'll get back to you.",
  rate: "You're sending messages too fast. Please try again in a few minutes.",
  short: 'Please shorten your message and try again.',
  generic: 'Something went wrong. Please try again.',
  thanks: "Thanks — we'll email you",
  hoFail: "We couldn't send that. Please check your email address and try again.",
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function validApi(api: string): string | null {
  try {
    const u = new URL(api);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin + u.pathname.replace(/\/+$/, '') : null;
  } catch {
    return null;
  }
}

export function mountWidget(cfg: WidgetConfig): WidgetHandles | null {
  const api = validApi(cfg.api);
  if (!api || !cfg.tenant) return null;

  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'closed' });
  root.append(el('style', undefined, CSS));
  const wrap = el('div', 'w');
  const panel = el('div', 'panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Support chat');
  panel.id = 'ssb-panel';
  panel.append(el('div', 'hdr', 'Ask us'));
  const messages = el('div', 'msgs');
  messages.setAttribute('aria-live', 'polite');
  panel.append(messages);
  const form = el('form');
  const label = el('label', 'sr', 'Your question');
  const input = el('input');
  input.type = 'text';
  input.id = 'ssb-q';
  input.maxLength = 500;
  input.autocomplete = 'off';
  input.placeholder = 'Type your question';
  label.htmlFor = 'ssb-q';
  const send = el('button', 'send', 'Send');
  send.type = 'submit';
  form.append(label, input, send);
  panel.append(form);
  const launcher = el('button', 'launcher', 'Chat with us');
  launcher.type = 'button';
  launcher.setAttribute('aria-expanded', 'false');
  launcher.setAttribute('aria-controls', 'ssb-panel');
  launcher.setAttribute('aria-label', 'Open support chat');
  wrap.append(panel, launcher);
  root.append(wrap);

  const history: Turn[] = [];
  let lastQuestion = '';

  const setOpen = (open: boolean) => {
    wrap.classList.toggle('open', open);
    launcher.setAttribute('aria-expanded', String(open));
    if (open) input.focus();
    else launcher.focus();
  };
  launcher.addEventListener('click', () => setOpen(!wrap.classList.contains('open')));
  panel.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Escape') setOpen(false);
  });

  const addMsg = (cls: 'user' | 'bot', text?: string) => {
    const m = el('div', 'm ' + cls);
    if (text !== undefined) m.append(el('p', undefined, text));
    messages.append(m);
    messages.scrollTop = messages.scrollHeight;
    return m;
  };

  const handoffForm = (into: HTMLElement) => {
    const f = el('form', 'ho');
    const l = el('label', undefined, 'Your email');
    const i = el('input');
    i.type = 'email';
    i.id = 'ssb-email-' + messages.childElementCount;
    i.required = true;
    i.maxLength = 254;
    i.autocomplete = 'email';
    l.htmlFor = i.id;
    const b = el('button', undefined, 'Email me');
    b.type = 'submit';
    f.append(l, i, b);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!i.value) return;
      b.disabled = true;
      let ok = false;
      try {
        const r = await post('/v1/handoff', { tenantId: cfg.tenant, email: i.value, question: lastQuestion });
        ok = r.status === 202;
      } catch {
        ok = false;
      }
      if (ok) {
        f.replaceWith(el('p', undefined, MSG.thanks));
      } else {
        b.disabled = false;
        if (!f.querySelector('.err')) f.append(el('p', 'err', MSG.hoFail));
      }
    });
    into.append(f);
  };

  const post = (path: string, body: unknown) =>
    fetch(api + path, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const unavailable = () => {
    const m = addMsg('bot', MSG.unavailable);
    handoffForm(m);
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q || input.disabled) return;
    input.value = '';
    input.disabled = true;
    send.disabled = true;
    lastQuestion = q;
    addMsg('user', q);
    const hist = history.slice(-10);
    try {
      let res: Response;
      try {
        res = await post('/v1/chat', { tenantId: cfg.tenant, message: q, history: hist });
      } catch {
        unavailable();
        return;
      }
      if (res.status === 429) addMsg('bot', MSG.rate);
      else if (res.status === 400) addMsg('bot', MSG.short);
      else if (res.status === 200 || res.status === 503) {
        let a: WidgetAnswer | null = null;
        try {
          a = (await res.json()) as WidgetAnswer;
        } catch {
          a = null;
        }
        if (res.status === 503 || !a || typeof a.text !== 'string') unavailable();
        else {
          const m = addMsg('bot');
          renderMessage(m, a, cfg.origin);
          history.push({ role: 'user', content: q }, { role: 'assistant', content: a.text.slice(0, 2000) });
          history.splice(0, Math.max(0, history.length - 10));
          if (a.status === 'not_sure') handoffForm(m);
        }
      } else addMsg('bot', MSG.generic);
    } finally {
      input.disabled = false;
      send.disabled = false;
      if (wrap.classList.contains('open') && root.activeElement !== input) input.focus();
    }
  });

  document.body.append(host);
  return { host, root, launcher, panel, messages, form, input };
}

function autoMount(): void {
  const cur = document.currentScript as HTMLScriptElement | null;
  const s = cur ?? document.querySelector<HTMLScriptElement>('script[src$="/widget.js"][data-tenant]');
  if (!s) return;
  const tenant = s.getAttribute('data-tenant') ?? '';
  const api = s.getAttribute('data-api') ?? '';
  const go = () => void mountWidget({ tenant, api, origin: location.origin });
  if (document.body) go();
  else document.addEventListener('DOMContentLoaded', go);
}
autoMount();
