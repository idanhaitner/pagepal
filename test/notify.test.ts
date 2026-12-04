import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { seedTenants } from '../src/tenants/store.js';
import type { Tenant } from '../src/tenants/types.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { handleHandoff } from '../src/notify/handoff.js';
import { purgeExpired } from '../src/notify/purge.js';
import { buildDigest } from '../src/digest/digest.js';

const base: Tenant = {
  id: 'loc', name: 'Fictional Bikes', tier: 'local', allowedOrigins: ['https://a.test'], allowedLinkDomains: ['a.test'],
  sources: {}, rateLimit: { max: 20, windowSec: 600 }, dailySpendCapUsd: 1, handoff: { email: 'owner@a.test' },
};
const saas: Tenant = { ...base, id: 'sa', tier: 'saas', handoff: { email: 'team@s.test', slackWebhookEnv: 'SAAS_SLACK_WEBHOOK_URL' } };
const DAY = 86_400_000;

let db: Db;
beforeEach(async () => {
  db = await openDb();
});
const outbox = async () => (await db.query<{ channel: string; tenant_id: string; payload: any }>('select channel, tenant_id, payload from outbox order by id')).rows;

describe('handoff', () => {
  it('local tier: one email outbox row, no slack', async () => {
    await handleHandoff({ db, notifier: createOutboxNotifier(db) }, base, 'v@x.co', 'call me');
    const rows = await outbox();
    expect(rows.map((r) => r.channel)).toEqual(['email']);
    expect(rows[0]!.payload).toEqual({ kind: 'handoff', to: 'owner@a.test', visitorEmail: 'v@x.co', question: 'call me' });
  });
  it('saas tier with slack env: email and slack, payload holds env name only', async () => {
    process.env.SAAS_SLACK_WEBHOOK_URL = 'https://hooks.example/secret-value';
    try {
      await handleHandoff({ db, notifier: createOutboxNotifier(db) }, saas, 'v@x.co', 'q');
      const rows = await outbox();
      expect(rows.map((r) => r.channel)).toEqual(['email', 'slack']);
      expect(rows[1]!.payload).toEqual({ kind: 'handoff', webhookEnv: 'SAAS_SLACK_WEBHOOK_URL', question: 'q' });
      expect(JSON.stringify(rows)).not.toContain('secret-value');
    } finally {
      delete process.env.SAAS_SLACK_WEBHOOK_URL;
    }
  });
  it('saas tier without slackWebhookEnv: no slack', async () => {
    await handleHandoff({ db, notifier: createOutboxNotifier(db) }, { ...saas, handoff: { email: 't@s.test' } }, 'v@x.co', 'q');
    expect((await outbox()).map((r) => r.channel)).toEqual(['email']);
  });
  it('handoff row has delete_after 30 days out', async () => {
    const now = new Date('2026-03-01T00:00:00Z');
    await handleHandoff({ db, notifier: createOutboxNotifier(db) }, base, 'v@x.co', 'q', now);
    const { rows } = await db.query<{ d: number }>(`select extract(epoch from (delete_after - $1::timestamptz)) as d from handoffs`, [now.toISOString()]);
    expect(Number(rows[0]!.d)).toBe(30 * 86400);
  });
});

