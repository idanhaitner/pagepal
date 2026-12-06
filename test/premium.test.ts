import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { ingestDocs } from '../src/ingest/ingest.js';
import { answerModelId, MODELS } from '../src/config/models.js';
import { createProspectDemo } from '../src/server/prospect.js';
import { answerQuestion } from '../src/rag/answer.js';
import { costUsd } from '../src/security/spend.js';
import { buildSystemPrompt, buildUserTurn, languageName } from '../src/rag/prompt.js';
import { getTenant, parseTenant } from '../src/tenants/store.js';
import type { Tenant } from '../src/tenants/types.js';

const raw = {
  id: 't1', name: 'Fictional Bikes', tier: 'local', allowedOrigins: ['https://a.test'], allowedLinkDomains: ['a.test'],
  sources: {}, rateLimit: { max: 10, windowSec: 60 }, dailySpendCapUsd: 1, handoff: {},
};
const base = (x: Partial<Tenant> = {}): Tenant => ({ ...parseTenant(raw), ...x });

describe('parseTenant premium fields', () => {
  it('defaults languages false and answerModel haiku', () => {
    const t = parseTenant(raw);
    expect(t.languages).toBe(false);
    expect(t.answerModel).toBe('haiku');
  });
  it('accepts valid values and rejects bad ones', () => {
    const prem = { ...raw, premium: true };
    expect(parseTenant({ ...prem, languages: true, answerModel: 'sonnet' })).toMatchObject({ languages: true, answerModel: 'sonnet' });
    for (const bad of ['yes', 1]) expect(() => parseTenant({ ...prem, languages: bad })).toThrow(/languages/);
    for (const bad of ['opus', 1, true]) expect(() => parseTenant({ ...prem, answerModel: bad })).toThrow(/answerModel/);
    for (const bad of ['yes', 1, null]) expect(() => parseTenant({ ...raw, premium: bad })).toThrow(/premium/);
  });
  it('premium defaults false', () => expect(parseTenant(raw).premium).toBe(false));
  it('languages and sonnet require premium', () => {
    expect(() => parseTenant({ ...raw, languages: true })).toThrow(/languages.*premium/);
    expect(() => parseTenant({ ...raw, premium: false, languages: true })).toThrow(/premium/);
    expect(() => parseTenant({ ...raw, answerModel: 'sonnet' })).toThrow(/sonnet.*premium/);
    expect(parseTenant({ ...raw, languages: false, answerModel: 'haiku' }).premium).toBe(false);
    expect(parseTenant({ ...raw, premium: true, languages: true }).languages).toBe(true);
  });
  it('demo tenants in config/tenants.json are premium', () => {
    const list = JSON.parse(readFileSync('config/tenants.json', 'utf8')) as unknown[];
    for (const t of list) expect(parseTenant(t).premium).toBe(true);
  });
});

describe('parseTenant imageIngest', () => {
  it('defaults false', () => expect(parseTenant(raw).imageIngest).toBe(false));
  it('accepts true with premium', () => expect(parseTenant({ ...raw, premium: true, imageIngest: true }).imageIngest).toBe(true));
  it('requires premium', () => expect(() => parseTenant({ ...raw, imageIngest: true })).toThrow(/imageIngest.*premium/));
  it('rejects non-boolean', () => expect(() => parseTenant({ ...raw, premium: true, imageIngest: 'yes' })).toThrow(/imageIngest/));
});

