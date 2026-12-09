import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { SendEmailCommand } from '@aws-sdk/client-sesv2';
import { openDb, type Db } from '../src/db/client.js';
import { parseTenant, seedTenants } from '../src/tenants/store.js';
import type { Tenant } from '../src/tenants/types.js';
import { createLiveNotifier, sesSender, slackPoster } from '../src/notify/live.js';
import { handleHandoff } from '../src/notify/handoff.js';
import { createApp } from '../src/server/app.js';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { createFakeLlm } from '../src/ai/llm.js';

const FROM = 'bot@mail.fictional.test';
const HOOK = 'https://hooks.slack.com/services/T000/B000/secretpart';
const base: Tenant = {
  id: 'loc', name: 'Fictional Bikes', tier: 'local', allowedOrigins: ['https://a.test'], allowedLinkDomains: ['a.test'],
  sources: {}, rateLimit: { max: 20, windowSec: 600 }, dailySpendCapUsd: 1, handoff: { email: 'owner@a.test' },
};
const saas: Tenant = { ...base, id: 'sa', name: 'Fictional Docs', tier: 'saas', handoff: { emailEnv: 'DEMO_OWNER_EMAIL', slackWebhookEnv: 'SA_SLACK' } };

type Mail = { to: string; subject: string; text: string; html?: string };
let db: Db;
let mails: Mail[];
let posts: { url: string; text: string }[];
let sendEmail: (m: Mail) => Promise<void>;
let postSlack: (url: string, text: string) => Promise<void>;
let env: Record<string, string | undefined>;

const live = () =>
  createLiveNotifier({ db, sendEmail: (m) => sendEmail(m), postSlack: (u, t) => postSlack(u, t), env, from: FROM });
const outbox = async () =>
  (await db.query<{ channel: string; tenant_id: string; payload: any }>('select channel, tenant_id, payload from outbox order by id')).rows;

beforeEach(async () => {
  db = await openDb();
  await seedTenants(db, [base, saas]);
  mails = [];
  posts = [];
  sendEmail = async (m) => void mails.push(m);
  postSlack = async (url, text) => void posts.push({ url, text });
  env = { DEMO_OWNER_EMAIL: 'demo-owner@a.test', SA_SLACK: HOOK };
});

