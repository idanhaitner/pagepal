import { SendEmailCommand, type SESv2Client } from '@aws-sdk/client-sesv2';
import type { Db } from '../db/client.js';
import { getTenant } from '../tenants/store.js';
import type { Notifier } from './notifier.js';

export type EmailMessage = { to: string; subject: string; text: string };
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

function emailFor(kind: string, name: string, p: Record<string, unknown>): { subject: string; text: string } {
  if (kind === 'digest') return { subject: `Weekly unanswered questions: ${name}`, text: dropSubjectLine(plain(str(p.text))) };
  return {
    subject: `New question for ${name}`,
    text: [
      `A visitor to ${name} asked a question your bot passed on to you.`,
      '',
      `Visitor email: ${flat(str(p.visitorEmail))}`,
      `Question: ${flat(str(p.question))}`,
      '',
      'Reply to the visitor directly at the address above.',
      '',
    ].join('\n'),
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
      // Postgres jsonb rejects \u0000, so NUL is dropped from recorded strings; the audit row must not fail on visitor text.
      JSON.stringify(error ? { ...payload, sent: false, error } : { ...payload, sent: true }, (_k, v: unknown) =>
        typeof v === 'string' ? v.replace(/\0/g, '') : v,
      ),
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

/** SES v2 adapter: plain-text Simple email only (no HTML, no raw MIME, so no header injection surface). */
export function sesSender(client: Pick<SESv2Client, 'send'>, from: string): SendEmail {
  return async ({ to, subject, text }) => {
    await client.send(
      new SendEmailCommand({
        FromEmailAddress: from,
        Destination: { ToAddresses: [to] },
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: 'UTF-8' },
            Body: { Text: { Data: text, Charset: 'UTF-8' } },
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
