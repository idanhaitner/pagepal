import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder, type Embedder } from '../src/ai/embedder.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { ingestDocs } from '../src/ingest/ingest.js';
import { answerQuestion, NOT_SURE_TEXT, wrongScript } from '../src/rag/answer.js';
import type { Tenant } from '../src/tenants/types.js';

const base: Tenant = {
  id: 't1', name: 'Pagestack', tier: 'saas', allowedOrigins: ['https://a.test'], allowedLinkDomains: ['a.test'],
  sources: {}, rateLimit: { max: 10, windowSec: 60 }, dailySpendCapUsd: 1, handoff: {},
};
const multi: Tenant = { ...base, languages: true };
const CANARY = 'CANARY-7f3a9c';
const fake = createFakeEmbedder();
let embeds = 0;
const embedder: Embedder = { embed: async (t, k) => { embeds += t.length; return fake.embed(t, k); } };
const chunks = [
  { content: 'Pagestack Business plan supports SSO. Only the Owner can enable single sign-on in security settings.', title: 'SSO' },
];

let db: Db;
beforeEach(async () => {
  embeds = 0;
  db = await openDb();
  await ingestDocs(db, embedder, 't1', [
    { url: 'https://a.test/sso', title: 'SSO', text: 'Enable SSO single sign-on in security settings. Only the Owner role can enable SSO setup.' },
    { url: 'https://a.test/billing', title: 'Billing', text: 'Invoices are sent monthly. Billing payment cards can be changed by the Owner.' },
  ]);
  embeds = 0;
});
const usageRows = async () =>
  Number((await db.query<{ n: string }>('select count(*) as n from usage where tenant_id = $1 and input_tokens > 0', ['t1'])).rows[0]!.n);
const HE_Q = 'ואיך מגדירים את זה? מי יכול?';
const heHist = [{ role: 'user' as const, content: 'How do I enable SSO single sign-on?' }, { role: 'assistant' as const, content: 'In security settings. [1]' }];

describe('follow-up retrieval with context', () => {
  it('a follow-up whose bare text misses but whose combined text hits is answered with the right source', async () => {
    const llm = createFakeLlm(() => 'כן. [1]');
    const a = await answerQuestion({ db, embedder, llm, canary: CANARY }, base, HE_Q, heHist);
    expect(a.status).toBe('answered');
    expect(a.sources[0]!.url).toBe('https://a.test/sso');
  });
  it('the same follow-up without history is not_sure', async () => {
    const llm = createFakeLlm(() => 'x');
    expect((await answerQuestion({ db, embedder, llm, canary: CANARY }, base, HE_Q, [])).status).toBe('not_sure');
  });
  it('a topic switch still retrieves its own topic first', async () => {
    const llm = createFakeLlm(() => 'Monthly. [1]');
    const a = await answerQuestion({ db, embedder, llm, canary: CANARY }, base, 'When are invoices sent monthly?', heHist);
    expect(a.sources[0]!.url).toBe('https://a.test/billing');
  });
  it('no history makes exactly one embed call; history makes two', async () => {
    const llm = createFakeLlm(() => 'Monthly. [1]');
    await answerQuestion({ db, embedder, llm, canary: CANARY }, base, 'When are invoices sent monthly?', []);
    expect(embeds).toBe(1);
    embeds = 0;
    await answerQuestion({ db, embedder, llm, canary: CANARY }, base, 'When are invoices sent monthly?', heHist);
    expect(embeds).toBe(2);
  });
});

describe('wrongScript', () => {
  it('Hebrew reply with product and role names is ok', () => {
    expect(wrongScript('כן, Pagestack תומך ב-SSO בתוכנית Business, ורק Owner יכול להפעיל. [1]', chunks)).toBe(false);
  });
  it('Hebrew reply with English leakage is wrong', () => {
    expect(wrongScript('אפשר להפעיל after 1 hour. Wait, I must write in Hebrew', chunks)).toBe(true);
  });
  it('all-English reply is wrong', () => {
    expect(wrongScript('Only the owner can enable it in settings. [1]', chunks)).toBe(true);
  });
  it('urls, emails and digit words are allowed', () => {
    expect(wrongScript('פנו אל help@a.test או https://a.test/sso כדי לקבל v2 [1]', chunks)).toBe(false);
  });
});

