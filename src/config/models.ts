export const MODELS = { answer: 'claude-haiku-5-5', answerSonnet: 'claude-sonnet-5-5', judge: 'claude-sonnet-5-5' } as const;

/** The answer model id for a tenant: haiku unless the tenant's `answerModel` is 'sonnet'. */
export function answerModelId(tenant: { answerModel?: 'haiku' | 'sonnet' }): string {
  return tenant.answerModel === 'sonnet' ? MODELS.answerSonnet : MODELS.answer;
}

/** USD per million tokens. */
export const PRICES_PER_MTOK: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2.0, output: 10.0 },
};

/**
 * Embedding price in USD per million tokens. NOTE: this price is from memory; check it against
 * Voyage's pricing page. It errs on the side of counting free-tier tokens as paid, which is the
 * safe direction for a spend cap.
 */
export const EMBED_PRICES_PER_MTOK: Record<string, number> = { 'voyage-3.5-lite': 0.02 };
