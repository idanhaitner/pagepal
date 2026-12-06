/**
 * HTML email shell for handoff and digest messages. Everything that is not a literal in this file is escaped,
 * visitor text is shown as plain text (links in it are defanged so mail clients do not linkify them), and the only
 * links are the owner's private link and a mailto: to a validated visitor address. No scripts, no images, no
 * external CSS: inline styles in a 600 px table layout that renders in Gmail, Outlook and Apple Mail.
 */
export type Card = { title: string; meta?: string; note?: string };
export type EmailView = {
  brand: string;
  preheader: string;
  heading: string;
  intro: string;
  quote?: { label: string; text: string };
  rows?: { label: string; value: string; href?: string }[];
  cards?: Card[];
  button?: { label: string; href: string };
  fallbackLink?: string;
  note?: string;
};

const INK = '#17202a';
const MUTED = '#5b6676';
const LINE = '#e4e8ee';
const ACCENT = '#1b5fd1';
const NAVY = '#0f2a43';

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Visitor text: escaped, and "://" / "www." / "@" get a zero-width space so clients do not turn them into links. */
export const defang = (s: string) =>
  esc(s).replace(/:\/\//g, ':&#8203;//').replace(/\bwww\./gi, 'www&#8203;.').replace(/@/g, '@&#8203;');

/** True for a plain single address that is safe to put in a mailto: href. */
export const isPlainEmail = (s: string) => /^[^\s@<>"',;()[\]\\&?#%]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/.test(s);

/** http(s) URL only; anything else is dropped. */
export function safeHref(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

export function renderEmailHtml(v: EmailView): string {
  const rows = (v.rows ?? [])
    .map(
      (r) =>
        `<tr><td style="${font}padding:6px 16px 6px 0;font-size:13px;color:${MUTED};white-space:nowrap;vertical-align:top">${esc(r.label)}</td>` +
        `<td style="${font}padding:6px 0;font-size:15px;color:${INK}">${r.href ? `<a href="${esc(r.href)}" style="color:${ACCENT};text-decoration:none">${defangKeepAt(r.value)}</a>` : defang(r.value)}</td></tr>`,
    )
    .join('');
  const cards = (v.cards ?? [])
    .map(
      (c, i) =>
        `<tr><td style="padding:0 0 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:12px"><tr>` +
        `<td width="44" valign="top" style="padding:16px 0 16px 16px"><div style="${font}width:28px;height:28px;line-height:28px;border-radius:14px;background:#e8f0fd;color:${ACCENT};font-size:13px;font-weight:700;text-align:center">${i + 1}</div></td>` +
        `<td style="${font}padding:14px 16px 14px 8px"><div style="font-size:16px;line-height:1.4;font-weight:600;color:${INK}">${defang(c.title)}</div>` +
        (c.meta ? `<div style="font-size:13px;color:${MUTED};padding-top:4px">${esc(c.meta)}</div>` : '') +
        (c.note ? `<div style="font-size:13px;color:${MUTED};padding-top:6px">${defang(c.note)}</div>` : '') +
        `</td></tr></table></td></tr>`,
    )
    .join('');
  const quote = v.quote
    ? `<div style="${font}font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${MUTED};padding:20px 0 6px">${esc(v.quote.label)}</div>` +
      `<div style="${font}border-left:4px solid ${ACCENT};background:#f5f8fe;padding:14px 18px;font-size:17px;line-height:1.5;color:${INK};border-radius:0 8px 8px 0">${defang(v.quote.text)}</div>`
    : '';
  const button = v.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 6px"><tr><td style="border-radius:10px;background:${ACCENT}">` +
      `<a href="${esc(v.button.href)}" style="${font}display:inline-block;padding:14px 28px;font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px">${esc(v.button.label)}</a></td></tr></table>`
    : '';
  const fallback = v.fallbackLink
    ? `<div style="${font}font-size:12px;line-height:1.5;color:${MUTED};word-break:break-all;padding-top:8px">Button not working? Paste this private link into your browser:<br>${esc(v.fallbackLink)}</div>`
    : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(v.heading)}</title></head>
<body style="margin:0;padding:0;background:#eef1f5">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eef1f5">${defang(v.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f5"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px">
<tr><td style="background:${NAVY};border-radius:16px 16px 0 0;padding:26px 32px">
<div style="${font}font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#8fb4e8">Support assistant</div>
<div style="${font}font-size:24px;font-weight:700;color:#ffffff;padding-top:4px">${esc(v.brand)}</div></td></tr>
<tr><td style="background:#ffffff;padding:32px;border-radius:0 0 16px 16px">
<div style="${font}font-size:24px;line-height:1.25;font-weight:700;color:${INK}">${esc(v.heading)}</div>
<div style="${font}font-size:16px;line-height:1.55;color:${MUTED};padding-top:10px">${esc(v.intro)}</div>
${quote}
${rows ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:18px">${rows}</table>` : ''}
${cards ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px">${cards}</table>` : ''}
${button}${fallback}
${v.note ? `<div style="${font}font-size:14px;line-height:1.55;color:${MUTED};padding-top:18px">${esc(v.note)}</div>` : ''}
</td></tr>
<tr><td style="${font}padding:18px 32px;font-size:12px;line-height:1.5;color:#8792a2;text-align:center">Sent by the Secure Support Bot assistant on ${esc(v.brand)}'s website.<br>Private to you. Please don't forward this message.</td></tr>
</table></td></tr></table></body></html>`;
}

/** The visitor's own address is shown as written (it is a validated plain address; the zero-width break would corrupt copy-paste). */
const defangKeepAt = (s: string) => esc(s);
