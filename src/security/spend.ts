import type { Db } from '../db/client.js';
import type { Tenant } from '../tenants/types.js';
import { recordProviderUsage } from './providerBudget.js';
import { EMBED_PRICES_PER_MTOK, PRICES_PER_MTOK } from '../config/models.js';

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES_PER_MTOK[model];
  if (!p) throw new Error(`costUsd: unknown model ${model}`);
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

export function embedCostUsd(model: string, tokens: number): number {
  const p = EMBED_PRICES_PER_MTOK[model];
  if (p === undefined) throw new Error(`embedCostUsd: unknown model ${model}`);
  return (tokens * p) / 1_000_000;
}

const utcDay = (now: Date) => now.toISOString().slice(0, 10);

export async function checkSpend(db: Db, tenant: Tenant, now = new Date()): Promise<{ allowed: boolean; spentUsd: number }> {
  const { rows } = await db.query<{ cost_usd: string | number }>(
    'select cost_usd from usage where tenant_id = $1 and day = $2',
    [tenant.id, utcDay(now)],
  );
  const spentUsd = rows[0] ? Number(rows[0].cost_usd) : 0;
  return { allowed: spentUsd < tenant.dailySpendCapUsd, spentUsd };
}

export async function recordUsage(db: Db, tenantId: string, model: string, inputTokens: number, outputTokens: number, now = new Date()): Promise<void> {
  const cost = costUsd(model, inputTokens, outputTokens);
  await db.query(
    `insert into usage (tenant_id, day, input_tokens, output_tokens, cost_usd) values ($1, $2, $3, $4, $5)
     on conflict (tenant_id, day) do update set
       input_tokens = usage.input_tokens + excluded.input_tokens,
       output_tokens = usage.output_tokens + excluded.output_tokens,
       cost_usd = usage.cost_usd + excluded.cost_usd`,
    [tenantId, utcDay(now), inputTokens, outputTokens, cost],
  );
  // Global monthly ledger across tenants (VS-03).
  await recordProviderUsage(db, 'anthropic', inputTokens + outputTokens, cost, now);
}
