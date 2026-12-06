import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createVoyageEmbedder } from '../src/ai/embedder.js';
import { createBudgetedVoyageEmbedder } from '../src/ai/budgetedEmbedder.js';
import { UpstreamError } from '../src/ai/errors.js';
import { EMBED_PRICES_PER_MTOK } from '../src/config/models.js';
import { embedCostUsd } from '../src/security/spend.js';
import { voyageLedgerNote, checkProviderBudget, recordProviderUsage, voyageBudgetUsd } from '../src/security/providerBudget.js';
import { seedTenants } from '../src/tenants/store.js';
import { createApp } from '../src/server/app.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { purgeExpired } from '../src/notify/purge.js';
import { handleFatal } from '../src/evals/cli.js';
import type { Tenant } from '../src/tenants/types.js';

let db: Db;
beforeEach(async () => {
  db = await openDb();
});

const jan = new Date('2027-01-15T12:00:00Z');
const feb = new Date('2027-02-01T00:00:01Z');

describe('provider usage ledger', () => {
  it('accumulates within a month and starts a new UTC month at 0', async () => {
    await recordProviderUsage(db, 'voyage', 100, 0.5, jan);
    await recordProviderUsage(db, 'voyage', 50, 0.25, new Date('2027-01-31T23:59:59Z'));
    expect((await checkProviderBudget(db, 'voyage', 10, jan)).spentUsd).toBeCloseTo(0.75);
    expect((await checkProviderBudget(db, 'voyage', 10, feb)).spentUsd).toBe(0);
    const { rows } = await db.query<{ tokens: string }>(`select tokens from provider_usage where month = '2027-01'`);
    expect(Number(rows[0]!.tokens)).toBe(150);
  });

  it('allowed while spent < budget', async () => {
    await recordProviderUsage(db, 'voyage', 1, 1, jan);
    expect((await checkProviderBudget(db, 'voyage', 1.01, jan)).allowed).toBe(true);
    expect((await checkProviderBudget(db, 'voyage', 1, jan)).allowed).toBe(false);
  });

  it('purgeExpired keeps provider_usage', async () => {
    await recordProviderUsage(db, 'voyage', 1, 1, new Date('2020-01-01T00:00:00Z'));
    await purgeExpired(db);
    const { rows } = await db.query('select 1 from provider_usage');
    expect(rows).toHaveLength(1);
  });
});

describe('embed cost', () => {
  it('prices known models and throws on unknown', () => {
    expect(EMBED_PRICES_PER_MTOK['voyage-3.5-lite']).toBe(0.02);
    expect(embedCostUsd('voyage-3.5-lite', 1_000_000)).toBeCloseTo(0.02);
    expect(() => embedCostUsd('nope', 1)).toThrow(/unknown/);
  });
});

const fakeVoyage = (usage: unknown, calls: unknown[] = []) =>
  (async (_u: string | URL | Request, init?: RequestInit) => {
    calls.push(1);
    const body = JSON.parse(String(init!.body)) as { input: string[] };
    return new Response(
      JSON.stringify({ data: body.input.map((_, i) => ({ index: i, embedding: [i, 1] })), ...(usage ? { usage } : {}) }),
      { status: 200 },
    );
  }) as typeof fetch;

describe('onUsage', () => {
  it('receives usage.total_tokens', async () => {
    const seen: number[] = [];
    const e = createVoyageEmbedder({ apiKey: 'k', model: 'm', dim: 2, fetchFn: fakeVoyage({ total_tokens: 42 }), onUsage: (t) => void seen.push(t) });
    await e.embed(['a', 'b'], 'query');
    expect(seen).toEqual([42]);
  });
  it('estimates ceil(chars/4) when usage is absent', async () => {
    const seen: number[] = [];
    const e = createVoyageEmbedder({ apiKey: 'k', model: 'm', dim: 2, fetchFn: fakeVoyage(null), onUsage: (t) => void seen.push(t) });
    await e.embed(['abcde', 'fghij'], 'query');
    expect(seen).toEqual([3]);
  });
  it('is called once per batch', async () => {
    const seen: number[] = [];
    const e = createVoyageEmbedder({ apiKey: 'k', model: 'm', dim: 2, fetchFn: fakeVoyage({ total_tokens: 1 }), onUsage: (t) => void seen.push(t) });
    await e.embed(Array.from({ length: 130 }, () => 'x'), 'document');
    expect(seen).toHaveLength(3);
  });
});

