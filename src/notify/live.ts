import { SendEmailCommand, type SESv2Client } from '@aws-sdk/client-sesv2';
import type { Db } from '../db/client.js';
import { getTenant } from '../tenants/store.js';
import { outboxSafe, type Notifier } from './notifier.js';
import { renderEmailHtml, isPlainEmail, safeHref, type Card } from './emailTemplate.js';
import { OWNER_LINK_DAYS } from '../gaps/ownerLinks.js';

export type EmailMessage = { to: string; subject: string; text: string; html?: string };
export type SendEmail = (m: EmailMessage) => Promise<void>;
export type PostSlack = (url: string, text: string) => Promise<void>;

export type LiveNotifierDeps = {
  db: Db;
  sendEmail: SendEmail;
  postSlack: PostSlack;
  /** Secrets map (SSM-loaded in prod). Read for `toEnv` / `webhookEnv` names only; values never reach the outbox. */
  env: Record<string, string | undefined>;
  /** Verified SES sender; `sesSender` puts it on the wire. Kept here so the composition root names it once. */
  from: string;
};

const SLACK_WEBHOOK = /^https:\/\/hooks\.slack\.com\/services\//;
const ENV_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;

/** One line: every control char, line or paragraph separator becomes a space. */
// eslint-disable-next-line no-control-regex
const flat = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim();
/** Multi-line plain text: keep \n, drop CR and every other control char. */
// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');
/** Slack mrkdwn: escape the three control characters so visitor text cannot form <!channel>, <@user> or <url|link>. */
const slackEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** buildGapDigest's text opens with `Subject: <its own subject>` and a blank line; the email has its real subject, so drop them. */
const dropSubjectLine = (t: string) => t.replace(/^Subject: [^\n]*\n\n?/, '');

const str = (x: unknown) => (typeof x === 'string' ? x : '');
const errName = (e: unknown) => (e instanceof Error && e.name ? e.name : 'UnknownError');

