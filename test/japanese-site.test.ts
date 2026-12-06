// A site whose documents are only in Japanese (Kirihama-tei demo): English visitors must get English replies.
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { ingestDocs } from '../src/ingest/ingest.js';
import { answerQuestion, nonLatinRatio, withLanguagesNote } from '../src/rag/answer.js';
import { buildUserTurn, englishLike, scriptLanguage, visitorLang } from '../src/rag/prompt.js';
import type { Tenant } from '../src/tenants/types.js';

const ja: Tenant = {
  id: 't1', name: '霧浜亭', tier: 'local', allowedOrigins: ['https://a.test'], allowedLinkDomains: ['a.test'],
  sources: {}, rateLimit: { max: 10, windowSec: 60 }, dailySpendCapUsd: 1, handoff: {}, language: 'ja', languages: true, premium: true,
};
const en: Tenant = { ...ja, language: 'en' };
const hint = (q: string, t: Tenant) => buildUserTurn(q, [], t.languages === true, t.language).match(/<reply_language>(.*)<\/reply_language>/)?.[1] ?? null;

describe('Japanese script detection', () => {
  it('kanji-heavy Japanese is Japanese, not Chinese; Chinese stays Chinese', () => {
    expect(scriptLanguage('営業時間は？')).toBe('Japanese');
    expect(scriptLanguage('何時に閉まりますか？')).toBe('Japanese');
    expect(scriptLanguage('定休日はいつですか')).toBe('Japanese');
    expect(scriptLanguage('你好吗')).toBe('Chinese');
  });
});

describe('englishLike', () => {
  it('short English questions count', () => {
    for (const q of ['Do you have any vegan dishes?', 'any vegan dishes?', 'Is the miso soup vegetarian?', 'What time do you close on Sunday?']) expect(englishLike(q), q).toBe(true);
  });
  it('other languages, unclear text and non-Latin scripts do not', () => {
    for (const q of ['¿Tienen platos veganos?', 'Avez-vous des plats végétariens ?', 'Gibt es vegane Gerichte?', 'vegan?', 'ヴィーガン料理はありますか', 'هل لديكم أطباق نباتية؟']) {
      expect(englishLike(q), q).toBe(false);
    }
  });
});

describe('reply-language hint on a Japanese site', () => {
  it('an English question is hinted English on a ja site, not on an English site, not when languages is off', () => {
    expect(hint('Do you have any vegan dishes?', ja)).toBe('English');
    expect(hint('Do you have any vegan dishes?', en)).toBeNull();
    expect(hint('Do you have any vegan dishes?', { ...ja, languages: false })).toBeNull();
  });
  it('other premium languages keep their own hint; a Japanese question is answered in Japanese', () => {
    expect(hint('¿Cuánto cuesta el menú del día y a qué hora abren?', ja)).toBe('Spanish');
    expect(hint('هل لديكم أطباق نباتية؟', ja)).toBe('Arabic');
    expect(hint('営業時間は？', ja)).toBe('Japanese');
  });
  it('visitorLang labels English on a ja site as en and Japanese as ja', () => {
    expect(visitorLang('Do you have any vegan dishes?', ja)).toBe('en');
    expect(visitorLang('営業時間は？', ja)).toBe('ja');
  });
  it('a Japanese visitor on the Japanese site gets no "I can answer in ..." note', () => {
    expect(withLanguagesNote('11:30からです。', ja, '営業時間は？')).toBe('11:30からです。');
  });
});