describe('budgeted embedder', () => {
  it('first embed succeeds and records; next throws 402 without calling fetch', async () => {
    const calls: unknown[] = [];
    const e = createBudgetedVoyageEmbedder({
      db, apiKey: 'sk-secret-key', model: 'voyage-3.5-lite', dim: 2, budgetUsd: 0.0001,
      fetchFn: fakeVoyage({ total_tokens: 10_000 }, calls), // $0.0002
    });
    await e.embed(['hello'], 'query');
    expect(calls).toHaveLength(1);
    const { rows } = await db.query<{ tokens: string; cost_usd: string }>('select tokens, cost_usd from provider_usage');
    expect(Number(rows[0]!.tokens)).toBe(10_000);
    expect(Number(rows[0]!.cost_usd)).toBeCloseTo(0.0002);
    const err = await e.embed(['again'], 'query').catch((x: unknown) => x);
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as UpstreamError).status).toBe(402);
    expect((err as UpstreamError).retryable).toBe(false);
    expect((err as UpstreamError).message).toMatch(/budget/i);
    expect((err as UpstreamError).message).not.toContain('sk-secret-key');
    expect(calls).toHaveLength(1);
  });

  it('checks the budget before every batch within one embed() call', async () => {
    const calls: unknown[] = [];
    const e = createBudgetedVoyageEmbedder({
      db, apiKey: 'k', model: 'voyage-3.5-lite', dim: 2, budgetUsd: 0.0001,
      fetchFn: fakeVoyage({ total_tokens: 10_000 }, calls),
    });
    const err = await e.embed(Array.from({ length: 64 * 3 }, () => 'x'), 'document').catch((x: unknown) => x);
    expect((err as UpstreamError).status).toBe(402);
    expect(calls).toHaveLength(1);
  });

  it('turns a ledger failure into a retryable 503 UpstreamError and logs one line', async () => {
    const errLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { query: async () => { throw new TypeError('boom secret'); } } as unknown as Db;
    const e = createBudgetedVoyageEmbedder({ db: broken, apiKey: 'k', model: 'voyage-3.5-lite', dim: 2, budgetUsd: 1, fetchFn: fakeVoyage({ total_tokens: 1 }) });
    const err = await e.embed(['a'], 'query').catch((x: unknown) => x);
    expect(err).toBeInstanceOf(UpstreamError);
    expect((err as UpstreamError).status).toBe(503);
    expect((err as UpstreamError).retryable).toBe(true);
    expect(errLog).toHaveBeenCalledWith('could not record Voyage usage: TypeError');
    errLog.mockRestore();
  });

  it('rejects an unknown model at construction', () => {
    expect(() => createBudgetedVoyageEmbedder({ db, apiKey: 'k', model: 'nope', dim: 2, budgetUsd: 1 })).toThrow(/unknown/);
  });

  it('handleFatal names the budget on 402 and exits 2', () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exit');
    }) as never);
    const errLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => handleFatal(new UpstreamError('Embedding budget for this month reached', 402, false))).toThrow('exit');
    expect(exit).toHaveBeenCalledWith(2);
    expect(String(errLog.mock.calls[0]![0])).toContain('Embedding budget for this month reached');
    exit.mockRestore();
    errLog.mockRestore();
  });
});