describe('live notifier: email', () => {
  it('handoff email goes to the tenant email once, plain text, subject names the tenant', async () => {
    await live().send('email', 'loc', { kind: 'handoff', to: 'owner@a.test', visitorEmail: 'v@x.co', question: 'call me' });
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toBe('owner@a.test');
    expect(mails[0]!.subject).toBe('New question for Fictional Bikes');
    expect(mails[0]!.text).toContain('call me');
    expect(mails[0]!.text).toContain('v@x.co');
    expect(mails[0]!.text).not.toMatch(/<[a-z!/]/i);
  });
  it('to falls back to env[toEnv] when the tenant has no email', async () => {
    await live().send('email', 'sa', { kind: 'handoff', to: null, toEnv: 'DEMO_OWNER_EMAIL', visitorEmail: 'v@x.co', question: 'q' });
    expect(mails.map((m) => m.to)).toEqual(['demo-owner@a.test']);
  });
  it('visitor question is escaped of control chars (no header or line injection)', async () => {
    await live().send('email', 'loc', {
      kind: 'handoff', to: 'owner@a.test', visitorEmail: 'v@x.co', question: 'hi\r\nBcc: evil@x.co\u0000\u001b[31m\u2028end',
    });
    const t = mails[0]!.text;
    const line = t.split('\n').find((l) => l.includes('hi'))!;
    expect(line).toContain('hi Bcc: evil@x.co');
    expect(line).toContain('end');
    // eslint-disable-next-line no-control-regex
    expect(t).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/);
    expect(t.split('\n').some((l) => l.startsWith('Bcc:'))).toBe(false);
  });
  it('digest email: subject "Weekly unanswered questions: <name>", body is the digest text without its stale Subject: line', async () => {
    await live().send('email', 'loc', { kind: 'digest', to: 'owner@a.test', subject: 'x', text: 'Subject: x\n\n1. where?\n', markdown: '1. where?', link: null });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: 'owner@a.test', subject: 'Weekly unanswered questions: Fictional Bikes', text: '1. where?\n' });
    expect(mails[0]!.html).toContain('Fictional Bikes');
  });
  it('ownerlink email: own subject, link in text and HTML button; the audit row keeps it redacted', async () => {
    const link = `https://chat.test/o/loc?t=${'cd'.repeat(32)}`;
    await live().send('email', 'loc', { kind: 'ownerlink', to: 'owner@a.test', text: `Your link:\n${link}\n`, link });
    expect(mails[0]).toMatchObject({ to: 'owner@a.test', subject: 'Your private answer link: Fictional Bikes' });
    expect(mails[0]!.text).toContain(link);
    expect(mails[0]!.html).toContain(link);
    expect(mails[0]!.html).not.toContain('A visitor needs a human');
    expect(JSON.stringify(await outbox())).not.toContain('cd'.repeat(32));
  });
  it('successful send writes an outbox audit row with the payload', async () => {
    const p = { kind: 'handoff', to: 'owner@a.test', visitorEmail: 'v@x.co', question: 'q' };
    await live().send('email', 'loc', p);
    expect(await outbox()).toEqual([{ channel: 'email', tenant_id: 'loc', payload: { ...p, sent: true } }]);
  });
  it('sendEmail rejecting -> no throw, outbox row with channel and error name only', async () => {
    sendEmail = async () => {
      const e = new Error('ses password hunter2');
      e.name = 'MessageRejected';
      throw e;
    };
    await expect(live().send('email', 'loc', { kind: 'handoff', to: 'owner@a.test', visitorEmail: 'v@x.co', question: 'q' })).resolves.toBeUndefined();
    const rows = await outbox();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.channel).toBe('email');
    expect(rows[0]!.payload.error).toBe('MessageRejected');
    expect(rows[0]!.payload.sent).toBe(false);
    expect(JSON.stringify(rows)).not.toContain('hunter2');
  });
  it('no email and no resolvable emailEnv -> not sent, outbox error NoRecipient', async () => {
    env = {};
    await live().send('email', 'sa', { kind: 'handoff', to: null, toEnv: 'DEMO_OWNER_EMAIL', visitorEmail: 'v@x.co', question: 'q' });
    await live().send('email', 'loc', { kind: 'handoff', to: null, visitorEmail: 'v@x.co', question: 'q' });
    expect(mails).toEqual([]);
    expect((await outbox()).map((r) => r.payload.error)).toEqual(['NoRecipient', 'NoRecipient']);
  });
  it('outbox rows never hold the resolved env address', async () => {
    await live().send('email', 'sa', { kind: 'handoff', to: null, toEnv: 'DEMO_OWNER_EMAIL', visitorEmail: 'v@x.co', question: 'q' });
    expect(JSON.stringify(await outbox())).not.toContain('demo-owner@a.test');
  });
});

