import { clean, parseConfig, type Theme } from './config.js';
import { ICONS, icon } from './icons.js';
import { renderMessage, textDir, type WidgetAnswer } from './render.js';
import { STRINGS, isRtl } from './i18n.js';
import { loadTranscript, saveTranscript } from './transcript.js';

export interface WidgetConfig {
  tenant: string;
  api: string;
  origin: string;
  theme?: Theme;
  /** Private prospect demos only: sent as X-Demo-Token so the API can tell the demo page from a guesser. */
  token?: string;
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

// Colours that come from the page (--acc, --accfg, --lk, --lkd) are validated #rrggbb set by parseConfig.
const CSS = `
:host{all:initial}
*{box-sizing:border-box;margin:0}
.w{--c:99px;--sys:system-ui,"Segoe UI",Roboto,sans-serif;--ff:var(--sys);--fh:var(--ff);--bg:#fff;--fg:#16181d;--mut:#555b65;--line:#e2e5ea;--soft:color-mix(in srgb,var(--acc) 7%,#fff);--err:#b42318;--link:var(--lk);position:fixed;right:20px;bottom:20px;z-index:2147483000;color:var(--fg);font-size:15px;line-height:1.5;font-family:var(--ff);text-align:start}
.soft{--c:12px}
.square{--c:4px}
.w.left{right:auto;left:20px}
.left .panel{right:auto;left:0;transform-origin:40px calc(100% + 30px)}
@media (prefers-color-scheme:dark){.w{--bg:#16181c;--fg:#eceef2;--mut:#a3a9b4;--line:#2d3138;--soft:color-mix(in srgb,var(--acc) 14%,#16181c);--err:#ff9b8f;--link:var(--lkd)}}
::selection{background:color-mix(in srgb,var(--link) 28%,transparent)}
button,input{font:inherit;color:inherit}
button{cursor:pointer;border:0;background:none}
svg{flex:none;display:block}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
:focus-visible{outline:2px solid var(--link);outline-offset:2px}
.launcher{display:flex;align-items:center;gap:8px;height:48px;padding-inline:16px 20px;border-radius:min(24px,var(--c));background:var(--acc);color:var(--accfg);font-weight:600;letter-spacing:-.005em;box-shadow:0 6px 18px -4px rgba(16,20,28,.35),0 2px 4px rgba(16,20,28,.12);transition:transform .2s cubic-bezier(.16,1,.3,1),box-shadow .2s}
.launcher:hover{transform:translateY(-2px);box-shadow:0 10px 24px -6px rgba(16,20,28,.4),0 2px 4px rgba(16,20,28,.12)}
.launcher:active{transform:scale(.97)}
.launcher:focus-visible{outline-color:var(--acc);box-shadow:0 0 0 2px #fff,0 6px 18px -4px rgba(16,20,28,.35)}
.panel{position:absolute;right:0;bottom:60px;display:flex;flex-direction:column;width:384px;max-width:calc(100vw - 40px);height:min(600px,calc(100vh - 110px));background:var(--bg);border-radius:min(16px,var(--c));overflow:hidden;box-shadow:0 24px 56px -12px rgba(16,20,28,.32),0 4px 12px rgba(16,20,28,.1),0 0 0 1px rgba(16,20,28,.06);transform-origin:calc(100% - 40px) calc(100% + 30px);visibility:hidden;opacity:0;transform:translateY(12px) scale(.94);transition:opacity .16s ease-in,transform .16s ease-in,visibility 0s .16s}
.open .panel{visibility:visible;opacity:1;transform:none;transition:opacity .22s ease-out,transform .38s cubic-bezier(.16,1,.3,1),visibility 0s}
@media (prefers-color-scheme:dark){.panel{box-shadow:0 24px 56px -12px rgba(0,0,0,.6),0 0 0 1px #2d3138}}
.hdr{display:flex;align-items:center;gap:12px;padding-block:16px;padding-inline:18px 12px;background:var(--acc);color:var(--accfg)}
.av,.x,.send{display:grid;place-items:center}
h2,.t,.p{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.av{flex:none;width:38px;height:38px;border-radius:min(50%,var(--c));box-shadow:inset 0 0 0 1.5px currentColor;font-weight:700;font-size:16px}
.av.logo{border-radius:min(11px,var(--c));overflow:hidden;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25)}
.av img{width:100%;height:100%;object-fit:cover}
.ht{flex:1;min-width:0}
h2{font-size:16px;line-height:1.25;font-weight:var(--hw,650);font-family:var(--fh);letter-spacing:-.01em}
.st{margin:0;font-size:12.5px;line-height:1.3;opacity:.92}
.x{width:36px;height:36px;border-radius:min(10px,var(--c));color:inherit}
.x:hover{background:color-mix(in srgb,var(--accfg) 16%,transparent)}
.hdr :focus-visible{outline-color:var(--accfg);outline-offset:0}
.sc{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:20px 18px 8px;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.msgs{display:flex;flex-direction:column;gap:16px}
.m{max-width:100%;overflow-wrap:anywhere;animation:in .32s cubic-bezier(.16,1,.3,1)}
.m>*+*{margin-top:8px}
.m ul,.m ol{padding-inline-start:20px}
.m li+li{margin-top:4px}
.m li::marker{color:var(--mut)}
.m strong{font-weight:650}
.m a{color:var(--link);text-underline-offset:2px;text-decoration-thickness:1px}
.user{align-self:flex-end;max-width:85%;padding:9px 14px;border-radius:min(18px,var(--c));border-end-end-radius:min(6px,var(--c));background:var(--acc);color:var(--accfg);animation-name:inr}
.hi{padding-bottom:18px}
.hi p:first-child{font-size:17px;line-height:1.35;font-weight:var(--hw,600);font-family:var(--fh)}
.hi p+p{color:var(--mut);font-size:14px}
.chips{display:flex;flex-direction:column;align-items:flex-start;gap:8px;margin-top:14px}
.chip{padding:8px 14px;border-radius:min(18px,var(--c));background:var(--soft);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--acc) 22%,var(--line));font-size:14px;line-height:1.35;text-align:start;transition:background .15s,box-shadow .15s}
.chip:hover,.chip:hover{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--acc) 45%,var(--line))}
.srcs{display:grid;gap:6px;margin-top:12px}
.src{display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:min(10px,var(--c));background:var(--soft);color:var(--fg)!important;text-decoration:none;transition:background .15s}
.src svg{color:var(--link)}
.src span{display:grid;min-width:0}
.t{font-size:13.5px;font-weight:600;line-height:1.3}
.p{font-size:12px;line-height:1.3;color:var(--mut)}
.typing{display:flex;gap:5px;padding:6px 0}
.typing i{width:7px;height:7px;border-radius:50%;background:var(--mut);animation:dot 1.1s ease-in-out infinite}
.typing i:nth-child(3){animation-delay:.15s}
.typing i:nth-child(4){animation-delay:.3s}
@keyframes dot{0%,60%,100%{opacity:.35;transform:none}30%{opacity:1;transform:translateY(-3px)}}
@keyframes in{from{opacity:0;transform:translateY(6px)}}
@keyframes inr{from{opacity:0;transform:translate(8px,4px)}}
form{display:flex;gap:8px}
.ask{padding:12px 14px 14px;border-top:1px solid var(--line)}
input{flex:1;min-width:0;height:44px;padding:0 14px;border:1px solid var(--line);border-radius:min(12px,var(--c));background:var(--bg);caret-color:var(--link);font-size:15px;transition:border-color .15s}
input::placeholder{color:var(--mut);opacity:1}
input:hover{border-color:color-mix(in srgb,var(--fg) 30%,var(--line))}
input:focus-visible{outline-offset:-1px;border-color:var(--link)}
.send{width:44px;height:44px;border-radius:min(12px,var(--c));background:var(--acc);color:var(--accfg)}
.send:focus-visible,.ho button:focus-visible{outline-color:var(--link)}
.ho{flex-wrap:wrap;margin-top:12px;padding:12px;border-radius:min(12px,var(--c));background:var(--soft)}
.ho label{width:100%;font-size:13px;font-weight:600}
.ho input{height:40px}
.ho button{height:40px;padding:0 16px;border-radius:min(10px,var(--c));background:var(--acc);color:var(--accfg);font-weight:600}
.err{color:var(--err);font-size:13px;width:100%}
button:disabled,input:disabled{opacity:.55;cursor:default}
@media (max-width:480px){
.w{right:16px;bottom:calc(16px + env(safe-area-inset-bottom))}
.w.left{right:auto;left:16px}
.left .panel{right:0;transform-origin:50% 100%}
.panel{position:fixed;inset:0;width:auto;max-width:none;height:auto;border-radius:0;transform-origin:50% 100%;transform:translateY(24px)}
.hdr{padding-top:max(14px,env(safe-area-inset-top));padding-left:max(16px,env(safe-area-inset-left));padding-right:max(10px,env(safe-area-inset-right))}
.sc{padding-left:max(16px,env(safe-area-inset-left));padding-right:max(16px,env(safe-area-inset-right))}
.ask{padding:10px max(12px,env(safe-area-inset-right)) max(12px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left))}
input{font-size:16px}
.open .launcher{visibility:hidden}
}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A message bubble. Content bubbles get dir from textDir (majority script); others follow the panel. */
const bubble = (cls: string): HTMLDivElement => el('div', cls);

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
  const theme = cfg.theme ?? parseConfig(() => null);
  const t = STRINGS[theme.lang];

  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'closed' });
  root.append(el('style', undefined, CSS));
  const wrap = el('div', 'w');
  for (const [k, v] of [
    ['--acc', theme.acc],
    ['--accfg', theme.accFg],
    ['--lk', theme.link],
    ['--lkd', theme.linkDark],
  ] as const)
    wrap.style.setProperty(k, v);
  if (theme.corners !== 'round') wrap.classList.add(theme.corners);
  if (theme.position === 'left') wrap.classList.add('left');
  // Fonts: names are validated plain family names (config.ts), so they cannot break out of the CSS value.
  // 'page' lifts the host's reset so the widget inherits the site's own font.
  const stack = (f: string) => `"${f}",var(--sys)`;
  if (theme.font === 'page') {
    host.style.setProperty('font-family', 'inherit');
    wrap.style.setProperty('--ff', 'inherit');
  } else if (theme.font) wrap.style.setProperty('--ff', stack(theme.font));
  // A display face often ships one weight; 500 never triggers a synthetic bold.
  if (theme.headingFont && theme.headingFont !== 'page') wrap.style.setProperty('--fh', stack(theme.headingFont)), wrap.style.setProperty('--hw', '500');

  const panel = el('div', 'panel');
  panel.dir = isRtl(theme.lang) ? 'rtl' : 'ltr';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', 'ssb-title');
  panel.id = 'ssb-panel';

  const hdr = el('div', 'hdr');
  const initial = theme.title.charAt(0).toUpperCase();
  const av = el('div', 'av', initial);
  av.setAttribute('aria-hidden', 'true');
  // Logo only from the page's own origin or the widget API's origin; any load error falls back to the initial.
  const logo = theme.logo && [cfg.origin, new URL(api).origin].includes(new URL(theme.logo).origin) ? theme.logo : null;
  if (logo) {
    const img = el('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      av.className = 'av';
      av.textContent = initial;
    });
    img.src = logo;
    av.textContent = '';
    av.classList.add('logo');
    av.append(img);
  }
  const ht = el('div', 'ht');
  const h2 = el('h2', undefined, theme.title);
  h2.id = 'ssb-title';
  const st = el('p', 'st', t.status);
  ht.append(h2, st);
  const close = el('button', 'x');
  close.type = 'button';
  close.setAttribute('aria-label', t.close);
  close.append(icon(ICONS.close));
  hdr.append(av, ht, close);

  const sc = el('div', 'sc');
  const intro = bubble('m hi');
  intro.append(el('p', undefined, t.hello), el('p', undefined, t.how));
  let chips: HTMLElement | null = null;
  const setChips = (list: string[]) => {
    chips?.remove();
    chips = null;
    if (!list.length) return;
    chips = el('div', 'chips');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', t.suggested);
    for (const q of list) {
      const c = el('button', 'chip', q);
      c.dir = 'auto';
      c.type = 'button';
      c.addEventListener('click', () => void ask(q));
      chips.append(c);
    }
    intro.append(chips);
  };
  setChips(theme.suggest);
  const messages = el('div', 'msgs');
  messages.setAttribute('aria-live', 'polite');
  sc.append(intro, messages);

  const form = el('form', 'ask');
  const label = el('label', 'sr', t.question);
  const input = el('input');
  input.type = 'text';
  input.id = 'ssb-q';
  input.maxLength = 500;
  input.autocomplete = 'off';
  input.placeholder = t.placeholder;
  label.htmlFor = 'ssb-q';
  const send = el('button', 'send');
  send.type = 'submit';
  send.setAttribute('aria-label', t.send);
  send.append(icon(ICONS.send));
  form.append(label, input, send);
  panel.append(hdr, sc, form);

  const launcher = el('button', 'launcher');
  launcher.type = 'button';
  launcher.setAttribute('aria-expanded', 'false');
  launcher.setAttribute('aria-controls', 'ssb-panel');
  launcher.setAttribute('aria-label', t.open);
  launcher.append(icon(ICONS.chat, 22), el('span', undefined, t.launcher));
  wrap.append(panel, launcher);
  root.append(wrap);

  const history: Turn[] = [];
  let lastQuestion = '';
  const saved = loadTranscript(cfg.tenant);
  const cid = saved.cid ?? btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))).replace(/\+/g, '-').replace(/\//g, '_');
  const save = () => saveTranscript(cfg.tenant, { open: isOpen(), items: saved.items, cid });
  const isOpen = () => wrap.classList.contains('open');
  const remember = (q: string, a: WidgetAnswer) => {
    history.push({ role: 'user', content: q }, { role: 'assistant', content: a.text.slice(0, 2000) });
    history.splice(0, Math.max(0, history.length - 10));
  };

  let looked = theme.staticChips || saved.items.length > 0;
  const lookup = async () => {
    looked = true;
    try {
      const d = await (await post('/v1/suggest', { tenantId: cfg.tenant, path: location.pathname })).json();
      const qs = (Array.isArray(d.questions) ? d.questions : [])
        .map((q: unknown) => (typeof q == 'string' ? clean(q) : ''))
        .filter((q: string) => q && q.length <= 80)
        .slice(0, 3);
      if (qs.length && !messages.children.length) setChips(qs);
    } catch {
      /* keep data-suggest */
    }
  };
  const showOpen = (open: boolean) => {
    if (open && !looked) void lookup();
    wrap.classList.toggle('open', open);
    launcher.setAttribute('aria-expanded', String(open));
  };
  const setOpen = (open: boolean) => {
    showOpen(open);
    save();
    if (open) input.focus();
    else launcher.focus();
  };
  launcher.addEventListener('click', () => setOpen(!isOpen()));
  close.addEventListener('click', () => setOpen(false));
  wrap.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Escape' && isOpen()) {
      e.stopPropagation();
      setOpen(false);
    }
  });

  const scroll = () => {
    sc.scrollTop = sc.scrollHeight;
  };
  const addMsg = (cls: 'user' | 'bot', text?: string) => {
    const m = bubble('m ' + cls);
    if (text !== undefined) {
      m.dir = textDir(text);
      m.append(el('p', undefined, text));
    }
    messages.append(m);
    scroll();
    return m;
  };

  const handoffForm = (into: HTMLElement) => {
    const f = el('form', 'ho');
    const l = el('label', undefined, t.email);
    const i = el('input');
    i.type = 'email';
    i.id = 'ssb-email-' + messages.childElementCount;
    i.required = true;
    i.maxLength = 254;
    i.autocomplete = 'email';
    i.placeholder = 'you@example.com';
    l.htmlFor = i.id;
    const b = el('button', undefined, t.emailBtn);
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
        f.replaceWith(el('p', undefined, t.thanks));
      } else {
        b.disabled = false;
        if (!f.querySelector('.err')) f.append(el('p', 'err', t.hoFail));
      }
    });
    into.append(f);
    scroll();
  };

  const post = (path: string, body: unknown) =>
    fetch(api + path, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json', ...(cfg.token ? { 'X-Demo-Token': cfg.token } : {}) },
      body: JSON.stringify(body),
    });

  const unavailable = () => {
    const m = addMsg('bot', t.unavailable);
    handoffForm(m);
  };

  const ask = async (q: string) => {
    if (!q || input.disabled) return;
    input.value = '';
    input.disabled = true;
    send.disabled = true;
    lastQuestion = q;
    setChips([]);
    addMsg('user', q);
    const typing = bubble('m typing');
    typing.append(el('span', 'sr', t.typing), el('i'), el('i'), el('i'));
    messages.append(typing);
    scroll();
    const hist = history.slice(-10);
    try {
      let res: Response;
      try {
        res = await post('/v1/chat', { tenantId: cfg.tenant, message: q, history: hist, conversationId: cid, ...(location.pathname.startsWith('/') ? { pagePath: location.pathname.slice(0, 300) } : {}) });
      } catch {
        typing.remove();
        unavailable();
        return;
      }
      let a: WidgetAnswer | null = null;
      if (res.status === 200 || res.status === 503) {
        try {
          a = (await res.json()) as WidgetAnswer;
        } catch {
          a = null;
        }
      }
      typing.remove();
      if (res.status === 429) addMsg('bot', t.rate);
      else if (res.status === 400) addMsg('bot', t.short);
      else if (res.status === 200 || res.status === 503) {
        if (res.status === 503 || !a || typeof a.text !== 'string') unavailable();
        else {
          const m = bubble('m bot');
          renderMessage(m, a, cfg.origin, theme.title, t);
          messages.append(m);
          scroll();
          remember(q, a);
          saved.items.push({ q, a: { status: a.status, text: a.text, sources: a.sources, handoff: a.handoff } });
          saved.items.splice(0, Math.max(0, saved.items.length - 10));
          save();
          // Answered allergy questions also offer the email handoff (server sets handoff: true).
          if ((a.status === 'not_sure' && a.handoff !== false) || a.handoff === true) handoffForm(m);
        }
      } else addMsg('bot', t.generic);
    } finally {
      typing.remove();
      input.disabled = false;
      send.disabled = false;
      if (isOpen() && root.activeElement !== input) input.focus();
    }
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void ask(input.value.trim());
  });

  // Restore this tab's conversation from earlier pages of the site (rendered by the same safe renderer).
  for (const { q, a } of saved.items) {
    addMsg('user', q);
    const m = bubble('m bot');
    renderMessage(m, a, cfg.origin, theme.title, t);
    messages.append(m);
    remember(q, a);
  }
  if (saved.items.length) setChips([]);
  showOpen(saved.open);

  document.body.append(host);
  scroll();
  return { host, root, launcher, panel, messages, form, input };
}

function autoMount(): void {
  const cur = document.currentScript as HTMLScriptElement | null;
  const s = cur ?? document.querySelector<HTMLScriptElement>('script[src$="/widget.js"][data-tenant]');
  if (!s) return;
  const tenant = s.getAttribute('data-tenant') ?? '';
  const api = s.getAttribute('data-api') ?? '';
  const theme = parseConfig((n) => s.getAttribute(n));
  const token = s.getAttribute('data-token') ?? '';
  const go = () => void mountWidget({ tenant, api, origin: location.origin, theme, ...(/^[a-f0-9]{32}$/.test(token) ? { token } : {}) });
  if (document.body) go();
  else document.addEventListener('DOMContentLoaded', go);
}
autoMount();
