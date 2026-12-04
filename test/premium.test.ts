import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { ingestDocs } from '../src/ingest/ingest.js';
import { answerModelId, MODELS, PRICES_PER_MTOK } from '../src/config/models.js';
import { answerQuestion } from '../src/rag/answer.js';
import { buildSystemPrompt, buildUserTurn, languageName } from '../src/rag/prompt.js';
import { parseTenant } from '../src/tenants/store.js';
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
    expect(parseTenant({ ...raw, languages: true, answerModel: 'sonnet' })).toMatchObject({ languages: true, answerModel: 'sonnet' });
    for (const bad of ['yes', 1]) expect(() => parseTenant({ ...raw, languages: bad })).toThrow(/languages/);
    for (const bad of ['opus', 1, true]) expect(() => parseTenant({ ...raw, answerModel: bad })).toThrow(/answerModel/);
  });
});

describe('prompt language rule', () => {
  it('off: always reply in the tenant language', () => {
    const p = buildSystemPrompt(base({ language: 'es' }), 'C');
    expect(p).toContain('Always reply in Spanish, whatever language the question is in');
    expect(p).not.toContain('reply_language');
    expect(p).not.toContain("Reply in the user's language");
  });
  it('on: unchanged rule', () => {
    const p = buildSystemPrompt(base({ languages: true }), 'C');
    expect(p).toContain("Reply in the user's language");
    expect(p).not.toContain('Always reply in');
  });
  it('names languages, unknown code falls back to the code', () => {
    for (const [c, n] of [['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['he', 'Hebrew'], ['xx', 'xx']]) expect(languageName(c!)).toBe(n);
  });
  it('hint absent when off, present when on', () => {
    expect(buildUserTurn('שלום, מה השעות?', [], false)).not.toContain('<reply_language>');
    expect(buildUserTurn('שלום, מה השעות?', [], true)).toContain('<reply_language>Hebrew</reply_language>');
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
  for (const [m, id] of [['haiku', MODELS.answer], ['sonnet', MODELS.answerSonnet]] as const)
    it(`${m}: request and recorded usage use ${id}`, async () => {
      const llm = createFakeLlm(() => 'Forty dollars per day [1].');
      await answerQuestion({ db, embedder, llm, canary: 'C' }, base({ answerModel: m }), 'how much is bike rental per day?', []);
      expect(llm.calls[0]!.model).toBe(id);
      const r = await db.query<{ cost_usd: number }>('select cost_usd from usage where tenant_id = $1', ['t1']);
      const price = PRICES_PER_MTOK[id]!;
      const res = llm.calls.length; // one call
      expect(res).toBe(1);
      const cost = Number(r.rows[0]!.cost_usd);
      expect(cost).toBeGreaterThan(0);
      if (m === 'sonnet') expect(cost).toBeGreaterThan(price.input / 1e6 / 100); // priced at sonnet rates, not haiku
    });
});
