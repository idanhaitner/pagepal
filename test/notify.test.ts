import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { seedTenants } from '../src/tenants/store.js';
import type { Tenant } from '../src/tenants/types.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { handleHandoff } from '../src/notify/handoff.js';
import { purgeExpired } from '../src/notify/purge.js';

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
      await db.query(`insert into image_cache(tenant_id,sha256,text) values ($1,'s','menu')`, [t]);
    }
    const r = await purgeExpired(db, now);
    expect(r.tenants).toBe(1);
    for (const tbl of ['chunks', 'image_cache', 'messages', 'usage', 'rate_limits', 'handoffs', 'outbox']) {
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
  it('purges expired owner links, old closed gaps, and an expired tenant gap data', async () => {
    await seedTenants(db, [{ ...base, id: 'dead', expiresAt: '2026-05-01T00:00:00Z' }, { ...base, id: 'live' }]);
    const iso = (d: number) => new Date(+now + d * DAY).toISOString();
    await db.query(`insert into owner_links(token_hash,tenant_id,expires_at) values ('h1','live',$1),('h2','live',$2),('h3','dead',$2)`, [iso(-1), iso(5)]);
    const g = (t: string, label: string, status: string, closed: string | null) =>
      db.query(`insert into gaps(tenant_id,label,status,closed_at) values ($1,$2,$3,$4)`, [t, label, status, closed]);
    await g('live', 'old answered', 'answered', iso(-91));
    await g('live', 'old dismissed', 'dismissed', iso(-100));
    await g('live', 'recent answered', 'answered', iso(-10));
    await g('live', 'open', 'open', null);
    await g('dead', 'dead gap', 'open', null);
    await db.query(`insert into owner_answers(tenant_id,question,answer) values ('dead','q','a'),('live','q','a')`);
    await db.query(`insert into page_suggestions(tenant_id,url,content_hash) values ('dead','u','h'),('live','u','h')`);
    const r = await purgeExpired(db, now);
    expect(r.ownerLinks).toBe(2); // h1 expired + h3 of the dead tenant
    expect(r.gaps).toBe(3); // two old closed + dead tenant's
    expect(r.ownerAnswers).toBe(1);
    expect(r.pageSuggestions).toBe(1);
    expect((await db.query('select token_hash from owner_links')).rows).toEqual([{ token_hash: 'h2' }]);
    expect((await db.query('select label from gaps order by label')).rows).toEqual([{ label: 'open' }, { label: 'recent answered' }]);
    expect((await db.query('select tenant_id from owner_answers')).rows).toEqual([{ tenant_id: 'live' }]);
    expect((await db.query('select tenant_id from page_suggestions')).rows).toEqual([{ tenant_id: 'live' }]);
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