describe('live notifier: slack', () => {
  it('posts to env[webhookEnv] and writes an audit row without the URL', async () => {
    await live().send('slack', 'sa', { kind: 'handoff', webhookEnv: 'SA_SLACK', question: 'is <!channel> & you there?' });
    expect(posts).toHaveLength(1);
    expect(posts[0]!.url).toBe(HOOK);
    expect(posts[0]!.text).toContain('Fictional Docs');
    expect(posts[0]!.text).toContain('&lt;!channel&gt; &amp; you');
    const rows = await outbox();
    expect(rows).toEqual([{ channel: 'slack', tenant_id: 'sa', payload: { kind: 'handoff', webhookEnv: 'SA_SLACK', question: 'is <!channel> & you there?', sent: true } }]);
    expect(JSON.stringify(rows)).not.toContain('hooks.slack.com');
  });
  it.each([
    ['non-slack host', 'https://hooks.example/services/x'],
    ['http', 'http://hooks.slack.com/services/x'],
    ['lookalike host', 'https://hooks.slack.com.evil.test/services/x'],
    ['missing', undefined],
  ])('bad webhook URL (%s) -> not posted, outbox error BadWebhookUrl', async (_n, url) => {
    env = { SA_SLACK: url };
    await live().send('slack', 'sa', { kind: 'handoff', webhookEnv: 'SA_SLACK', question: 'q' });
    expect(posts).toEqual([]);
    const rows = await outbox();
    expect(rows.map((r) => [r.channel, r.payload.error])).toEqual([['slack', 'BadWebhookUrl']]);
    if (url) expect(JSON.stringify(rows)).not.toContain(url);
  });
  it('webhookEnv that is not an env-var name is never looked up -> BadWebhookUrl', async () => {
    env = { sa_slack: HOOK };
    await live().send('slack', 'sa', { kind: 'handoff', webhookEnv: 'sa_slack', question: 'q' });
    expect(posts).toEqual([]);
    expect((await outbox()).map((r) => r.payload.error)).toEqual(['BadWebhookUrl']);
  });
  it('postSlack rejecting -> no throw, outbox row with error name', async () => {
    postSlack = async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    };
    await live().send('slack', 'sa', { kind: 'handoff', webhookEnv: 'SA_SLACK', question: 'q' });
    expect((await outbox()).map((r) => [r.channel, r.payload.error])).toEqual([['slack', 'TimeoutError']]);
  });
});

describe('sesSender', () => {
  it('sends text plus an HTML part when the message has one', async () => {
    const send = vi.fn(async (_c: unknown) => ({}));
    await sesSender({ send } as never, FROM)({ to: 'owner@a.test', subject: 'S', text: 'body', html: '<p>hi</p>' });
    const cmd = send.mock.calls[0]![0] as SendEmailCommand;
    expect(cmd.input.Content!.Simple!.Body!.Text!.Data).toBe('body');
    expect(cmd.input.Content!.Simple!.Body!.Html!.Data).toBe('<p>hi</p>');
    expect(cmd.input.Content!.Raw).toBeUndefined();
  });

  it('builds a Simple, text-only SendEmailCommand', async () => {
    const send = vi.fn(async (_c: unknown) => ({}));
    await sesSender({ send } as never, FROM)({ to: 'owner@a.test', subject: 'S', text: 'body' });
    expect(send).toHaveBeenCalledTimes(1);
    const cmd = send.mock.calls[0]![0] as SendEmailCommand;
    expect(cmd).toBeInstanceOf(SendEmailCommand);
    expect(cmd.input.FromEmailAddress).toBe(FROM);
    expect(cmd.input.Destination).toEqual({ ToAddresses: ['owner@a.test'] });
    const simple = cmd.input.Content!.Simple!;
    expect(simple.Subject!.Data).toBe('S');
    expect(simple.Body!.Text!.Data).toBe('body');
    expect(simple.Body!.Html).toBeUndefined();
    expect(cmd.input.Content!.Raw).toBeUndefined();
    expect(cmd.input.Content!.Template).toBeUndefined();
  });
  it('propagates client errors (the notifier records them)', async () => {
    const send = async () => {
      throw Object.assign(new Error('x'), { name: 'AccessDeniedException' });
    };
    await expect(sesSender({ send } as never, FROM)({ to: 'a@b.co', subject: 's', text: 't' })).rejects.toMatchObject({ name: 'AccessDeniedException' });
  });
});

describe('slackPoster', () => {
  it('POSTs JSON text with a 5 s timeout and redirect: error', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetchFn = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => new Response('ok', { status: 200 }));
    await slackPoster(fetchFn as typeof fetch)(HOOK, 'hello');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [u, init] = fetchFn.mock.calls[0]!;
    expect(u).toBe(HOOK);
    expect(init!.method).toBe('POST');
    expect(init!.redirect).toBe('error');
    expect(init!.signal).toBeInstanceOf(AbortSignal);
    expect(timeout).toHaveBeenCalledWith(5000);
    expect(JSON.parse(String(init!.body))).toEqual({ text: 'hello' });
    timeout.mockRestore();
  });
  it('non-2xx -> rejects with a named error that holds no URL', async () => {
    const fetchFn = async () => new Response('no_service', { status: 404 });
    const e = await slackPoster(fetchFn as typeof fetch)(HOOK, 'x').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).name).toBe('SlackHttpError');
    expect(String((e as Error).message)).not.toContain('hooks.slack.com');
  });
});

