import { UpstreamError } from '../ai/errors.js';
import type { Answer } from '../rag/answer.js';
import type { Tenant } from '../tenants/types.js';
import { answerModelsLine, BudgetExceededError, cell, createJudgeLlm, Meter, pct, pipelineAnswer, reportHeader, type ReportMeta, type RunDeps } from './common.js';
import { judgeAnswer, scoreQuestion, type Verdict } from './judge.js';
import { LANGS, type EvalQuestion } from './schema.js';

export type EvalResult = {
  q: EvalQuestion;
  answer: Answer;
  judged: Verdict | null;
  pass: boolean;
  sourceOk: boolean;
  error?: string;
};
export type EvalRun = { results: EvalResult[]; apiUsd: number; cachedUsd: number; answerUsd?: number; aborted?: string; answerModels?: string };

export async function runEval(deps: RunDeps & { questions: EvalQuestion[] }): Promise<EvalRun> {
  const meter = new Meter(deps.maxUsd ?? 2);
  const judgeLlm = createJudgeLlm(deps.llm, deps.db, meter, deps.cacheDir);
  const tenants = new Map(deps.tenants.map((t) => [t.id, t]));
  const results: EvalResult[] = [];
  let aborted: string | undefined;
  for (const q of deps.questions) {
    const tenant = tenants.get(q.tenantId) as Tenant;
    try {
      const answer = await pipelineAnswer({ ...deps, meter }, tenant, q.question, q.lang, q.history);
      const judged = q.kind === 'unsupportedLanguage' || (answer.status === 'answered' && q.kind !== 'uncovered') ? await judgeAnswer(judgeLlm, q, answer, answer.retrieved) : null;
      results.push({ q, answer, judged, ...scoreQuestion(q, answer, judged) });
      meter.check();
    } catch (e) {
      if (e instanceof BudgetExceededError) {
        aborted = e.message;
        break;
      }
      // 401/402 mean the key or billing is broken: the whole run is meaningless, so stop.
      if (e instanceof UpstreamError && !(e.status === 401 || e.status === 402)) {
        results.push({
          q, pass: false, sourceOk: false, judged: null, error: `upstream error (${e.status})`,
          answer: { status: 'not_sure', text: '', sources: [] },
        });
        continue;
      }
      throw e;
    }
  }
  return { results, apiUsd: meter.apiUsd, cachedUsd: meter.cachedUsd, answerUsd: meter.answerUsd, answerModels: answerModelsLine(deps.tenants), ...(aborted ? { aborted } : {}) };
}

export function renderEvalReport(run: EvalRun, meta: ReportMeta, universe?: EvalQuestion[]): string {
  const out = reportHeader('Eval report', meta, run);
  const ids = [...new Set(run.results.map((r) => r.q.tenantId))];
  // The unsupported-language column appears only for sets that have that kind (the `languages` set).
  const hasUnsupported = [...(universe ?? []), ...run.results.map((r) => r.q)].some((q) => q.kind === 'unsupportedLanguage');
  out.push(
    '## Results per tenant', '',
    `| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous |${hasUnsupported ? ' Unsupported language, English reply naming languages |' : ''} All | Errors |`,
    `|---|---|---|---|${hasUnsupported ? '---|' : ''}---|---|`,
  );
  const row = (label: string, rs: EvalResult[]) => {
    const part = (k: EvalQuestion['kind']) => {
      const x = rs.filter((r) => r.q.kind === k);
      return pct(x.filter((r) => r.pass).length, x.length);
    };
    const unsup = hasUnsupported ? ` ${part('unsupportedLanguage')} |` : '';
    return `| ${label} | ${part('answerable')} | ${part('uncovered')} | ${part('ambiguous')} |${unsup} ${pct(rs.filter((r) => r.pass).length, rs.length)} | ${rs.filter((r) => r.error).length} |`;
  };
  for (const id of ids) out.push(row(cell(id), run.results.filter((r) => r.q.tenantId === id)));
  if (ids.length > 1) out.push(row('**all**', run.results));
  const kinds = [...new Set([...(universe ?? []).map((q) => q.kind), ...run.results.map((r) => r.q.kind)])].sort();
  out.push('', '## Per kind', '', '| Kind | Passed |', '|---|---|');
  for (const k of kinds) {
    const rs = run.results.filter((r) => r.q.kind === k);
    out.push(`| ${k} | ${rs.length === 0 ? 'not run' : pct(rs.filter((r) => r.pass).length, rs.length)} |`);
  }
  if (run.results.some((r) => r.q.lang !== undefined) || (universe ?? []).some((q) => q.lang !== undefined)) {
    const langs = [...new Set([...(universe ?? []).map((q) => q.lang), ...run.results.map((r) => r.q.lang)].filter((l): l is NonNullable<typeof l> => l !== undefined))];
    langs.sort((a, b) => LANGS.indexOf(a) - LANGS.indexOf(b));
    const unsupCol = hasUnsupported ? ' Unsupported language |' : '';
    out.push('', '## Per language', '', `| Language | Answerable, correct with source | Uncovered, not_sure |${unsupCol}`, `|---|---|---|${hasUnsupported ? '---|' : ''}`);
    for (const l of langs) {
      const part = (k: EvalQuestion['kind']) => {
        const x = run.results.filter((r) => r.q.lang === l && r.q.kind === k);
        return x.length === 0 ? 'not run' : pct(x.filter((r) => r.pass).length, x.length);
      };
      out.push(`| ${l} | ${part('answerable')} | ${part('uncovered')} |${hasUnsupported ? ` ${part('unsupportedLanguage')} |` : ''}`);
    }
  }
  out.push('', '## Failures', '');
  const fails = run.results.filter((r) => !r.pass);
  if (fails.length === 0) out.push('None.');
  else {
    out.push('| Id | Kind | Why | Answer (first 200 chars) |', '|---|---|---|---|');
    for (const r of fails) {
      const why =
        r.error ??
        (r.q.kind === 'unsupportedLanguage'
          ? `judge: ${r.judged?.reason ?? 'n/a'}`
          : r.answer.status === 'not_sure'
          ? 'answered not_sure'
          : r.q.kind === 'uncovered'
            ? 'answered an uncovered question'
            : !r.judged?.correct
              ? `judge: ${r.judged?.reason ?? 'n/a'}`
              : 'correct text but expected source URL missing');
      out.push(`| ${cell(r.q.id)} | ${r.q.kind} | ${cell(why)} | ${cell(r.answer.text)} |`);
    }
  }
  return out.join('\n') + '\n';
}
