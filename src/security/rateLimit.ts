import type { Db } from '../db/client.js';

/** Fixed-window limiter. One atomic upsert per call; allowed iff the post-increment count is <= max. */
export async function checkRateLimit(
  db: Db,
  tenantId: string,
  visitorKey: string,
  limit: { max: number; windowSec: number },
  now: Date = new Date(),
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const nowSec = now.getTime() / 1000;
  const startSec = Math.floor(nowSec / limit.windowSec) * limit.windowSec;
  const { rows } = await db.query<{ count: number }>(
    `insert into rate_limits(tenant_id, visitor_key, window_start, count)
     values ($1, $2, to_timestamp($3), 1)
     on conflict (tenant_id, visitor_key, window_start) do update set count = rate_limits.count + 1
     returning count`,
    [tenantId, visitorKey, startSec],
  );
  const allowed = Number(rows[0]?.count) <= limit.max;
  if (allowed) return { allowed, retryAfterSec: 0 };
  return { allowed, retryAfterSec: Math.max(1, Math.ceil(startSec + limit.windowSec - nowSec)) };
}