describe('parseTenant handoff.emailEnv', () => {
  const raw = (emailEnv: unknown) => ({ ...base, handoff: { emailEnv } });
  it.each(['DEMO_OWNER_EMAIL', 'ABC', 'A1_B2'])('accepts %s', (v) => {
    expect(parseTenant(raw(v)).handoff.emailEnv).toBe(v);
  });
  it.each(['AB', 'demo_owner', '_ABC', '1ABC', 'A-BC', 'A'.repeat(65), 'ABC ', '', 42, null])('rejects %j', (v) => {
    expect(() => parseTenant(raw(v))).toThrow(/handoff\.emailEnv/);
  });
  it('absent stays absent', () => {
    expect(parseTenant(base).handoff.emailEnv).toBeUndefined();
  });
});

describe('parseTenant handoff.slackWebhookEnv', () => {
  const raw = (slackWebhookEnv: unknown) => ({ ...base, tier: 'saas', handoff: { slackWebhookEnv } });
  it.each(['SAAS_SLACK_WEBHOOK_URL', 'SLACK_WEBHOOK_PAGESTACK'])('accepts %s', (v) => {
    expect(parseTenant(raw(v)).handoff.slackWebhookEnv).toBe(v);
  });
  it.each(['https://hooks.slack.com/services/x', 'slack', 'AB', '_X_Y', 'A B C', '', 7])('rejects %j', (v) => {
    expect(() => parseTenant(raw(v))).toThrow(/handoff\.slackWebhookEnv/);
  });
  it('config/tenants.json still parses', () => {
    const raw = JSON.parse(readFileSync('config/tenants.json', 'utf8')) as unknown;
    const list = Array.isArray(raw) ? raw : (raw as { tenants: unknown[] }).tenants;
    expect(list.length).toBeGreaterThan(0);
    for (const t of list) expect(() => parseTenant(t)).not.toThrow();
  });
});

describe('Review Focus 3: SES or Slack down during a handoff', () => {
  beforeEach(() => {
    sendEmail = async () => {
      throw Object.assign(new Error('ses down'), { name: 'ServiceUnavailable' });
    };
    postSlack = async () => {
      throw Object.assign(new Error('slack down'), { name: 'SlackHttpError' });
    };
  });
  it('handleHandoff: handoff stored, no throw, failures written to outbox with channel and error name', async () => {
    await expect(handleHandoff({ db, notifier: live() }, saas, 'v@x.co', 'help please')).resolves.toBeUndefined();
    const h = await db.query('select tenant_id, email, question from handoffs');
    expect(h.rows).toEqual([{ tenant_id: 'sa', email: 'v@x.co', question: 'help please' }]);
    expect((await outbox()).map((r) => [r.channel, r.payload.error])).toEqual([
      ['email', 'ServiceUnavailable'],
      ['slack', 'SlackHttpError'],
    ]);
  });
  it('POST /v1/handoff still returns 202 queued', async () => {
    const app = createApp({
      db, embedder: createFakeEmbedder(), llm: createFakeLlm(() => 'x'), notifier: live(), canary: 'CANARY-x',
      visitorSecret: 's', clientIp: () => '203.0.113.7',
    });
    const res = await app.request('/v1/handoff', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://a.test' },
      body: JSON.stringify({ tenantId: 'loc', email: 'v@x.co', question: 'call me' }),
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: 'queued' });
    expect((await db.query('select count(*)::int as n from handoffs')).rows).toEqual([{ n: 1 }]);
    expect((await outbox()).map((r) => [r.channel, r.payload.error])).toEqual([['email', 'ServiceUnavailable']]);
  });
});

