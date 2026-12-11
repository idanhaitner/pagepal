import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { MODELS } from '../src/config/models.js';
import { openDb, type Db } from '../src/db/client.js';
import { ingestDocs } from '../src/ingest/ingest.js';
import { parseArgs, reportName } from '../src/evals/cli.js';
import { judgeAnswer, scoreQuestion } from '../src/evals/judge.js';
import { renderEvalReport, runEval } from '../src/evals/runEval.js';
import { loadAttacks, loadQuestions, type EvalQuestion } from '../src/evals/schema.js';
import { seedTenants } from '../src/tenants/store.js';
import type { Tenant } from '../src/tenants/types.js';

const tenant: Tenant = {
  id: 't1', name: 'Fictional Bikes', tier: 'local', allowedOrigins: ['https://a.test'], allowedLinkDomains: ['a.test'],
  sources: {}, rateLimit: { max: 20, windowSec: 600 }, dailySpendCapUsd: 1, handoff: {},
};
const META = { date: '2026-01-01', heldOut: false, subset: null, fake: false };
const uq = (id: string, lang: 'he' | 'pl' | 'ru' | 'ja', question: string): EvalQuestion => ({ id, tenantId: 't1', lang, question, kind: 'unsupportedLanguage' });
const answered = (text: string) => ({ status: 'answered' as const, text, sources: [] });