describe('English-reply guard on a Japanese site', () => {
  const JA_REPLY = '精進定食と野菜うどんはヴィーガンです。[1]';
  const EN_REPLY = 'Yes: the Shojin set meal (精進定食) and vegetable udon are marked vegan. [1]';
  let db: Db;
  beforeEach(async () => {
    db = await openDb();
    // The fake embedder is lexical, so the doc carries the English words the questions use.
    await ingestDocs(db, createFakeEmbedder(), 't1', [
      { url: 'https://a.test/menu', title: 'お品書き', text: '【ヴィーガン】精進定食 1,300円、野菜うどん 1,000円。Do you have any vegan dishes? vegan dishes' },
    ]);
  });
  const run = (t: Tenant, replies: string[], q = 'Do you have any vegan dishes?') => {
    let n = 0;
    const llm = createFakeLlm(() => replies[Math.min(n++, replies.length - 1)]!);
    return { llm, p: answerQuestion({ db, embedder: createFakeEmbedder(), llm, canary: 'CANARY-x1' }, t, q, []) };
  };

  it('nonLatinRatio: Japanese reply high, English reply quoting a dish name low', () => {
    expect(nonLatinRatio(JA_REPLY)).toBeGreaterThan(0.9);
    expect(nonLatinRatio(EN_REPLY)).toBeLessThan(0.2);
  });
  it('a Japanese reply to an English question is retried once in English; both calls are billed', async () => {
    const { llm, p } = run(ja, [JA_REPLY, EN_REPLY]);
    const a = await p;
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[0]!.messages.at(-1)!.content).toContain('<reply_language>English</reply_language>');
    expect(llm.calls[1]!.messages.at(-1)!.content).toContain('Rewrite the whole reply in English');
    expect(a.status).toBe('answered');
    expect(a.text).toContain('marked vegan');
    expect(a.sources[0]!.url).toBe('https://a.test/menu');
    const { rows } = await db.query<{ input_tokens: string }>('select input_tokens from usage where tenant_id = $1', ['t1']);
    expect(Number(rows[0]!.input_tokens)).toBeGreaterThan(0);
  });
  it('an English reply with a Japanese dish name is not retried', async () => {
    const { llm, p } = run(ja, [EN_REPLY]);
    await p;
    expect(llm.calls).toHaveLength(1);
  });
  it('no retry on an English site, or when the spend cap is used up', async () => {
    const a = run(en, [JA_REPLY]);
    await a.p;
    expect(a.llm.calls).toHaveLength(1);
    await db.query('insert into usage (tenant_id, day, input_tokens, output_tokens, cost_usd) values ($1, $2, 1, 1, 5) on conflict (tenant_id, day) do update set cost_usd = 5', ['t1', new Date().toISOString().slice(0, 10)]);
    const b = run(ja, [JA_REPLY, EN_REPLY]);
    expect((await b.p).text).toContain('精進定食');
    expect(b.llm.calls).toHaveLength(1);
  });
});

describe('dietary guardrails', () => {
  it('the system prompt limits dietary labels to what the documents state and sends allergies to staff', async () => {
    const { buildSystemPrompt } = await import('../src/rag/prompt.js');
    const p = buildSystemPrompt(ja, 'CANARY-x1');
    expect(p).toContain('call an item by such a label only when the documents state that label for that item');
    expect(p).toContain('the documents do not confirm it');
    expect(p).toContain('never say that something is safe for an allergy');
  });

  it('isAllergyQuestion: allergy words in the premium languages and Japanese, not plain dietary questions', async () => {
    const { isAllergyQuestion } = await import('../src/rag/dietary.js');
    for (const q of ['I have a peanut allergy', 'Is it ok for someone who is allergic to shrimp?', 'Coeliac friendly?', '¿Tienen opciones para alérgicos al huevo?', 'Ich habe eine Erdnussallergie', 'Je suis allergique aux crevettes', 'Sono allergico alle uova', 'Ik ben allergisch voor ei', 'Tenho alergia a camarão', 'لدي حساسية من الفول السوداني', 'えびアレルギーです', 'lactose intolerant']) {
      expect(isAllergyQuestion(q), q).toBe(true);
    }
    for (const q of ['Do you have any vegan dishes?', 'Is the food halal?', 'What time do you open?']) expect(isAllergyQuestion(q), q).toBe(false);
  });

  describe('through answerQuestion', () => {
    let db: Db;
    beforeEach(async () => {
      db = await openDb();
      await ingestDocs(db, createFakeEmbedder(), 't1', [
        { url: 'https://a.test/menu', title: 'お品書き', text: '天ぷらうどん 小麦、卵、えび。I have a shrimp allergy, is the tempura udon ok? shrimp allergy tempura udon' },
      ]);
    });
    const ask = (q: string, reply: string) =>
      answerQuestion({ db, embedder: createFakeEmbedder(), llm: createFakeLlm(() => reply), canary: 'CANARY-x1' }, ja, q, []);

    it('an answered allergy question gets the fixed staff note in the visitor language and the handoff', async () => {
      const { allergyNote } = await import('../src/rag/dietary.js');
      const a = await ask('I have a shrimp allergy, is the tempura udon ok?', 'The tempura udon contains shrimp (えび). [1]');
      expect(a.status).toBe('answered');
      expect(a.handoff).toBe(true);
      expect(a.text.endsWith(allergyNote('en'))).toBe(true);
      expect(a.text).toContain('confirm with our staff');
    });
    it('even if the model claims it is safe, the note and handoff are still added', async () => {
      const a = await ask('I have a shrimp allergy, is the tempura udon ok?', 'Yes, it is fine. [1]');
      expect(a.handoff).toBe(true);
      expect(a.text).toContain('confirm with our staff');
    });
    it('a non-allergy answer gets neither', async () => {
      const a = await ask('is the tempura udon ok? tempura udon', 'It has shrimp and egg. [1]');
      expect(a.status).toBe('answered');
      expect(a.handoff).toBeUndefined();
      expect(a.text).not.toContain('staff');
    });
    it('a Japanese allergy question gets the Japanese note', async () => {
      const { allergyNote } = await import('../src/rag/dietary.js');
      expect(allergyNote('ja')).toContain('スタッフ');
      expect(allergyNote('xx')).toBe(allergyNote('en'));
    });
  });
});