describe('prompt language rule', () => {
  it('off: always reply in the tenant language', () => {
    const p = buildSystemPrompt(base({ language: 'es' }), 'C');
    expect(p).toContain('Always reply in Spanish, whatever language the question is in');
    expect(p).not.toContain('reply_language');
    expect(p).not.toContain("Reply in the visitor's language");
  });
  it('on: unchanged rule', () => {
    const p = buildSystemPrompt(base({ languages: true }), 'C');
    expect(p).toContain("Reply in the visitor's language if it is one of: English, Spanish, French, German, Portuguese, Italian, Dutch, Arabic.");
    expect(p).toContain('If the question is in any other language, reply in English and say briefly that you can answer in those languages.');
    expect(p).toContain('<reply_language>');
    expect(p).toContain('names (product, plan or role names)');
    expect(p).not.toContain('Always reply in');
    expect(buildSystemPrompt(base({ languages: true, language: 'de' }), 'C')).toContain('reply in German and say briefly');
  });
  it('non-premium prompt has no language list', () => {
    expect(buildSystemPrompt(base(), 'C')).not.toContain('Dutch, Arabic');
  });
  it('names languages, unknown code falls back to the code', () => {
    for (const [c, n] of [['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['he', 'Hebrew'], ['xx', 'xx']]) expect(languageName(c!)).toBe(n);
  });
  it('hint absent when off, present when on', () => {
    expect(buildUserTurn('שלום, מה השעות?', [], false)).not.toContain('<reply_language>');
    expect(buildUserTurn('مرحبا، ما هي ساعات العمل؟', [], true)).toContain('<reply_language>Arabic</reply_language>');
  });
  it('unsupported scripts hint the site language, not the question language', () => {
    for (const q of ['שלום, מה השעות?', 'Привет, какие часы?', '你好吗', 'こんにちは', '안녕하세요', 'Γεια σου'])
      expect(buildUserTurn(q, [], true)).toContain('<reply_language>English</reply_language>');
    expect(buildUserTurn('שלום, מה השעות?', [], true, 'es')).toContain('<reply_language>Spanish</reply_language>');
    expect(buildUserTurn('שלום', [], false)).not.toContain('reply_language');
  });
});

describe('answer model', () => {
  const embedder = createFakeEmbedder();
  let db: Db;
  beforeEach(async () => {
    db = await openDb();
    await ingestDocs(db, embedder, 't1', [{ url: 'https://a.test/bikes', title: 'Bikes', text: 'Mountain bike rental costs forty dollars per day.' }]);
  });
  it('maps through MODELS', () => {
    expect(answerModelId({})).toBe(MODELS.answer);
    expect(answerModelId({ answerModel: 'haiku' })).toBe(MODELS.answer);
    expect(answerModelId({ answerModel: 'sonnet' })).toBe(MODELS.answerSonnet);
  });
  const costFor = async (m: 'haiku' | 'sonnet') => {
    const tid = `t-${m}`;
    await ingestDocs(db, embedder, tid, [{ url: 'https://a.test/bikes', title: 'Bikes', text: 'Mountain bike rental costs forty dollars per day.' }]);
    const tenant = base({ id: tid, answerModel: m });
    const llm = createFakeLlm(() => 'Forty dollars per day [1].');
    await answerQuestion({ db, embedder, llm, canary: 'C' }, tenant, 'how much is bike rental per day?', []);
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]!.model).toBe(answerModelId(tenant));
    const text = 'Forty dollars per day [1].';
    const inTok = Math.ceil((llm.calls[0]!.system.length + llm.calls[0]!.messages.reduce((n, x) => n + x.content.length, 0)) / 4);
    const r = await db.query<{ cost_usd: number }>('select cost_usd from usage where tenant_id = $1', [tid]);
    return { recorded: Number(r.rows[0]!.cost_usd), expected: costUsd(answerModelId(tenant), inTok, Math.ceil(text.length / 4)) };
  };
  it('recorded cost equals the price of the tenant model, sonnet is 20x haiku', async () => {
    const h = await costFor('haiku');
    const so = await costFor('sonnet');
    expect(h.recorded).toBeCloseTo(h.expected, 12);
    expect(so.recorded).toBeCloseTo(so.expected, 12);
    expect(so.recorded / h.recorded).toBeCloseTo(20, 3);
  });
});

describe('premium defaults for demos', () => {
  it('config demo tenants have languages on', () => {
    const j = JSON.parse(readFileSync(new URL('../config/tenants.json', import.meta.url), 'utf8')) as unknown;
    const list = (Array.isArray(j) ? j : (j as { tenants: unknown[] }).tenants).map(parseTenant);
    expect(list.length).toBeGreaterThan(0);
    for (const t of list) expect(t.languages).toBe(true);
  });
  it('createProspectDemo seeds languages true', async () => {
    const db = await openDb();
    const fetchFn = (async (input: string | URL | Request) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (u.pathname === '/robots.txt') return new Response('', { status: 404 });
      return new Response('<html><head><title>Home</title></head><body><main><p>We sell fictional bikes and offer rentals every day of the week.</p></main></body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    }) as typeof fetch;
    const out = await createProspectDemo('https://example.test/', { db, embedder: createFakeEmbedder(), fetchFn, resolver: async () => ['93.184.216.34'], publicBaseUrl: 'http://localhost:8787' });
    expect((await getTenant(db, out.tenantId))?.languages).toBe(true);
  });
});
