import type { Db } from '../db/client.js';

export type Provider = 'voyage';

const DEFAULT_VOYAGE_BUDGET_USD = 4;
const utcMonth = (now: Date) => now.toISOString().slice(0, 7);

/** Atomically add tokens and cost to this UTC month's row. */
export async function recordProviderUsage(db: Db, provider: Provider, tokens: number, costUsd: number, now = new Date()): Promise<void> {
  await db.query(
    `insert into provider_usage (provider, month, tokens, cost_usd) values ($1, $2, $3, $4)
     on conflict (provider, month) do update set
       tokens = provider_usage.tokens + excluded.tokens,
       cost_usd = provider_usage.cost_usd + excluded.cost_usd`,
    [provider, utcMonth(now), Math.round(tokens), costUsd],
  );
}

export async function getProviderUsage(db: Db, provider: Provider, now = new Date()): Promise<{ tokens: number; spentUsd: number }> {
  const { rows } = await db.query<{ tokens: string | number; cost_usd: string | number }>(
    'select tokens, cost_usd from provider_usage where provider = $1 and month = $2',
    [provider, utcMonth(now)],
  );
  return rows[0] ? { tokens: Number(rows[0].tokens), spentUsd: Number(rows[0].cost_usd) } : { tokens: 0, spentUsd: 0 };
}

export async function checkProviderBudget(db: Db, provider: Provider, budgetUsd: number, now = new Date()): Promise<{ allowed: boolean; spentUsd: number }> {
  const { spentUsd } = await getProviderUsage(db, provider, now);
  return { allowed: spentUsd < budgetUsd, spentUsd };
}

/** Monthly Voyage budget in USD: env VOYAGE_MONTHLY_BUDGET_USD, default 4.00 (80% of the $5 account limit). */
export function voyageBudgetUsd(): number {
  const raw = process.env.VOYAGE_MONTHLY_BUDGET_USD;
  if (raw === undefined || raw.trim() === '') return DEFAULT_VOYAGE_BUDGET_USD;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    console.warn(`VOYAGE_MONTHLY_BUDGET_USD is not a positive number; using default $${DEFAULT_VOYAGE_BUDGET_USD.toFixed(2)}`);
    return DEFAULT_VOYAGE_BUDGET_USD;
  }
  return n;
}

/** One-line end-of-run summary for CLIs. */
export async function voyageUsageLine(db: Db, budgetUsd: number): Promise<string> {
  const u = await getProviderUsage(db, 'voyage');
  return `Voyage this month: $${u.spentUsd.toFixed(4)} of $${budgetUsd.toFixed(2)} budget (tokens: ${u.tokens})`;
}
