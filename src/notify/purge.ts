import type { Db } from '../db/client.js';
import { DEFAULT_MESSAGE_RETENTION_DAYS } from '../tenants/types.js';

export type PurgeCounts = { messages: number; handoffs: number; rateLimits: number; outbox: number; tenants: number; ownerLinks: number; ownerSessions: number; gaps: number; ownerAnswers: number; pageSuggestions: number; topics: number };

async function del(db: Db, sql: string, params: unknown[]): Promise<number> {
  const { rows } = await db.query<{ n: number }>(`with d as (${sql} returning 1) select count(*)::int as n from d`, params);
  return rows[0]?.n ?? 0;
}

/** Delete chat messages past their tenant's retention, expired handoffs, stale rate-limit windows, and expired tenants with all their data. */
export async function purgeExpired(db: Db, now: Date = new Date()): Promise<PurgeCounts> {
  const ts = now.toISOString();
  let handoffs = await del(db, 'delete from handoffs where delete_after <= $1::timestamptz', [ts]);
  let rateLimits = await del(db, `delete from rate_limits where window_start < $1::timestamptz - interval '1 day'`, [ts]);
  let outbox = await del(db, `delete from outbox where created_at <= $1::timestamptz - interval '30 days'`, [ts]);
  let ownerLinks = await del(db, 'delete from owner_links where expires_at <= $1::timestamptz', [ts]);
  let ownerSessions = await del(db, 'delete from owner_sessions where expires_at <= $1::timestamptz', [ts]);
  // Messages only point at topics/gaps (topic_id, gap_id); nothing points at a message, so the delete is safe.
  // A tenant missing from `tenants` gets the default.
  let messages = await del(
    db,
    `delete from messages m where m.created_at < $1::timestamptz - make_interval(days => coalesce(
       (select (t.config->>'messageRetentionDays')::int from tenants t where t.id = m.tenant_id), $2::int))`,
    [ts, DEFAULT_MESSAGE_RETENTION_DAYS],
  );
  let gaps = await del(
    db,
    `delete from gaps where status in ('answered','dismissed') and closed_at is not null and closed_at < $1::timestamptz - interval '90 days'`,
    [ts],
  );
  // Topics with no question in 90 days: detach any old messages (retention unchanged) so topic_id never dangles, then delete.
  const stale = `select t.id from topics t where t.created_at < $1::timestamptz - interval '90 days'
      and not exists (select 1 from messages m where m.topic_id = t.id and m.created_at >= $1::timestamptz - interval '90 days')`;
  await db.query(`update messages set topic_id = null where topic_id in (${stale})`, [ts]);
  let topics = await del(db, `delete from topics where id in (${stale})`, [ts]);
  let ownerAnswers = 0;
  let pageSuggestions = 0;
  const { rows } = await db.query<{ id: string }>('select id from tenants where expires_at is not null and expires_at <= $1::timestamptz', [ts]);
  const ids = rows.map((r) => r.id);
  if (ids.length > 0) {
    await del(db, 'delete from chunks where tenant_id = any($1::text[])', [ids]);
    await del(db, 'delete from image_cache where tenant_id = any($1::text[])', [ids]);
    await del(db, 'delete from brand_logos where tenant_id = any($1::text[])', [ids]);
    messages += await del(db, 'delete from messages where tenant_id = any($1::text[])', [ids]);
    await del(db, 'delete from usage where tenant_id = any($1::text[])', [ids]);
    rateLimits += await del(db, 'delete from rate_limits where tenant_id = any($1::text[])', [ids]);
    handoffs += await del(db, 'delete from handoffs where tenant_id = any($1::text[])', [ids]);
    outbox += await del(db, 'delete from outbox where tenant_id = any($1::text[])', [ids]);
    ownerLinks += await del(db, 'delete from owner_links where tenant_id = any($1::text[])', [ids]);
    ownerSessions += await del(db, 'delete from owner_sessions where tenant_id = any($1::text[])', [ids]);
    ownerAnswers += await del(db, 'delete from owner_answers where tenant_id = any($1::text[])', [ids]);
    pageSuggestions += await del(db, 'delete from page_suggestions where tenant_id = any($1::text[])', [ids]);
    gaps += await del(db, 'delete from gaps where tenant_id = any($1::text[])', [ids]);
    topics += await del(db, 'delete from topics where tenant_id = any($1::text[])', [ids]);
    await del(db, 'delete from tenants where id = any($1::text[])', [ids]);
  }
  return { messages, handoffs, rateLimits, outbox, tenants: ids.length, ownerLinks, ownerSessions, gaps, ownerAnswers, pageSuggestions, topics };
}