describe('HTTP API with exhausted embedding budget', () => {
  it('POST /v1/chat returns the friendly 503', async () => {
    const ORIGIN = 'https://a.test';
    const tenant: Tenant = {
      id: 't1', name: 'Fictional Bikes', tier: 'local', allowedOrigins: [ORIGIN], allowedLinkDomains: ['a.test'],
      sources: {}, rateLimit: { max: 20, windowSec: 600 }, dailySpendCapUsd: 1, handoff: {},
    };
    await seedTenants(db, [tenant]);
    await recordProviderUsage(db, 'voyage', 1, 100);
    const calls: unknown[] = [];
    const embedder = createBudgetedVoyageEmbedder({
      db, apiKey: 'k', model: 'voyage-3.5-lite', dim: 2, budgetUsd: 1, fetchFn: fakeVoyage({ total_tokens: 1 }, calls),
    });
    const app = createApp({
      db, embedder, llm: createFakeLlm(() => 'x'), notifier: { send: async () => {} },
      canary: 'CANARY-x', visitorSecret: 's', clientIp: () => '203.0.113.7',
    });
    const res = await app.request('/v1/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ tenantId: 't1', message: 'how much is bike rental?' }),
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { status: string; text: string };
    expect(body.status).toBe('unavailable');
    expect(body.text).toMatch(/temporarily unavailable/);
    expect(calls).toHaveLength(0);
  });
});

describe('voyageLedgerNote', () => {
  it('is null for the default dir and unset', () => {
    expect(voyageLedgerNote(undefined)).toBeNull();
    expect(voyageLedgerNote('./data/pg')).toBeNull();
  });
  it('warns for a custom DATA_DIR', () => {
    expect(voyageLedgerNote('/tmp/x')).toBe('Note: Voyage budget ledger is per database (DATA_DIR=/tmp/x); spend in other databases is not counted.');
  });
});

describe('voyageBudgetUsd', () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.VOYAGE_MONTHLY_BUDGET_USD;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.VOYAGE_MONTHLY_BUDGET_USD;
    else process.env.VOYAGE_MONTHLY_BUDGET_USD = saved;
    vi.restoreAllMocks();
  });
  it('defaults to 4', () => {
    delete process.env.VOYAGE_MONTHLY_BUDGET_USD;
    expect(voyageBudgetUsd()).toBe(4);
  });
  it('reads a valid value', () => {
    process.env.VOYAGE_MONTHLY_BUDGET_USD = '2.5';
    expect(voyageBudgetUsd()).toBe(2.5);
  });
  it.each(['abc', '0', '-3', 'NaN', 'Infinity'])('falls back to 4 with a warning for %s', (v) => {
    process.env.VOYAGE_MONTHLY_BUDGET_USD = v;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(voyageBudgetUsd()).toBe(4);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('VS-03: global Anthropic ledger and all-visitor limit', () => {
  const ORIGIN = 'https://a.test';
  const tenant: Tenant = {
    id: 't1', name: 'Fictional Bikes', tier: 'local', allowedOrigins: [ORIGIN], allowedLinkDomains: ['a.test'],
    sources: {}, rateLimit: { max: 1000, windowSec: 600 }, dailySpendCapUsd: 1, handoff: {},
  };
  const mk = (ip: () => string) => {
    let llmCalls = 0;
    const app = createApp({
      db, embedder: { embed: async (t: string[]) => t.map(() => [1, 0]) } as never,
      llm: createFakeLlm(() => { llmCalls++; return 'x'; }), notifier: { send: async () => {} },
      canary: 'CANARY-x', visitorSecret: 's', clientIp: ip,
    });
    const chat = () =>
      app.request('/v1/chat', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ tenantId: 't1', message: 'how much is bike rental?' }) });
    return { chat, calls: () => llmCalls };
  };

  it('recordUsage adds to the global anthropic ledger', async () => {
    const { recordUsage } = await import('../src/security/spend.js');
    await recordUsage(db, 't1', 'claude-haiku-5-5', 1_000_000, 0);
    expect((await checkProviderBudget(db, 'anthropic', 100)).spentUsd).toBeCloseTo(0.1);
  });

  it('chat gives the friendly 503 once the global monthly Anthropic budget is spent, before any AI call', async () => {
    await seedTenants(db, [tenant]);
    await recordProviderUsage(db, 'anthropic', 1, 100);
    const { chat, calls } = mk(() => '203.0.113.7');
    const res = await chat();
    expect(res.status).toBe(503);
    expect((await res.json() as { status: string }).status).toBe('unavailable');
    expect(calls()).toBe(0);
  });

  it('many different visitors cannot exceed 60 chats a minute for one tenant', async () => {
    await seedTenants(db, [tenant]);
    let n = 0;
    const { chat } = mk(() => `203.0.113.${(n++ % 250) + 1}`);
    const statuses: number[] = [];
    for (let i = 0; i < 62; i++) statuses.push((await chat()).status);
    expect(statuses.slice(0, 60).every((s) => s !== 429)).toBe(true);
    expect(statuses.slice(60)).toEqual([429, 429]);
  });
});