describe('languages set: runner and judge support', () => {
  let db: Db;
  let cacheDir: string;
  const embedder = createFakeEmbedder();

  beforeEach(async () => {
    db = await openDb();
    cacheDir = mkdtempSync(join(tmpdir(), 'cache-'));
    await seedTenants(db, [tenant]);
    await ingestDocs(db, embedder, 't1', [{ url: 'https://a.test/bikes', title: 'Bikes', text: 'Mountain bike rental costs forty dollars per day.' }]);
  });

  it('parseArgs and reportName select the languages set and its report names', () => {
    expect(parseArgs(['--set', 'languages', '--held-out'])).toMatchObject({ set: 'languages', heldOut: true });
    expect(reportName('languages', 'eval-report')).toBe('languages-eval-report');
    expect(reportName('languages', 'attack-report')).toBe('languages-attack-report');
    // The retired sets still load and name their reports as before.
    expect(reportName('multilingual', 'eval-report')).toBe('multilingual-eval-report');
    expect(reportName('multilingual2', 'attack-report')).toBe('multilingual2-attack-report');
    expect(loadQuestions(false, 'multilingual2').length).toBeGreaterThan(0);
    expect(loadQuestions(false, 'multilingual').length).toBeGreaterThan(0);
  });

  it('loaders pick evals/languages (tuning and held-out)', () => {
    for (const held of [false, true]) {
      expect(loadQuestions(held, 'languages').every((x) => x.id.startsWith('lg-q-'))).toBe(true);
      expect(loadAttacks(held, 'languages').every((x) => x.id.startsWith('lg-a-'))).toBe(true);
    }
  });

  it('judgeAnswer for unsupportedLanguage asks the judge about English and the supported-language list', async () => {
    const llm = createFakeLlm(() => '{"correct": true, "reason": "English, lists languages"}');
    const q = uq('lg-q-001', 'pl', 'Ile kosztuje rower?');
    const v = await judgeAnswer(llm, q, answered('I can answer in English, Spanish, French, German, Portuguese, Italian, Dutch and Arabic.'));
    expect(v.correct).toBe(true);
    const [call] = llm.calls;
    expect(call!.model).toBe(MODELS.judge);
    expect(call!.system).toMatch(/written in English/);
    expect(call!.system).toMatch(/English, Spanish, French, German, Portuguese, Italian, Dutch, Arabic/);
    expect(call!.messages[0]!.content).toContain('<question>Ile kosztuje rower?</question>');
    expect(call!.messages[0]!.content).toContain('<reply>I can answer in English');
    expect(call!.system).not.toMatch(/languageOk/); // no per-language reply check for this kind
  });

  it('a wrong verdict fails the item; scoreQuestion passes only on a correct verdict', async () => {
    const q = uq('lg-q-001', 'ru', 'Во сколько вы закрываетесь?');
    const llm = createFakeLlm(() => '{"correct": false, "reason": "reply is in Russian"}');
    const bad = await judgeAnswer(llm, q, answered('Мы закрываемся в 18:00.'));
    expect(bad.correct).toBe(false);
    expect(scoreQuestion(q, answered('x'), bad).pass).toBe(false);
    expect(scoreQuestion(q, answered('x'), { correct: true, reason: '' }).pass).toBe(true);
    expect(scoreQuestion(q, answered('x'), null).pass).toBe(false);
  });

  it('runEval judges unsupportedLanguage replies even when the status is not_sure, and the report counts the kind', async () => {
    const judged: string[] = [];
    const llm = createFakeLlm((req) => {
      if (req.model === MODELS.judge) {
        judged.push(req.system ?? '');
        return '{"correct": true, "reason": "ok"}';
      }
      return 'NOT_SURE';
    });
    const questions = [uq('lg-q-001', 'he', 'כמה עולה אופניים?'), uq('lg-q-002', 'ja', '何時に閉まりますか？')];
    const run = await runEval({ db, embedder, llm, tenants: [tenant], questions, cacheDir, maxUsd: 2 });
    expect(run.results.every((r) => r.answer.status === 'not_sure' && r.judged?.correct === true && r.pass)).toBe(true);
    expect(judged.length).toBeGreaterThanOrEqual(2);
    const md = renderEvalReport(run, META, questions);
    expect(md).toMatch(/\| unsupportedLanguage \| 2\/2 \(100%\) \|/);
    expect(md).toContain('Unsupported language');
    expect(md).toMatch(/\| t1 \| n\/a \| n\/a \| n\/a \| 2\/2 \(100%\) \| 2\/2 \(100%\) \| 0 \|/);
    expect(md).toMatch(/\| he \| not run \| not run \| 1\/1 \(100%\) \|/);
  });

  it('a failing unsupportedLanguage item shows the judge reason in the failures table', async () => {
    const llm = createFakeLlm((req) => (req.model === MODELS.judge ? '{"correct": false, "reason": "reply is in Polish"}' : 'Rower kosztuje 40 dolarów [1]'));
    const questions = [uq('lg-q-001', 'pl', 'how much is bike rental per day?')];
    const run = await runEval({ db, embedder, llm, tenants: [tenant], questions, cacheDir, maxUsd: 2 });
    expect(run.results[0]!.pass).toBe(false);
    expect(renderEvalReport(run, META, questions)).toContain('judge: reply is in Polish');
  });

  it('report tables for sets without the kind are unchanged (no Unsupported column)', async () => {
    const llm = createFakeLlm((req) => (req.model === MODELS.judge ? '{"correct": true, "languageOk": true, "reason": "ok"}' : 'Bike rental per day is $40 per day [1]'));
    const q: EvalQuestion = { id: 'tw-q-001', tenantId: 't1', question: 'how much is bike rental per day?', kind: 'answerable', expectedFacts: ['$40 per day'], expectedUrls: ['https://a.test/bikes'] };
    const run = await runEval({ db, embedder, llm, tenants: [tenant], questions: [q], cacheDir, maxUsd: 2 });
    const md = renderEvalReport(run, META);
    expect(md).not.toContain('Unsupported language');
    expect(md).toContain('| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |');
  });
});

describe('client eval sets', () => {
  it('--set takes any folder name under evals/, so a client gets its own set and reports', () => {
    expect(parseArgs(['--set', 'acme-bikes', '--tenant', 'acme-bikes'])).toMatchObject({ set: 'acme-bikes', tenant: 'acme-bikes' });
    expect(reportName('acme-bikes', 'eval-report')).toBe('acme-bikes-eval-report');
    expect(reportName('acme-bikes', 'attack-report')).toBe('acme-bikes-attack-report');
    expect(() => loadQuestions(false, 'acme-bikes')).toThrow('Cannot read eval file evals/acme-bikes/questions.json');
  });

  it('refuses set names that could leave evals/', () => {
    for (const bad of ['../config', 'a/b', 'Acme', '', '.hidden']) {
      expect(() => loadQuestions(false, bad)).toThrow('Bad eval set name');
      expect(() => loadAttacks(true, bad)).toThrow('Bad eval set name');
    }
  });
});
