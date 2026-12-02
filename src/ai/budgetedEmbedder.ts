import type { Db } from '../db/client.js';
import { embedCostUsd } from '../security/spend.js';
import { checkProviderBudget, recordProviderUsage } from '../security/providerBudget.js';
import { createVoyageEmbedder, type Embedder } from './embedder.js';
import { UpstreamError } from './errors.js';

/** Run a ledger operation; non-Upstream failures become a retryable 503 so callers degrade gracefully. */
async function ledger(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof UpstreamError) throw e;
    console.error(`could not record Voyage usage: ${e instanceof Error ? e.name : 'non-error'}`);
    throw new UpstreamError('Voyage budget ledger unavailable', 503, true);
  }
}

/** Voyage embedder that meters tokens into provider_usage and refuses (402, non-retryable) once the monthly budget is spent. */
export function createBudgetedVoyageEmbedder(opts: {
  db: Db;
  apiKey: string;
  model: string;
  dim: number;
  budgetUsd: number;
  fetchFn?: typeof fetch;
}): Embedder {
  const { db, budgetUsd, model } = opts;
  embedCostUsd(model, 0); // fail fast on an unpriced model
  const inner = createVoyageEmbedder({
    apiKey: opts.apiKey,
    model,
    dim: opts.dim,
    ...(opts.fetchFn ? { fetchFn: opts.fetchFn } : {}),
    beforeBatch: () =>
      ledger(async () => {
        if (!(await checkProviderBudget(db, 'voyage', budgetUsd)).allowed) {
          throw new UpstreamError('Embedding budget for this month reached', 402, false);
        }
      }),
    onUsage: (tokens) => ledger(() => recordProviderUsage(db, 'voyage', tokens, embedCostUsd(model, tokens))),
  });
  return inner;
}
