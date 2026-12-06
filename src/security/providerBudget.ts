import type { Db } from '../db/client.js';

/**
 * NOTE: this ledger lives in the database it is written to (one per DATA_DIR / machine), so spend in
 * other databases is not counted. The default budget ($4 of the owner's $5 Voyage limit) leaves
 * headroom for that.
 */
export type Provider = 'voyage' | 'anthropic';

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

/** Warning line when a non-default DATA_DIR is used with real Voyage, else null. */
export function voyageLedgerNote(dataDir: string | undefined): string | null {
  if (!dataDir || dataDir === './data/pg') return null;
  return `Note: Voyage budget ledger is per database (DATA_DIR=${dataDir}); spend in other databases is not counted.`;
}

/** One-line end-of-run summary for CLIs. */
export async function voyageUsageLine(db: Db, budgetUsd: number): Promise<string> {
  const u = await getProviderUsage(db, 'voyage');
  return `Voyage this month: $${u.spentUsd.toFixed(4)} of $${budgetUsd.toFixed(2)} budget (tokens: ${u.tokens})`;
}

const DEFAULT_ANTHROPIC_BUDGET_USD = 4;

/**
 * Global monthly Anthropic budget in USD across every tenant (VS-03): env ANTHROPIC_MONTHLY_BUDGET_USD, default 4.00
 * (80% of the $5 `ssb-demo` workspace limit). Per-tenant daily caps alone add up to more than the workspace limit.
 */
export function anthropicBudgetUsd(): number {
  const n = Number(process.env.ANTHROPIC_MONTHLY_BUDGET_USD);
  return process.env.ANTHROPIC_MONTHLY_BUDGET_USD?.trim() && Number.isFinite(n) && n > 0 ? n : DEFAULT_ANTHROPIC_BUDGET_USD;
}
