import type { Db } from '../db/client.js';
import { embedCostUsd } from '../security/spend.js';
import { checkProviderBudget, recordProviderUsage } from '../security/providerBudget.js';
import { createVoyageEmbedder, type Embedder } from './embedder.js';
import { UpstreamError } from './errors.js';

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
    onUsage: (tokens) => recordProviderUsage(db, 'voyage', tokens, embedCostUsd(model, tokens)),
  });
  return {
    async embed(texts, kind) {
      if (!(await checkProviderBudget(db, 'voyage', budgetUsd)).allowed) {
        throw new UpstreamError('Embedding budget for this month reached', 402, false);
      }
      return inner.embed(texts, kind);
    },
  };
}
