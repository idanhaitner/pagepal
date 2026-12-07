import { contrast, ensureContrast } from '../../widget/src/config.js';
import { cleanBrand } from '../tenants/brand.js';
import type { Tenant } from '../tenants/types.js';
import { esc } from './esc.js';

/** Generic starter questions that fit most business sites; the widget drops any it cannot use. */
const PROSPECT_SUGGESTIONS = 'What do you offer?|What are your prices?|How can I contact you?';
const DEFAULT_ACCENT = '#1b5fd1';
const GENERIC: Record<'sans' | 'serif' | 'mono', string> = {
  sans: 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
  serif: '"Iowan Old Style","Palatino Linotype",Georgia,serif',
  mono: 'ui-monospace,"SF Mono",Menlo,Consolas,monospace',
};
const RADIUS = { square: '4px', soft: '12px', round: '20px' } as const;

const googleCss = (family: string) => `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}&display=swap`;

/** The families this page loads from Google Fonts (only ones the prospect's own site loads from there). */
function googleFonts(b: ReturnType<typeof cleanBrand>): string[] {
  const out: string[] = [];
  if (b.font && b.fontFromGoogle) out.push(b.font);
  if (b.headingFont && b.headingFontFromGoogle) out.push(b.headingFont);
  return out;
}

/** CSP for the prospect page. Google Fonts hosts are added only when the page loads a font from there. */
export function prospectCsp(tenant: Tenant, apiBase: string): string {
  const g = googleFonts(cleanBrand(tenant.brand)).length > 0;
  return [
    "default-src 'none'",
    "script-src 'self'",
    `connect-src ${apiBase} 'self'`,
    `style-src 'self' 'unsafe-inline'${g ? ' https://fonts.googleapis.com' : ''}`,
    `font-src ${g ? 'https://fonts.gstatic.com' : "'none'"}`,
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * The private demo page, dressed in the prospect's own look (colour, fonts, corners, logo) when the crawl found it.
 * Every brand value is re-validated here (cleanBrand) and HTML-escaped, so a bad stored value can only fall back.
 */
export function prospectPage(tenant: Tenant, apiBase: string): string {
  const host = tenant.allowedLinkDomains[0] ?? 'prospect';
  const token = tenant.viewToken ?? '';
  const b = cleanBrand(tenant.brand);
  const acc = b.accent ?? DEFAULT_ACCENT;
  const accFg = contrast(acc, '#ffffff') >= contrast(acc, '#0f1115') ? '#ffffff' : '#0f1115';
  const accSolid = ensureContrast(acc, accFg);
  const link = ensureContrast(acc, '#ffffff');
  const generic = GENERIC[b.fontGeneric ?? 'sans'];
  const body = b.font ? `"${b.font}",${generic}` : generic;
  const heading = b.headingFont ? `"${b.headingFont}",${generic}` : body;
  const r = RADIUS[b.corners ?? 'round'];
  const qs = `?t=${encodeURIComponent(token)}`;
  const id = encodeURIComponent(tenant.id);
  const logo = b.hasLogo ? `${apiBase}/p/${id}/logo${qs}` : '';
  const initial = host.charAt(0).toUpperCase();
  const widgetAttrs: Record<string, string> = {
    'data-tenant': tenant.id,
    'data-token': token,
    'data-api': apiBase,
    'data-title': host.slice(0, 60),
    'data-suggest': PROSPECT_SUGGESTIONS,
    'data-accent': acc,
    // The page already sets the prospect's font with the right generic fallback; the widget inherits it.
    'data-font': 'page',
    // A heading font only when this page can load it (Google Fonts); otherwise the widget keeps its own weights.
    ...(b.headingFont && b.headingFontFromGoogle ? { 'data-heading-font': b.headingFont } : {}),
    ...(b.corners ? { 'data-corners': b.corners } : {}),
    ...(logo ? { 'data-logo': logo } : {}),
  };
  const attrs = Object.entries(widgetAttrs)
    .map(([k, v]) => `${k}="${esc(v)}"`)
    .join(' ');
  const fontLinks = googleFonts(b)
    .map((f) => `<link rel="stylesheet" href="${esc(googleCss(f))}">`)
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>Private demo for ${esc(host)}</title>
${fontLinks}
<style>
:root{--acc:${accSolid};--accfg:${accFg};--link:${link};--fg:#1b1e26;--mut:#5a6070;--line:color-mix(in srgb,var(--acc) 10%,#e6e3dd);--bg:color-mix(in srgb,var(--acc) 5%,#f7f6f3);--card:#fff;--r:${r};--body:${body};--head:${heading}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:var(--bg);color:var(--fg);font:17px/1.65 var(--body);-webkit-font-smoothing:antialiased}
.top{display:flex;align-items:center;gap:12px;max-width:44rem;margin:0 auto;padding:28px 20px 0}
.mark{display:grid;place-items:center;width:40px;height:40px;border-radius:min(var(--r),11px);overflow:hidden;background:var(--acc);color:var(--accfg);font:700 18px/1 var(--head);box-shadow:0 1px 2px rgba(20,24,32,.12),0 0 0 1px rgba(20,24,32,.06)}
.mark img{width:100%;height:100%;object-fit:cover;background:#fff}
.host{font:600 1.05rem/1.2 var(--head);letter-spacing:-.01em}
.tag{margin-left:auto;padding:4px 10px;border-radius:999px;background:color-mix(in srgb,var(--acc) 10%,#fff);color:var(--link);font-size:.78rem;font-weight:600;letter-spacing:.02em}
main{max-width:44rem;margin:20px auto 140px;padding:0 20px}
.card{background:var(--card);border-radius:min(var(--r),18px);padding:44px 40px;box-shadow:0 1px 2px rgba(20,24,32,.04),0 18px 40px -22px rgba(20,24,32,.28),0 0 0 1px var(--line)}
.eyebrow{margin:0 0 10px;color:var(--link);font-size:.8rem;font-weight:650;letter-spacing:.08em;text-transform:uppercase}
h1{margin:0 0 14px;font:600 clamp(1.7rem,4.2vw,2.35rem)/1.15 var(--head);letter-spacing:-.02em;text-wrap:balance}
p{margin:0 0 12px;color:var(--mut)}
ol{margin:24px 0 8px;padding:0;list-style:none;counter-reset:s;display:grid;gap:14px}
li{counter-increment:s;display:grid;grid-template-columns:28px 1fr;gap:12px;color:var(--fg)}
li::before{content:counter(s);display:grid;place-items:center;width:28px;height:28px;border-radius:min(var(--r),14px);background:color-mix(in srgb,var(--acc) 12%,#fff);color:var(--link);font-weight:700;font-size:.85rem}
a{color:var(--link);text-underline-offset:3px;text-decoration-thickness:1px}
.more{margin-top:24px;padding-top:20px;border-top:1px solid var(--line)}
.note{margin-top:18px;font-size:.88rem}
::selection{background:color-mix(in srgb,var(--acc) 22%,#fff)}
@media (max-width:520px){.card{padding:32px 22px}.tag{display:none}}
</style>
</head>
<body>
<header class="top"><span class="mark" aria-hidden="true">${logo ? `<img src="${esc(logo)}" alt="">` : esc(initial)}</span><span class="host">${esc(host)}</span><span class="tag">Private demo</span></header>
<main>
<div class="card">
<p class="eyebrow">Your website's own assistant</p>
<h1>Answers for ${esc(host)} visitors, from your own pages</h1>
<p>This assistant answers from the pages of ${esc(host)}, in your site's colours and fonts. Try it with the chat button.</p>
<ol>
<li><span>Open the chat with the button in the bottom-right corner.</span></li>
<li><span>Ask what your customers usually ask, or tap a suggested question.</span></li>
<li><span>Each answer links the page it came from. When the site does not cover a question, the assistant says so and offers an email handoff.</span></li>
</ol>
<p class="more">Curious what you would see as the owner? <a href="/p/${esc(id)}/dashboard${esc(qs)}">See a sample owner dashboard</a> (made-up numbers).</p>
<p class="note">This demo is private and expires automatically.</p>
</div>
</main>
<script src="/widget.js" ${attrs} defer></script>
</body>
</html>`;
}