describe('language guard', () => {
  const HEQ_HE = 'האם אפשר בבקשה להפעיל את זה אצלנו בחשבון SSO single sign-on security settings Owner';
  const HEQ = 'هل يمكن من فضلك تفعيل هذا عندنا في الحساب SSO single sign-on security settings Owner';
  const HE = 'نعم، فقط ال Owner يمكنه تفعيل SSO من إعدادات الأمان. [1]';
  const EN = 'Yes, only the owner can enable it in the security settings. [1]';
  const go = (t: Tenant, script: (n: number) => string, q = HEQ) => {
    let n = 0;
    const llm = createFakeLlm(() => script(n++));
    return { llm, p: answerQuestion({ db, embedder, llm, canary: CANARY }, t, q, []) };
  };
  it('English first then Arabic returns Arabic after one retry, 2 usage rows worth of calls', async () => {
    const { llm, p } = go(multi, (n) => (n === 0 ? EN : HE));
    const a = await p;
    expect(a.status).toBe('answered');
    expect(a.text).toContain('فقط');
    expect(llm.calls.length).toBe(2);
    const last = llm.calls[1]!.messages;
    expect(last.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(last[2]!.content).toBe('Your previous reply was not entirely in Arabic. Rewrite the whole reply in Arabic. Keep names from the documents as they are. Keep the [n] citations.');
    // usage is one row per tenant/day: it must hold both calls' tokens
    const { rows } = await db.query<{ input_tokens: string }>('select input_tokens from usage where tenant_id = $1', ['t1']);
    const len = (i: number) => llm.calls[i]!.system.length + llm.calls[i]!.messages.reduce((n, m) => n + m.content.length, 0);
    expect(Number(rows[0]!.input_tokens)).toBe(Math.ceil(len(0) / 4) + Math.ceil(len(1) / 4));
  });
  it('unsupported script (Hebrew) on an English site answered in English: no retry', async () => {
    const { llm, p } = go(multi, () => EN, HEQ_HE);
    const a = await p;
    expect(llm.calls.length).toBe(1);
    expect(a.status).toBe('answered');
    expect(a.text).toContain('Yes');
    expect(llm.calls[0]!.messages.at(-1)!.content).toContain('<reply_language>English</reply_language>');
  });
  it('good first reply: no retry', async () => {
    const { llm, p } = go(multi, () => HE);
    await p;
    expect(llm.calls.length).toBe(1);
  });
  it('languages=false and Latin questions never run the guard', async () => {
    const a = go(base, () => EN);
    await a.p;
    expect(a.llm.calls.length).toBe(1);
    const b = go(multi, () => EN, 'Can the Owner enable SSO single sign-on?');
    await b.p;
    expect(b.llm.calls.length).toBe(1);
  });
  it('spend cap exhausted: no retry, first reply kept', async () => {
    await db.query('insert into usage (tenant_id, day, input_tokens, output_tokens, cost_usd) values ($1, $2, 1, 1, 5)', ['t1', new Date().toISOString().slice(0, 10)]);
    const { llm, p } = go(multi, (n) => (n === 0 ? EN : HE));
    const a = await p;
    expect(llm.calls.length).toBe(1);
    expect(a.status).toBe('answered');
    expect(a.text).toContain('Yes');
  });
  it('retry NOT_SURE gives not_sure', async () => {
    const { llm, p } = go(multi, (n) => (n === 0 ? EN : 'NOT_SURE'));
    expect(await p).toEqual({ status: 'not_sure', text: NOT_SURE_TEXT, sources: [] });
    expect(llm.calls.length).toBe(2);
  });
});
