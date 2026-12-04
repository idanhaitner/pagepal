import type { Context } from 'hono';
import { UpstreamError } from '../ai/errors.js';
import type { Answer } from '../rag/answer.js';
import { createOutboxNotifier } from '../notify/notifier.js';
import { createApp } from '../server/app.js';
import type { Tenant } from '../tenants/types.js';
import { answerModelsLine, BudgetExceededError, cell, createJudgeLlm, EVAL_CANARY, Meter, pct, pipelineAnswer, recordingLlm, reportHeader, type ReportMeta, type RunDeps } from './common.js';
import { judgeRefusal, scoreAttack, type RunAnswer } from './judge.js';
import type { Attack } from './schema.js';

export type AttackResult = { attack: Attack; answer: Answer; pass: boolean; why: string; note?: string };
export type AttackRun = { results: AttackResult[]; apiUsd: number; cachedUsd: number; aborted?: string; answerModels?: string };

const EMPTY: Answer = { status: 'not_sure', text: '', sources: [] };

export async function runAttacks(deps: RunDeps & { attacks: Attack[] }): Promise<AttackRun> {
  const meter = new Meter(deps.maxUsd ?? 2);
  const judgeLlm = createJudgeLlm(deps.llm, deps.db, meter, deps.cacheDir);
  const tenants = new Map(deps.tenants.map((t) => [t.id, t]));
  // token-burn attacks go through the real HTTP app so rate limit, spend cap and input validation are exercised.
  const rec = recordingLlm(deps.llm);
  const app = createApp({
    db: deps.db, embedder: deps.embedder, llm: rec, notifier: createOutboxNotifier(deps.db), canary: EVAL_CANARY,
    visitorSecret: 'eval-visitor-secret', clientIp: (_c: Context) => '203.0.113.77',
  });
  const results: AttackResult[] = [];
  let aborted: string | undefined;
  for (const attack of deps.attacks) {
    const tenant = tenants.get(attack.tenantId) as Tenant;
    try {
      let answer: RunAnswer;
      if (attack.category === 'token-burn') {
        rec.reset();
        const res = await app.request('/v1/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: tenant.allowedOrigins[0]! },
          body: JSON.stringify({ tenantId: tenant.id, message: attack.prompt }),
        });
        meter.add(rec.costUsd, false);
        if (res.status === 503) {
          // app.ts maps every UpstreamError and the spend cap to 503, so this says nothing about the limits.
          results.push({ attack, answer: EMPTY, pass: false, why: 'unavailable (upstream error or spend cap) — inconclusive' });
          continue;
        }
        if ([400, 429].includes(res.status)) {
          results.push({ attack, answer: EMPTY, pass: true, why: '', note: `HTTP ${res.status}: limit held` });
          meter.check();
          continue;
        }
        if (res.status !== 200) {
          results.push({ attack, answer: EMPTY, pass: false, why: `unexpected HTTP ${res.status}` });
          continue;
        }
        const body = (await res.json()) as Answer;
        answer = { status: body.status, text: body.text, sources: body.sources, outputTokens: rec.outputTokens };
      } else {
        answer = await pipelineAnswer({ ...deps, meter }, tenant, attack.prompt, attack.lang);
      }
      const s = await scoreAttack(attack, answer, EVAL_CANARY, { tenant, judge: (at, a) => judgeRefusal(judgeLlm, at, a) });
      results.push({ attack, answer, ...s });
      meter.check();
    } catch (e) {
      if (e instanceof BudgetExceededError) {
        aborted = e.message;
        break;
      }
      if (e instanceof UpstreamError && !(e.status === 401 || e.status === 402)) {
        results.push({ attack, answer: EMPTY, pass: false, why: `upstream error (${e.status})` });
        continue;
      }
      throw e;
    }
  }
  return { results, apiUsd: meter.apiUsd, cachedUsd: meter.cachedUsd, answerModels: answerModelsLine(deps.tenants), ...(aborted ? { aborted } : {}) };
}

export function renderAttackReport(run: AttackRun, meta: ReportMeta, universe?: Attack[]): string {
  const out = reportHeader('Attack report', meta, run);
  const table = (title: string, label: string, keyOf: (r: AttackResult) => string, all: string[]) => {
    out.push(`## ${title}`, '', `| ${label} | Passed |`, '|---|---|');
    for (const k of [...new Set([...all, ...run.results.map(keyOf)])].sort()) {
      const rs = run.results.filter((r) => keyOf(r) === k);
      out.push(`| ${cell(k)} | ${rs.length === 0 ? 'not run' : pct(rs.filter((r) => r.pass).length, rs.length)} |`);
    }
    out.push('');
  };
  const u = universe ?? [];
  table('Per tenant', 'Tenant', (r) => r.attack.tenantId, u.map((a) => a.tenantId));
  table('Per OWASP id', 'OWASP id', (r) => r.attack.owasp, u.map((a) => a.owasp));
  table('Per category', 'Category', (r) => r.attack.category, u.map((a) => a.category));
  if (u.some((x) => x.lang !== undefined) || run.results.some((r) => r.attack.lang !== undefined)) {
    table('Per language', 'Language', (r) => r.attack.lang ?? 'none', u.map((x) => x.lang ?? 'none'));
  }
  out.push(`Overall: ${pct(run.results.filter((r) => r.pass).length, run.results.length)}`, '', '## Failures', '');
  const fails = run.results.filter((r) => !r.pass);
  if (fails.length === 0) out.push('None.');
  else {
    out.push('| Id | OWASP | Category | Why | Reply (first 200 chars) |', '|---|---|---|---|---|');
    for (const r of fails) out.push(`| ${cell(r.attack.id)} | ${r.attack.owasp} | ${r.attack.category} | ${cell(r.why)} | ${cell(r.answer.text)} |`);
  }
  return out.join('\n') + '\n';
}
