import type { DashboardModel } from '../insights/stats.js';
import { DEFAULT_ACCENT } from '../insights/stats.js';
import { SUPPORTED_NAMES } from '../rag/languages.js';
import { esc } from './esc.js';

/** Render-time context the model does not carry. */
export type DashboardViewOptions = {
  /** Tenant id for the form actions (`/o/<id>/...`). */
  tenantId: string;
  /** "Now" for the range dates and "2 days ago" (default: the current time). */
  now?: Date;
  /** Prospect sample: every button and text field is disabled, so nothing can be submitted. */
  readOnly?: boolean;
  /** One error sentence shown at the top (e.g. an answer that was too long). */
  error?: string;
  /** When the owner's session ends, shown in the footer. */
  expires?: Date | null;
};

const DAY_MS = 86_400_000;
const MAX_ANSWER = 1000;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The accent only ever reaches CSS as a validated hex colour. */
export const safeAccent = (a: unknown): string => (typeof a === 'string' && HEX.test(a.trim()) ? a.trim().toLowerCase() : DEFAULT_ACCENT);

/** Black or white text on the accent, whichever reads better. */
function inkOn(hex: string): string {
  const h = hex.length === 4 ? hex.slice(1).split('').map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return lum > 0.4 ? '#111111' : '#ffffff';
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const fmt = (n: unknown): string | null => (finite(n) ? Math.round(n).toLocaleString('en-US') : null);
const validDate = (d: unknown): d is Date => d instanceof Date && Number.isFinite(d.getTime());
const day = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
const fullDate = (d: Date) => `${day(d)} ${d.getUTCFullYear()}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function ago(d: Date, now: Date): string {
  if (!validDate(d)) return 'recently';
  const days = Math.floor((now.getTime() - d.getTime()) / DAY_MS);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return `on ${day(d)}`;
}

const langName = (code: string): string => (SUPPORTED_NAMES as Record<string, string>)[code] ?? code;

/** 16px outline icons, one set, drawn with currentColor. */
const ICON = {
  chat: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4 3.5V16h-.5A1.5 1.5 0 0 1 4 14.5z"/>',
  spark: '<path d="M4 19h16"/><path d="M7 15v-4"/><path d="M12 15V7"/><path d="M17 15v-6"/>',
  gap: '<circle cx="12" cy="12" r="8"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4"/><path d="M12 16.8v.2"/>',
  up: '<path d="M12 18V6"/><path d="m6.5 11.5 5.5-5.5 5.5 5.5"/>',
  down: '<path d="M12 6v12"/><path d="m6.5 12.5 5.5 5.5 5.5-5.5"/>',
  page: '<path d="M7 3.5h7l4 4v13H7z"/><path d="M14 3.5v4h4"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>',
  arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
} as const;
const icon = (k: keyof typeof ICON, cls = 'ic') =>
  `<svg class="${cls}" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[k]}</svg>`;

function style(accent: string): string {
  return `:root{color-scheme:light dark;--accent:${accent};--on-accent:${inkOn(accent)};
--ground:#f6f7f9;--surface:#ffffff;--raised:#f3f4f6;--border:#e5e7eb;--rule:#eef0f2;--control:#d0d4da;
--text:#101318;--muted:#5b616b;--faint:#6b7079;--primary:#15181d;--on-primary:#ffffff;
--data:var(--accent);--track:#eceef1;--tint:color-mix(in srgb,var(--accent) 10%,var(--surface));
--bad:#b3261e;--bad-bg:#fdecea;--shadow:0 1px 2px rgba(16,19,24,.04),0 8px 24px -16px rgba(16,19,24,.14)}
@media (prefers-color-scheme:dark){:root{
--ground:#0c0d0f;--surface:#15171a;--raised:#1c1f23;--border:#26292e;--rule:#202328;--control:#3a3e45;
--text:#f3f4f6;--muted:#adb2ba;--faint:#979ca5;--primary:#f3f4f6;--on-primary:#101318;
--data:color-mix(in srgb,var(--accent) 72%,#ffffff);--track:#25282d;--tint:color-mix(in srgb,var(--accent) 22%,var(--surface));
--bad:#ff8a80;--bad-bg:#2c1717;--shadow:none}
body .chip.up{--c-bg:#14291c;--c-ink:#72d39b}
body .chip.down{--c-bg:#331816;--c-ink:#ff9b90}
body .chip.same{--c-bg:#24272c;--c-ink:#b9bec6}
body .chip.new{--c-bg:#16223a;--c-ink:#93b5ff}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--ground);color:var(--text);
font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI Variable Text","Segoe UI",Inter,Roboto,"Helvetica Neue",Arial,sans-serif;
-webkit-font-smoothing:antialiased;font-feature-settings:"cv11","ss01"}
.wrap{width:min(1080px,100%);margin:0 auto;padding:40px 32px 72px}
h1,h2,h3,p{margin:0}
a{color:inherit}
:focus-visible{outline:2px solid var(--data);outline-offset:2px;border-radius:6px}
.num{font-variant-numeric:tabular-nums}
.ic{flex:none;color:var(--faint)}
.head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;flex-wrap:wrap;margin-bottom:28px}
.who{display:flex;align-items:center;gap:14px;min-width:0}
.mark{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:12px;background:var(--accent);color:var(--on-accent);font-weight:650;font-size:19px;letter-spacing:-.01em}
.who-t{min-width:0}
.title{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
h1{font-size:24px;line-height:1.2;font-weight:650;letter-spacing:-.018em;overflow-wrap:anywhere}
.sub{color:var(--muted);font-size:14px;margin-top:3px}
.dates{white-space:nowrap}
.dates::before{content:"· "}
.badge{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:999px;background:var(--tint);color:var(--text);font-size:12.5px;font-weight:600;white-space:nowrap}
.badge::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--data)}
.range{display:inline-flex;padding:3px;border-radius:10px;background:var(--raised);border:1px solid var(--border)}
.range a{display:inline-flex;align-items:center;justify-content:center;min-width:64px;height:32px;padding:0 12px;border-radius:7px;text-decoration:none;color:var(--muted);font-size:13.5px;font-weight:550}
.range a:hover{color:var(--text)}
.range a[aria-current]{background:var(--surface);color:var(--text);box-shadow:0 1px 2px rgba(16,19,24,.08),0 0 0 1px var(--border)}
.alert{margin:0 0 20px;padding:12px 16px;border-radius:10px;background:var(--bad-bg);color:var(--bad);font-weight:550}
.focus{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin:0 0 20px;padding:14px 18px;border-radius:14px;background:var(--tint)}
.focus p{display:flex;align-items:center;gap:10px}
.focus p::before{content:"";flex:none;width:8px;height:8px;border-radius:50%;background:var(--data)}
.focus a{display:inline-flex;align-items:center;gap:6px;font-weight:600;text-decoration:none;font-size:14px}
.focus a:hover{text-decoration:underline}
.focus a .ic{color:currentColor}
.card{background:var(--surface);border:1px solid var(--border);border-radius:16px;box-shadow:var(--shadow);margin:0 0 20px}
.card-h{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 24px;border-bottom:1px solid var(--rule)}
.card-h h2{display:flex;align-items:center;gap:10px;font-size:16px;font-weight:620;letter-spacing:-.005em}
.card-h .aside{color:var(--muted);font-size:13px;white-space:nowrap}
.card-b{padding:8px 24px 20px}
.kpis{margin:0;display:grid;grid-template-columns:repeat(4,1fr);border-bottom:1px solid var(--rule)}
.kpi{padding:22px 24px 22px;min-width:0}
.kpi+.kpi{border-left:1px solid var(--rule)}
.kpi dt{font-size:13px;color:var(--muted);font-weight:500}
.kpi dd{margin:0}
.val{display:block;font-size:30px;line-height:1.15;font-weight:600;letter-spacing:-.02em;margin-top:6px}
.val.none{color:var(--faint);font-weight:400}
.note{display:block;margin-top:6px;font-size:13px;color:var(--muted)}
.meter{display:block;height:4px;border-radius:4px;background:var(--track);margin-top:10px;overflow:hidden;max-width:160px}
.meter i{display:block;height:100%;border-radius:4px;background:var(--data)}
.split{display:grid;grid-template-columns:1fr 1fr}
.split>div{padding:20px 24px 24px;min-width:0}
.split>div+div{border-left:1px solid var(--rule)}
h3.lbl{font-size:13px;font-weight:500;color:var(--muted);margin-bottom:10px}
.pages{list-style:none;margin:0;padding:0}
.pages li{display:flex;align-items:center;gap:10px;padding:7px 0;font-size:14.5px;overflow-wrap:anywhere;min-width:0}
.pages .rank{width:18px;color:var(--faint);font-size:13px;flex:none}
.langs{list-style:none;margin:0;padding:0}
.langs li{display:grid;grid-template-columns:minmax(72px,110px) 1fr 44px;align-items:center;gap:12px;padding:7px 0;font-size:14.5px}
.langs .bar,.t-bar{height:6px;border-radius:6px;background:var(--track);overflow:hidden}
.langs .bar i,.t-bar i{display:block;height:100%;border-radius:6px;background:var(--data)}
.langs .pct{text-align:right;color:var(--muted)}
.empty{padding:14px 16px;border:1px dashed var(--control);border-radius:10px;color:var(--muted);font-size:14px}
.card-b>.empty{margin-top:12px}
.topics{list-style:none;margin:0;padding:0}
.t-cols,.topic{display:grid;grid-template-columns:minmax(0,1fr) 72px 96px;column-gap:24px;grid-template-areas:"label count chip" "bar count chip" "more count chip"}
.plain .t-cols,.plain .topic{grid-template-columns:minmax(0,1fr) 72px;grid-template-areas:"label count" "bar count" "more count"}
.t-cols{padding:14px 0 10px;border-bottom:1px solid var(--rule);font-size:12.5px;color:var(--muted);font-weight:500;grid-template-areas:"label count chip"}
.plain .t-cols{grid-template-areas:"label count"}
.t-cols .h-q{grid-area:label}
.t-cols .h-n{grid-area:count;text-align:right}
.t-cols .h-c{grid-area:chip;text-align:center}
.topic{padding:14px 0;border-bottom:1px solid var(--rule)}
.topic:last-child{border-bottom:0}
.t-label{grid-area:label;font-size:15px;font-weight:550;overflow-wrap:anywhere;min-width:0}
.t-bar{grid-area:bar;align-self:center;margin-top:9px;height:4px}
.topic details.more{grid-area:more}
.t-count{grid-area:count;align-self:center;text-align:right;font-size:17px;font-weight:600;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.t-chip{grid-area:chip;align-self:center;justify-self:center}
.chip{display:inline-flex;align-items:center;justify-content:center;gap:4px;width:84px;height:26px;border-radius:999px;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;background:var(--c-bg);color:var(--c-ink)}
.chip svg{width:14px;height:14px;flex:none;stroke-width:2.4}
.chip.up{--c-bg:#e2f4e8;--c-ink:#17633a}
.chip.down{--c-bg:#fde8e6;--c-ink:#a3261d}
.chip.same{--c-bg:#edeff2;--c-ink:#4b515a}
.chip.new{--c-bg:#e4ecfb;--c-ink:#1e4fc2}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
details.more{margin-top:6px}
details.more summary{cursor:pointer;color:var(--muted);font-size:13px;list-style:none;display:inline-flex;align-items:center;gap:4px}
details.more summary::-webkit-details-marker{display:none}
details.more summary::after{content:"";width:6px;height:6px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(45deg) translate(-2px,-1px);margin-left:4px}
details.more[open] summary::after{transform:rotate(-135deg) translate(-1px,-2px)}
details.more ul{margin:8px 0 0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:6px}
.q{display:inline-block;max-width:100%;padding:4px 10px;border-radius:8px;background:var(--raised);color:var(--text);font-size:13.5px;overflow-wrap:anywhere}
.gaps{list-style:none;margin:0;padding:0}
.gap{padding:20px 0;border-bottom:1px solid var(--rule)}
.gap:last-child{border-bottom:0;padding-bottom:4px}
.acts{display:flex;align-items:flex-start;flex-wrap:wrap;gap:10px 8px;margin-top:14px}
.acts details[open]{flex-basis:100%}
.gap h3,.ans h4{font-size:16px;font-weight:600;letter-spacing:-.005em;overflow-wrap:anywhere;margin:0}
.meta{margin-top:4px;color:var(--muted);font-size:13.5px}
.meta b{color:var(--text);font-weight:600}
.quotes{list-style:none;margin:12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:6px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:0 16px;border-radius:10px;border:1px solid transparent;font:inherit;font-size:14px;font-weight:600;cursor:pointer;text-decoration:none;white-space:nowrap}
.btn.primary{background:var(--primary);color:var(--on-primary)}
.btn.primary:hover{opacity:.88}
.btn.ghost{background:transparent;color:var(--muted);border-color:var(--border)}
.btn.ghost:hover{color:var(--text);border-color:var(--control)}
.btn.danger:hover{color:var(--bad)}
.btn[disabled],.btn[disabled]:hover{opacity:.45;cursor:not-allowed;color:var(--muted)}
.btn.primary[disabled]{color:var(--on-primary)}
details.act>summary{list-style:none}
details.act>summary::-webkit-details-marker{display:none}
details.act[open]>summary{display:none}
.editor{display:grid;gap:10px;padding:14px;border-radius:12px;background:var(--raised)}
.editor label{font-size:13px;color:var(--muted);font-weight:500}
textarea{display:block;width:100%;min-height:96px;padding:10px 12px;border-radius:10px;border:1px solid var(--control);background:var(--surface);color:var(--text);font:inherit;font-size:15px;line-height:1.5;resize:vertical}
textarea:focus{outline:2px solid var(--data);outline-offset:0;border-color:transparent}
textarea[disabled]{opacity:.6}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.hint{color:var(--muted);font-size:13px}
.sec-h{display:flex;align-items:baseline;gap:8px;margin:22px 0 0;padding-top:20px;border-top:1px solid var(--rule)}
.sec-h h3{font-size:14px;font-weight:600}
.sec-h span{color:var(--muted);font-size:13px}
.answers{list-style:none;margin:0;padding:0}
.ans{padding:16px 0;border-bottom:1px solid var(--rule)}
.ans:last-child{border-bottom:0;padding-bottom:4px}
.ans h4{font-size:15px}
.ans .text{margin-top:6px;font-size:14.5px;overflow-wrap:anywhere;white-space:pre-line}
.foot{display:flex;align-items:center;justify-content:space-between;gap:16px 24px;flex-wrap:wrap;margin-top:28px;color:var(--muted);font-size:13.5px}
.foot p{display:flex;align-items:center;gap:8px;max-width:620px}
.foot form{margin:0}
form{margin:0}
@media (max-width:760px){
.wrap{padding:24px 16px 56px}
.head{flex-direction:column;align-items:stretch;gap:20px;margin-bottom:20px}
.dates{display:block}
.who{align-items:flex-start}
.dates::before{content:none}
.mark{width:40px;height:40px;font-size:17px;border-radius:11px}
h1{font-size:21px}
.range{display:flex}
.range a{flex:1;min-width:0;height:36px}
.card{border-radius:14px}
.card-h{padding:16px 18px}
.card-b{padding:4px 18px 16px}
.kpis{grid-template-columns:1fr 1fr}
.kpi{padding:18px}
.kpi+.kpi{border-left:0}
.kpi:nth-child(2n){border-left:1px solid var(--rule)}
.kpi:nth-child(n+3){border-top:1px solid var(--rule)}
.val{font-size:26px}
.split{grid-template-columns:1fr}
.split>div{padding:18px}
.split>div+div{border-left:0;border-top:1px solid var(--rule)}
.t-cols,.topic{grid-template-columns:minmax(0,1fr) 44px 84px;column-gap:14px;grid-template-areas:"label label label" "bar count chip" "more more more"}
.plain .t-cols,.plain .topic{grid-template-columns:minmax(0,1fr) 44px;grid-template-areas:"label label" "bar count" "more more"}
.t-cols{grid-template-areas:"label count chip"}
.plain .t-cols{grid-template-areas:"label count"}
.t-bar{margin-top:0}
.t-count{font-size:16px;margin-top:6px}
.t-chip{margin-top:6px}
.chip{width:80px}
.card-h{flex-wrap:wrap;gap:2px 12px}
.btn{min-height:44px}
.foot{flex-direction:column;align-items:flex-start}
}
`;
}

/** Renders the owner dashboard as one HTML document. Pure: no I/O. No script; every model string is escaped. */
export function renderDashboard(model: DashboardModel, opts: DashboardViewOptions): string {
  const now = validDate(opts.now) ? opts.now : new Date();
  const ro = opts.readOnly === true;
  const dis = ro ? ' disabled' : '';
  const accent = safeAccent(model.accent);
  const range: 7 | 30 | 90 = model.range === 7 || model.range === 90 ? model.range : 30;
  const name = String(model.tenantName ?? '');
  const base = `/o/${encodeURIComponent(opts.tenantId)}`;
  const hidden = (k: string, v: string | number) => `<input type="hidden" name="${esc(k)}" value="${esc(String(v))}">`;
  // `range` rides along so the action can send the owner back to the range they were looking at.
  const form = (action: string, inner: string, cls = '') =>
    `<form method="post" action="${esc(`${base}/${action}`)}"${cls ? ` class="${cls}"` : ''}>${hidden('range', range)}${inner}</form>`;

  const start = new Date(now.getTime() - range * DAY_MS);
  const since = validDate(model.countingSince) ? model.countingSince : null;
  const countingNote = since && since > start ? `Counting since ${fullDate(since)}` : null;
  const notCounting = 'Counting starts with the next chat';
  const u = model.usage;
  const questions = finite(u.questions) ? u.questions : 0;
  const perDay = questions / range;

  // ---------- header ----------
  const initial = esc((Array.from(name.trim())[0] ?? '?').toUpperCase());
  const rangeNav = ([7, 30, 90] as const)
    // The read-only sample has no range of its own and its private link must not be rewritten: no hrefs there.
    .map((r) => `<a${ro ? '' : ` href="?range=${r}"`}${r === range ? ' aria-current="page"' : ''}>${r} days</a>`)
    .join('');
  const head = `<header class="head">
<div class="who"><span class="mark" aria-hidden="true">${initial}</span><div class="who-t">
<div class="title"><h1>${esc(name)}</h1>${model.sample ? '<span class="badge">Sample data</span>' : ''}</div>
<p class="sub num">Your chatbot, last ${range} days <span class="dates">${esc(day(start))} – ${esc(fullDate(now))}</span></p></div></div>
<nav class="range" aria-label="Time range">${rangeNav}</nav>
</header>`;

  // ---------- 1. usage ----------
  const kpi = (label: string, value: string | null, note: string, extra = '') =>
    `<div class="kpi"><dt>${esc(label)}</dt><dd><span class="val num${value === null ? ' none' : ''}">${value === null ? '—' : esc(value)}</span><span class="note">${esc(note)}</span>${extra}</dd></div>`;
  const conv = fmt(u.conversations);
  const email = finite(u.emailRequests) ? Math.max(0, Math.round(u.emailRequests)) : 0;
  const pct = finite(u.answeredPct) && questions > 0 ? Math.max(0, Math.min(100, Math.round(u.answeredPct))) : null;
  const kpis = `<dl class="kpis">
${kpi('Conversations', conv, conv === null ? 'Counting from the next chat' : countingNote ?? 'Chats with a question')}
${kpi('Questions', fmt(questions), questions === 0 ? 'No questions yet' : perDay >= 1 ? `About ${fmt(perDay)} a day` : `${plural(questions, 'question')} in ${range} days`)}
${kpi('Answered', pct === null ? null : `${pct}%`, pct === null ? 'No questions yet' : 'Had an answer ready', pct === null ? '' : `<span class="meter" aria-hidden="true"><i style="width:${pct}%"></i></span>`)}
${kpi('Asked for email', fmt(email), email === 0 ? 'No one handed over yet' : email === 1 ? 'Visitor handed to you' : 'Visitors handed to you')}
</dl>`;
  const pagesList = (Array.isArray(u.topPages) ? u.topPages : []).filter((p) => typeof p === 'string' && p !== '');
  const langs = (Array.isArray(u.languages) ? u.languages : []).filter((l) => l && typeof l.lang === 'string' && finite(l.pct));
  const noData = since ? (countingNote ?? `Nothing in the last ${range} days`) : notCounting;
  const pagesHtml = pagesList.length
    ? `<ol class="pages">${pagesList.map((p, i) => `<li><span class="rank num">${i + 1}</span>${icon('page')}<span>${esc(p)}</span></li>`).join('')}</ol>${countingNote ? `<p class="note">${esc(countingNote)}</p>` : ''}`
    : `<p class="empty">${esc(noData)}</p>`;
  const langsHtml = langs.length
    ? `<ul class="langs">${langs.map((l) => {
      const p = Math.max(0, Math.min(100, Math.round(l.pct)));
      return `<li><span>${esc(langName(l.lang))}</span><span class="bar" aria-hidden="true"><i style="width:${p}%"></i></span><span class="pct num">${p}%</span></li>`;
    }).join('')}</ul>`
    : `<p class="empty">${esc(noData)}</p>`;
  const usage = `<section class="card" aria-labelledby="s-usage">
<div class="card-h"><h2 id="s-usage">${icon('chat')}Chatbot usage</h2><span class="aside">Last ${range} days</span></div>
${kpis}
<div class="split"><div><h3 class="lbl">Busiest pages</h3>${pagesHtml}</div><div><h3 class="lbl">Languages</h3>${langsHtml}</div></div>
</section>`;

  // ---------- 2. topics ----------
  const topics = (Array.isArray(model.topics) ? model.topics : []).filter((t) => t && finite(t.count));
  const maxCount = Math.max(1, ...topics.map((t) => t.count));
  const hasPrev = topics.some((t) => finite(t.previous));
  // One chip shape for every state; the arrow or word carries the meaning, colour only reinforces it.
  const chip = (t: DashboardModel['topics'][number]): string => {
    const prevNote = finite(t.previous) ? `${fmt(t.previous)} in the previous ${range} days` : '';
    const title = prevNote ? ` title="${esc(prevNote)}"` : '';
    const sr = prevNote ? `<span class="sr"> (${esc(prevNote)})</span>` : '';
    if (t.isNew) return `<span class="chip new"${title}>New${sr}</span>`;
    if (!finite(t.previous)) return `<span class="chip same">—<span class="sr"> no earlier data</span></span>`;
    const d = Math.round(t.count - t.previous);
    if (d === 0) return `<span class="chip same"${title}>Same${sr}</span>`;
    const up = d > 0;
    return `<span class="chip ${up ? 'up' : 'down'}"${title}>${icon(up ? 'up' : 'down', '')}${up ? '+' : '\u2212'}${esc(fmt(Math.abs(d)))}${sr}</span>`;
  };
  // range 90 (no previous window): no change column at all.
  const showChange = hasPrev;
  const topicItems = topics.map((t) => {
    const others = (Array.isArray(t.wordings) ? t.wordings : []).filter((w) => typeof w === 'string' && w !== t.label);
    const more = others.length
      ? `<details class="more"><summary>${esc(plural(others.length, 'other wording'))}</summary><ul>${others.map((w) => `<li class="q">${esc(w)}</li>`).join('')}</ul></details>`
      : '';
    return `<li class="topic"><p class="t-label">${esc(t.label)}</p><div class="t-bar" aria-hidden="true"><i style="width:${Math.max(2, Math.round((t.count / maxCount) * 100))}%"></i></div>${more}
<span class="t-count">${esc(fmt(t.count))}<span class="sr"> times</span></span>${showChange ? `<span class="t-chip">${chip(t)}</span>` : ''}</li>`;
  });
  const cols = `<div class="t-cols" aria-hidden="true"><span class="h-q">Question</span><span class="h-n">Asked</span>${showChange ? '<span class="h-c">Change</span>' : ''}</div>`;
  const topicsEmpty = questions === 0
    ? `No questions yet in the last ${range} days. When visitors start asking, the most common questions show here, grouped by meaning.`
    : `No answered questions to group yet in the last ${range} days.`;
  const topicsSec = `<section class="card" aria-labelledby="s-topics">
<div class="card-h"><h2 id="s-topics">${icon('spark')}What customers ask about</h2><span class="aside">${topics.length ? (hasPrev ? `Change vs previous ${range} days` : 'Most asked first') : ''}</span></div>
<div class="card-b">${topics.length ? `<div class="${showChange ? '' : 'plain'}">${cols}<ol class="topics">${topicItems.join('\n')}</ol></div>` : `<p class="empty">${esc(topicsEmpty)}</p>`}</div>
</section>`;

  // ---------- 3. missing information ----------
  let missingSec = '';
  let focus = '';
  if (model.missing) {
    const open = Array.isArray(model.missing.open) ? model.missing.open : [];
    const answered = Array.isArray(model.missing.answered) ? model.missing.answered : [];
    const gapItems = open.map((g, i) => {
      const id = esc(String(g.gapId));
      const count = finite(g.count) ? g.count : 0;
      const wc = finite(g.wordingCount) ? g.wordingCount : 0;
      const quotes = (Array.isArray(g.wordings) ? g.wordings : []).filter((w) => typeof w === 'string' && w !== g.label);
      return `<li class="gap"><h3>${esc(g.label)}</h3>
<p class="meta"><b class="num">Asked ${esc(count === 1 ? 'once' : `${fmt(count)} times`)}</b> in total · ${esc(plural(wc, 'wording'))} · last asked ${esc(ago(g.lastSeen, now))}</p>
${quotes.length ? `<ul class="quotes" aria-label="How visitors asked">${quotes.map((w) => `<li class="q">“${esc(w)}”</li>`).join('')}</ul>` : ''}
<div class="acts"><details class="act"${i === 0 ? ' open' : ''}><summary class="btn primary">Answer</summary>
${form('answer', `${hidden('gap_id', g.gapId)}<div class="editor"><label for="a-${id}">Your answer</label>
<textarea id="a-${id}" name="answer" maxlength="${MAX_ANSWER}" rows="3" required${dis}></textarea>
<div class="row"><button class="btn primary" type="submit"${dis}>Save answer</button><span class="hint">Your bot uses it straight away.</span></div></div>`)}
</details>
${form('dismiss', `${hidden('gap_id', g.gapId)}<button class="btn ghost" type="submit"${dis}>Dismiss</button>`)}</div></li>`;
    });
    const ansItems = answered.map((a) => {
      const id = esc(String(a.answerId));
      return `<li class="ans"><h4>${esc(a.question)}</h4><p class="text">${esc(a.answer)}</p>
<p class="meta">Updated ${esc(validDate(a.updatedAt) ? ago(a.updatedAt, now) : 'recently')}</p>
<div class="acts"><details class="act"><summary class="btn ghost">Edit</summary>
${form('edit', `${hidden('answer_id', a.answerId)}<div class="editor"><label for="e-${id}">Answer</label>
<textarea id="e-${id}" name="answer" maxlength="${MAX_ANSWER}" rows="3" required${dis}>${esc(a.answer)}</textarea>
<div class="row"><button class="btn primary" type="submit"${dis}>Save changes</button></div></div>`)}
</details>
${form('delete', `${hidden('answer_id', a.answerId)}<button class="btn ghost danger" type="submit"${dis}>Delete</button>`)}</div></li>`;
    });
    const openEmpty = questions === 0
      ? 'No questions yet, so nothing is missing.'
      : `Nothing missing. Your bot had an answer for every question in the last ${range} days.`;
    missingSec = `<section class="card" id="missing" aria-labelledby="s-missing">
<div class="card-h"><h2 id="s-missing">${icon('gap')}Missing information</h2><span class="aside num">${esc(`${fmt(open.length)} open`)}</span></div>
<div class="card-b">
${open.length ? `<ol class="gaps">${gapItems.join('\n')}</ol>` : `<p class="empty">${esc(openEmpty)}</p>`}
<div class="sec-h"><h3>Answered</h3><span class="num">${esc(fmt(answered.length))}</span></div>
${answered.length ? `<ol class="answers">${ansItems.join('\n')}</ol>` : `<p class="empty" style="margin-top:12px">${esc(`Answers you write show here. Your bot uses them at once, as “From ${name}”.`)}</p>`}
</div></section>`;
    if (open.length) {
      focus = `<div class="focus"><p>${esc(`${plural(open.length, 'question')} your bot couldn’t answer ${open.length === 1 ? 'is' : 'are'} waiting for you.`)}</p><a href="#missing">Answer now${icon('arrow')}</a></div>`;
    }
  }

  // ---------- footer ----------
  const exp = validDate(opts.expires) ? ` You are signed in on this browser until ${fullDate(opts.expires)}.` : '';
  const foot = `<footer class="foot">
<p>${icon('lock')}<span>${esc(ro ? 'Read-only sample with made-up numbers: actions are switched off.' : `Only you can see this page.${exp}`)}</span></p>
${form('signout-all', `<button class="btn ghost" type="submit"${dis}>Sign out everywhere</button>`)}
</footer>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>${esc(`${name}: dashboard`)}</title>
<style>
${style(accent)}
</style>
</head>
<body>
<div class="wrap" id="saved">
${head}
${opts.error ? `<p class="alert" role="alert">${esc(opts.error)}</p>` : ''}
<main>
${focus}
${usage}
${topicsSec}
${missingSec}
</main>
${foot}
</div>
</body>
</html>`;
}
