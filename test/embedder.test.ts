import { expect, test } from 'vitest';
import { createFakeEmbedder, createVoyageEmbedder } from '../src/ai/embedder.js';
import { UpstreamError } from '../src/ai/errors.js';

const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);

test('fake embedder: related texts closer than unrelated', async () => {
  const e = createFakeEmbedder();
  const [q, rel, unrel] = await e.embed(['bike rental price', 'price of renting a bike', 'refund policy for damage'], 'query');
  expect(q).toHaveLength(1024);
  expect(cos(q!, rel!)).toBeGreaterThan(cos(q!, unrel!));
});

test('fake embedder: deterministic, normalised, empty gives zero vector', async () => {
  const e = createFakeEmbedder(64);
  const [a] = await e.embed(['hello world'], 'document');
  const [b] = await e.embed(['hello world'], 'query');
  expect(a).toEqual(b);
  expect(Math.hypot(...a!)).toBeCloseTo(1);
  const [z] = await e.embed(['  ...  '], 'document');
  expect(z!.every((x) => x === 0)).toBe(true);
});

const okFetch = (calls: { url: string; init: RequestInit }[]) =>
  (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init! });
    const body = JSON.parse(String(init!.body)) as { input: string[] };
    return new Response(
      JSON.stringify({ data: body.input.map((_, i) => ({ index: i, embedding: [i, 1] })) }),
      { status: 200 },
    );
  }) as typeof fetch;

test('voyage embedder sends input_type and parses data', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const e = createVoyageEmbedder({ apiKey: 'k', model: 'voyage-3.5-lite', dim: 2, fetchFn: okFetch(calls) });
  const out = await e.embed(['a', 'b'], 'query');
  expect(out).toEqual([[0, 1], [1, 1]]);
  expect(calls[0]!.url).toBe('https://api.voyageai.com/v1/embeddings');
  const body = JSON.parse(String(calls[0]!.init.body));
  expect(body).toEqual({ input: ['a', 'b'], model: 'voyage-3.5-lite', input_type: 'query', output_dimension: 2 });
  expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer k');
});

test('voyage embedder batches by 64', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const e = createVoyageEmbedder({ apiKey: 'k', model: 'm', dim: 2, fetchFn: okFetch(calls) });
  const out = await e.embed(Array.from({ length: 130 }, (_, i) => `t${i}`), 'document');
  expect(out).toHaveLength(130);
  expect(calls).toHaveLength(3);
});

test('429 and 5xx are retryable UpstreamError; 400 is not', async () => {
  const mk = (status: number) =>
    createVoyageEmbedder({ apiKey: 'k', model: 'm', dim: 2, fetchFn: (async () => new Response('x', { status })) as typeof fetch });
  const err429 = await mk(429).embed(['a'], 'query').catch((e) => e);
  expect(err429).toBeInstanceOf(UpstreamError);
  expect(err429.retryable).toBe(true);
  expect(err429.status).toBe(429);
  expect((await mk(529).embed(['a'], 'query').catch((e) => e)).retryable).toBe(true);
  expect((await mk(400).embed(['a'], 'query').catch((e) => e)).retryable).toBe(false);
});

test('network errors become retryable UpstreamError without leaking key', async () => {
  const e = createVoyageEmbedder({ apiKey: 'secret-key', model: 'm', dim: 2, fetchFn: (async () => { throw new TypeError('boom'); }) as typeof fetch });
  const err = await e.embed(['a'], 'query').catch((x) => x);
  expect(err).toBeInstanceOf(UpstreamError);
  expect(err.retryable).toBe(true);
  expect(err.message).not.toContain('secret-key');
});