describe('digest', () => {
  const msg = (t: string, q: string, answered = false, at = '2026-03-05T00:00:00Z') =>
    db.query(`insert into messages(tenant_id, created_at, question, answer, answered) values ($1,$2,$3,'a',$4)`, [t, at, q, answered]);
  const since = new Date('2026-03-01T00:00:00Z');
  it('groups by lowercased trimmed question', async () => {
    await msg('sa', 'Do you rent e-bikes?');
    await msg('sa', 'do you rent e-bikes? ');
    await msg('sa', 'Other thing');
    const d = await buildDigest(db, 'sa', since);
    expect(d.unanswered).toEqual([
      { question: 'Do you rent e-bikes?', count: 2 },
      { question: 'Other thing', count: 1 },
    ]);
    expect(d.markdown).toContain('- (2) Do you rent e-bikes?');
  });
  it('ignores answered, other tenants and messages before since', async () => {
    await msg('sa', 'answered one', true);
    await msg('other', 'other tenant');
    await msg('sa', 'too old', false, '2026-02-01T00:00:00Z');
    const d = await buildDigest(db, 'sa', since);
    expect(d.unanswered).toEqual([]);
    expect(d.markdown).toMatch(/no unanswered/i);
  });
  it('strips newlines so a question cannot forge list lines, and caps at 50 rows', async () => {
    await msg('sa', 'hi\n- (999) forged');
    const d = await buildDigest(db, 'sa', since);
    expect(d.markdown.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(1);
    for (let i = 0; i < 60; i++) await msg('sa', `q${String(i).padStart(2, '0')}`);
    const d2 = await buildDigest(db, 'sa', since);
    expect(d2.markdown.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(50);
  });
});

describe('purge', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  it('removes handoffs past delete_after, keeps fresh ones', async () => {
    await db.query(`insert into handoffs(tenant_id,email,question,delete_after) values ('loc','a@b.co','old',$1),('loc','a@b.co','fresh',$2)`, [
      new Date(+now - DAY).toISOString(), new Date(+now + DAY).toISOString(),
    ]);
    const r = await purgeExpired(db, now);
    expect(r.handoffs).toBe(1);
    expect((await db.query('select question from handoffs')).rows).toEqual([{ question: 'fresh' }]);
  });
  it('removes an expired tenant and its data, keeps a live tenant', async () => {
    await seedTenants(db, [{ ...base, id: 'dead', expiresAt: '2026-05-01T00:00:00Z' }, { ...base, id: 'live' }]);
    for (const t of ['dead', 'live']) {
      await db.query(`insert into chunks(tenant_id,url,content,content_hash) values ($1,'u','c',$1)`, [t]);
      await db.query(`insert into messages(tenant_id,question,answer) values ($1,'q','a')`, [t]);
      await db.query(`insert into usage(tenant_id,day) values ($1,'2026-05-01')`, [t]);
      await db.query(`insert into rate_limits(tenant_id,visitor_key,window_start,count) values ($1,'v',$2,1)`, [t, new Date(+now - 1000).toISOString()]);
      await db.query(`insert into handoffs(tenant_id,email,question,delete_after) values ($1,'a@b.co','q',$2)`, [t, new Date(+now + DAY).toISOString()]);
      await db.query(`insert into outbox(channel,tenant_id) values ('email',$1)`, [t]);
    }
    const r = await purgeExpired(db, now);
    expect(r.tenants).toBe(1);
    for (const tbl of ['chunks', 'messages', 'usage', 'rate_limits', 'handoffs', 'outbox']) {
      const { rows } = await db.query<{ tenant_id: string }>(`select tenant_id from ${tbl}`);
      expect(rows.map((x) => x.tenant_id), tbl).toEqual(['live']);
    }
    expect((await db.query<{ id: string }>('select id from tenants')).rows).toEqual([{ id: 'live' }]);
  });
  it('removes outbox rows older than 30 days for a non-expiring tenant, keeps fresh ones', async () => {
    await db.query(`insert into outbox(channel,tenant_id,payload,created_at) values ('email','loc','{"n":"old"}',$1),('email','loc','{"n":"new"}',$2)`, [
      new Date(+now - 31 * DAY).toISOString(), new Date(+now - DAY).toISOString(),
    ]);
    const r = await purgeExpired(db, now);
    expect(r.outbox).toBe(1);
    expect((await db.query('select payload from outbox')).rows).toEqual([{ payload: { n: 'new' } }]);
  });
  it('removes stale rate_limits rows and keeps current ones', async () => {
    await db.query(`insert into rate_limits(tenant_id,visitor_key,window_start,count) values ('loc','old',$1,1),('loc','new',$2,1)`, [
      new Date(+now - 2 * DAY).toISOString(), new Date(+now - 1000).toISOString(),
    ]);
    const r = await purgeExpired(db, now);
    expect(r.rateLimits).toBe(1);
    expect((await db.query('select visitor_key from rate_limits')).rows).toEqual([{ visitor_key: 'new' }]);
  });
});
