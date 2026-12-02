export const MODELS = { answer: 'claude-haiku-5-5', judge: 'claude-sonnet-5-5' } as const;

/** USD per million tokens. */
export const PRICES_PER_MTOK: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2.0, output: 10.0 },
};
