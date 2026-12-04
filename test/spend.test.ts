import { expect, test } from 'vitest';
import { openDb } from '../src/db/client.js';
import { checkSpend, costUsd, recordUsage } from '../src/security/spend.js';
import { PRICES_PER_MTOK } from '../src/config/models.js';
import type { Tenant } from '../src/tenants/types.js';

const tenant: Tenant = {
  id: 't1', name: 'Test Co', tier: 'local', allowedOrigins: [], allowedLinkDomains: [],
  sources: {}, rateLimit: { max: 20, windowSec: 600 }, dailySpendCapUsd: 0.01, handoff: {},
};

test('costUsd matches price table; unknown model throws', () => {
  const p = PRICES_PER_MTOK['claude-sonnet-5-5']!;
  expect(costUsd('claude-sonnet-5-5', 1000, 500)).toBeCloseTo((1000 * p.input + 500 * p.output) / 1e6);
  expect(() => costUsd('nope', 1, 1)).toThrow();
});

test('two $0.006 records exceed a $0.01 cap; next UTC day is allowed', async () => {
  const db = await openDb();
  const now = new Date('2026-03-01T23:59:00Z');
  expect((await checkSpend(db, tenant, now)).allowed).toBe(true);
  // sonnet: 3000 output tokens = $0.03; haiku: 12000 output = $0.006
  await recordUsage(db, 't1', 'claude-haiku-5-5', 0, 12000, now);
  expect((await checkSpend(db, tenant, now)).allowed).toBe(true);
  await recordUsage(db, 't1', 'claude-haiku-5-5', 0, 12000, now);
  const r = await checkSpend(db, tenant, now);
  expect(r.allowed).toBe(false);
  expect(r.spentUsd).toBeCloseTo(0.012);
  expect((await checkSpend(db, tenant, new Date('2026-03-02T00:00:01Z'))).allowed).toBe(true);
  await db.close();
});