class NotifyError extends Error {
  constructor(name: string, message: string = name) {
    super(message);
    this.name = name;
  }
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Structured gaps from the digest payload, defensively re-read: anything malformed is skipped. */
function gapCards(p: Record<string, unknown>): Card[] {
  if (!Array.isArray(p.gaps)) return [];
  const cards: Card[] = [];
  for (const g of p.gaps.slice(0, 50) as unknown[]) {
    if (typeof g !== 'object' || g === null) continue;
    const o = g as Record<string, unknown>;
    const label = flat(str(o.label)).slice(0, 200);
    if (!label) continue;
    const count = Number.isFinite(Number(o.count)) ? Math.max(1, Math.floor(Number(o.count))) : 1;
    const wordings = Array.isArray(o.wordings) ? (o.wordings as unknown[]).map((w) => flat(str(w)).slice(0, 200)).filter((w) => w && w !== label).slice(0, 4) : [];
    cards.push({
      title: label,
      meta: `Asked ${plural(count, 'time')}`,
      ...(wordings.length ? { note: `Also asked as: ${wordings.map((w) => `"${w}"`).join(' · ')}` } : {}),
    });
  }
  return cards;
}

function emailFor(kind: string, name: string, p: Record<string, unknown>): { subject: string; text: string; html: string } {
  if (kind === 'digest') {
    const text = dropSubjectLine(plain(str(p.text)));
    const link = safeHref(str(p.link));
    const cards = gapCards(p);
    const n = cards.length;
    const html = renderEmailHtml({
      brand: name,
      preheader: n ? `${plural(n, 'question')} your bot could not answer this week.` : 'Your bot answered everything this week.',
      heading: n ? `${plural(n, 'question')} your bot couldn't answer` : 'Your bot answered everything this week',
      intro: n
        ? 'These are the questions visitors asked that your site does not answer yet. Write the answer once and your bot uses it straight away.'
        : 'Nothing came up that your bot could not answer. Nice work.',
      cards,
      ...(link && n ? { button: { label: 'Answer these questions', href: link }, fallbackLink: link } : {}),
      ...(link && n ? { note: `Your answers are shown to visitors as "From ${name}". The link is private and valid for ${OWNER_LINK_DAYS} days.` } : {}),
    });
    return { subject: `Weekly unanswered questions: ${name}`, text, html };
  }
  if (kind === 'ownerlink') {
    const link = safeHref(str(p.link));
    const html = renderEmailHtml({
      brand: name,
      preheader: 'Your private link to answer the questions your bot could not.',
      heading: 'Your private answer page',
      intro: 'You asked for a new link. Open it to write answers to the questions your bot could not answer. Your bot uses them straight away.',
      ...(link ? { button: { label: 'Open your answer page', href: link }, fallbackLink: link } : {}),
      note: `Your answers are shown to visitors as "From ${name}". The link is private and valid for ${OWNER_LINK_DAYS} days. Treat it like a password reset email.`,
    });
    return { subject: `Your private answer link: ${name}`, text: plain(str(p.text)), html };
  }
  const visitor = flat(str(p.visitorEmail));
  const question = flat(str(p.question));
  const mailto = isPlainEmail(visitor) ? `mailto:${visitor}?subject=${encodeURIComponent(`Re: your question to ${name}`.slice(0, 120))}` : null;
  const html = renderEmailHtml({
    brand: name,
    preheader: `A visitor asked: ${question.slice(0, 90)}`,
    heading: 'A visitor needs a human',
    intro: `Your bot could not answer this one, so it passed it on to you.`,
    quote: { label: 'Their question', text: question },
    rows: [{ label: 'Reply to', value: visitor, ...(mailto ? { href: mailto } : {}) }],
    ...(mailto ? { button: { label: 'Reply to the visitor', href: mailto } } : {}),
    note: 'Reply by email: the bot never writes to visitors itself.',
  });
  return {
    subject: `New question for ${name}`,
    text: [
      `A visitor to ${name} asked a question your bot passed on to you.`,
      '',
      `Visitor email: ${visitor}`,
      `Question: ${question}`,
      '',
      'Reply to the visitor directly at the address above.',
      '',
    ].join('\n'),
    html,
  };
}

function slackFor(kind: string, name: string, p: Record<string, unknown>): string {
  if (kind === 'digest') return slackEsc(`Weekly unanswered questions: ${name}\n${plain(str(p.text))}`);
  return slackEsc(`New question for ${name}: ${flat(str(p.question))}`);
}

/**
 * Gate C notifier: delivers by SES email or Slack webhook, then records the attempt in `outbox` (audit trail).
 * Never throws for a delivery failure: the row carries `sent: false` and `error` = the error name (no message, no URL, no resolved address).
 */
export function createLiveNotifier(deps: LiveNotifierDeps): Notifier {
  const record = (channel: string, tenantId: string, payload: Record<string, unknown>, error?: string) =>
    deps.db.query('insert into outbox(channel, tenant_id, payload) values ($1, $2, $3::jsonb)', [
      channel,
      tenantId,
      // The email went out with the full owner link; the audit row keeps it redacted. NUL is dropped so visitor text never fails the row.
      JSON.stringify(error ? { ...payload, sent: false, error } : { ...payload, sent: true }, outboxSafe),
    ]);
  const fromEnv = (name: unknown) => (typeof name === 'string' && ENV_NAME.test(name) ? deps.env[name] : undefined);

  return {
    async send(channel, tenantId, payload) {
      let error: string | undefined;
      try {
        const kind = str(payload.kind) || 'handoff';
        const name = flat((await getTenant(deps.db, tenantId))?.name ?? tenantId);
        if (channel === 'email') {
          const to = (typeof payload.to === 'string' && payload.to.trim()) || fromEnv(payload.toEnv)?.trim();
          if (!to) throw new NotifyError('NoRecipient');
          await deps.sendEmail({ to, ...emailFor(kind, name, payload) });
        } else {
          const url = fromEnv(payload.webhookEnv);
          if (!url || !SLACK_WEBHOOK.test(url)) throw new NotifyError('BadWebhookUrl');
          await deps.postSlack(url, slackFor(kind, name, payload));
        }
      } catch (e) {
        error = errName(e);
      }
      await record(channel, tenantId, payload, error);
    },
  };
}

/** SES v2 adapter: Simple content only (text plus an optional HTML part built by emailTemplate; no raw MIME, so no header injection surface). */
export function sesSender(client: Pick<SESv2Client, 'send'>, from: string): SendEmail {
  return async ({ to, subject, text, html }) => {
    await client.send(
      new SendEmailCommand({
        FromEmailAddress: from,
        Destination: { ToAddresses: [to] },
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: 'UTF-8' },
            Body: { Text: { Data: text, Charset: 'UTF-8' }, ...(html ? { Html: { Data: html, Charset: 'UTF-8' } } : {}) },
          },
        },
      }),
    );
  };
}

/** Slack incoming-webhook adapter: 5 s timeout, no redirects, error carries the HTTP status only (never the URL). */
export function slackPoster(fetchFn: typeof fetch = fetch): PostSlack {
  return async (url, text) => {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new NotifyError('SlackHttpError', `slack webhook returned ${res.status}`);
    }
  };
}