describe('handleHandoff payload with emailEnv', () => {
  it('carries the env NAME (toEnv), never the resolved address', async () => {
    const calls: unknown[][] = [];
    process.env.DEMO_OWNER_EMAIL = 'real-owner@a.test';
    try {
      await handleHandoff({ db, notifier: { send: async (...a) => void calls.push(a) } }, { ...base, handoff: { emailEnv: 'DEMO_OWNER_EMAIL' } }, 'v@x.co', 'q');
    } finally {
      delete process.env.DEMO_OWNER_EMAIL;
    }
    expect(calls).toEqual([['email', 'loc', { kind: 'handoff', to: null, toEnv: 'DEMO_OWNER_EMAIL', visitorEmail: 'v@x.co', question: 'q' }]]);
  });
});


describe('HTML email design', () => {
  const mk = () => createLiveNotifier({ db, sendEmail: (m) => sendEmail(m), postSlack: (u, t) => postSlack(u, t), env, from: FROM });
  const html = () => mails[mails.length - 1]!.html!;

  it('handoff: branded header, quote block, reply button; visitor text is escaped and never linkified', async () => {
    await mk().send('email', 'loc', { kind: 'handoff', to: 'owner@a.test', visitorEmail: 'v@x.co', question: '<script>alert(1)</script> see https://evil.test/x and www.evil.test, mail a@b.co' });
    const h = html();
    expect(h).toContain('Fictional Bikes');
    expect(h).toContain('A visitor needs a human');
    expect(h).toContain('href="mailto:v@x.co?subject=');
    expect(h).not.toContain('<script');
    expect(h).toContain('&lt;script&gt;');
    expect(h).not.toContain('https://evil.test');
    expect(h).not.toContain('www.evil.test');
    expect(h).not.toMatch(/href="https?:/);
    expect(h).not.toMatch(/<(img|iframe|form|link|style|script)\b/i);
  });

  it('handoff: an address that is not a plain single address gets no mailto link', async () => {
    await mk().send('email', 'loc', { kind: 'handoff', to: 'owner@a.test', visitorEmail: 'a@b.co?cc=evil@x.co', question: 'q' });
    expect(html()).not.toContain('mailto:');
  });

  it('digest: numbered cards from the structured gaps, one button to the private link, nothing from visitors becomes a link', async () => {
    await mk().send('email', 'loc', {
      kind: 'digest', to: 'owner@a.test', subject: 'x', text: 'Subject: x\n\n1. a\n', markdown: '', link: 'https://chat.example/o/loc?t=abc',
      gaps: [{ label: 'Do you ship to <b>Mars</b>?', count: 4, wordings: ['Do you ship to <b>Mars</b>?', 'mars delivery http://evil.test'] }, { label: 'Can I buy you?', count: 1, wordings: [] }],
    });
    const h = html();
    expect(h).toContain('2 questions your bot couldn&#39;t answer');
    expect(h).toContain('Asked 4 times');
    expect(h).toContain('&lt;b&gt;Mars&lt;/b&gt;');
    expect(h).not.toContain('<b>Mars');
    expect(h).not.toContain('http://evil.test');
    expect(h.match(/href="https?:[^"]*"/g)).toEqual(['href="https://chat.example/o/loc?t=abc"']);
    expect(h).toContain('Answer these questions');
  });

  it('digest: a non-http link is dropped, and an empty week has no button', async () => {
    await mk().send('email', 'loc', { kind: 'digest', to: 'owner@a.test', subject: 'x', text: 'x', markdown: '', link: 'javascript:alert(1)', gaps: [{ label: 'q', count: 1, wordings: [] }] });
    expect(html()).not.toContain('javascript:');
    await mk().send('email', 'loc', { kind: 'digest', to: 'owner@a.test', subject: 'x', text: 'x', markdown: '', link: null, gaps: [] });
    expect(html()).toContain('answered everything');
    expect(html()).not.toMatch(/href=/);
  });
});
