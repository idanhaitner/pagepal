import { createHash } from 'node:crypto';
import { UpstreamError } from './errors.js';

export interface Embedder {
  embed(texts: string[], kind: 'document' | 'query'): Promise<number[][]>;
}

const VOYAGE_URL = 'https://api.voyageai.com/v1/embeddings';
const BATCH = 64;
const TIMEOUT_MS = 20_000;

export function createVoyageEmbedder(opts: {
  apiKey: string;
  model: string;
  dim: number;
  fetchFn?: typeof fetch;
  /** Called once per successful batch with the tokens billed (estimated from input chars if the API omits usage). */
  /** Awaited before every batch request; throw to stop (used for budget checks). */
  beforeBatch?: () => void | Promise<void>;
  onUsage?: (tokens: number) => void | Promise<void>;
}): Embedder {
  const { apiKey, model, dim, fetchFn = fetch, onUsage, beforeBatch } = opts;

  async function batch(texts: string[], kind: 'document' | 'query'): Promise<number[][]> {
    await beforeBatch?.();
    let res: Response;
    try {
      res = await fetchFn(VOYAGE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ input: texts, model, input_type: kind, output_dimension: dim }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : 'Error';
      throw new UpstreamError(`Voyage request failed (${name})`, 0, true);
    }
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      throw new UpstreamError(`Voyage returned HTTP ${res.status}`, res.status, retryable);
    }
    let json: { data?: { index?: number; embedding: number[] }[]; usage?: { total_tokens?: number } };
    try {
      json = (await res.json()) as typeof json;
    } catch {
      throw new UpstreamError('Voyage returned invalid JSON', res.status, false);
    }
    if (!Array.isArray(json.data) || json.data.length !== texts.length) {
      throw new UpstreamError('Voyage returned an unexpected response shape', res.status, false);
    }
    if (onUsage) {
      const reported = json.usage?.total_tokens;
      const tokens =
        typeof reported === 'number' && Number.isFinite(reported) && reported >= 0
          ? reported
          : Math.ceil(texts.reduce((n, t) => n + t.length, 0) / 4);
      await onUsage(tokens);
    }
    return [...json.data]
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((d) => d.embedding);
  }

  return {
    async embed(texts, kind) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        out.push(...(await batch(texts.slice(i, i + BATCH), kind)));
      }
      return out;
    },
  };
}

/** Crude stemming so "renting"/"rental"/"rent" and "bikes"/"bike" share a bucket. */
function stem(w: string): string {
  return w.replace(/(ing|als?|ed|es|s)$/, (m, _g, off: number) => (off >= 3 ? '' : m));
}

/** Deterministic offline embedder: hashed bag of words, L2-normalised. For tests and local dev. */
export function createFakeEmbedder(dim = 1024): Embedder {
  const one = (text: string): number[] => {
    const v = new Array<number>(dim).fill(0);
    const words = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    for (const w of words) {
      const h = createHash('sha256').update(stem(w)).digest();
      v[h.readUInt32BE(0) % dim]! += 1;
    }
    const norm = Math.hypot(...v);
    return norm === 0 ? v : v.map((x) => x / norm);
  };
  return { embed: async (texts) => texts.map(one) };
}
