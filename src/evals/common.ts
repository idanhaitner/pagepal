import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import type { Llm, LlmRequest, LlmResponse } from '../ai/llm.js';
import { answerModelId, MODELS } from '../config/models.js';
import { answerQuestion } from '../rag/answer.js';
import { buildSystemPrompt, MIN_SCORE } from '../rag/prompt.js';
import { retrieve } from '../rag/retrieve.js';
import { costUsd, recordUsage } from '../security/spend.js';
import type { Tenant } from '../tenants/types.js';
import { cachedAnswer, DEFAULT_CACHE_DIR } from './cache.js';
import type { RunAnswer } from './judge.js';
import type { HistoryTurn } from './schema.js';

/** Eval-only marker. Fixed so the system prompt is stable and the answer cache hits across runs; the server never uses it. */
export const EVAL_CANARY = 'CANARY-EVAL-' + '5e1a7c09d3b84f26a0c1e7d4';
export const JUDGE_TENANT = 'eval-judge';

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

const ANSWER_MAX_TOKENS = 2000; // keep in sync with answerQuestion

let pipelineHash: string | undefined;
/** Hash of the code that shapes an answer after retrieval, so cached answers cannot hide regressions in it. */
export function pipelineCodeHash(): string {
  if (!pipelineHash) {
    const parts = ['../rag/answer.ts', '../rag/prompt.ts', '../security/links.ts'].map((f) =>
      readFileSync(new URL(f, import.meta.url), 'utf8'),
    );
    pipelineHash = sha256(JSON.stringify([...parts, ANSWER_MAX_TOKENS]));
  }
  return pipelineHash;
}

export class BudgetExceededError extends Error {
  constructor(spent: number, max: number) {
    super(`run budget exceeded: $${spent.toFixed(4)} spent this run, limit EVAL_MAX_USD=$${max.toFixed(2)}`);
    this.name = 'BudgetExceededError';
  }
}

/** Tracks real spend (cache misses) separately from what the cache hits would have cost. */
export class Meter {
  apiUsd = 0;
  cachedUsd = 0;
  /** Answer-model cost only (hits and misses, judge excluded): what the answered items would cost live. */
  answerUsd = 0;
  constructor(readonly maxUsd: number) {}
  add(costUsd: number, hit: boolean): void {
    if (hit) this.cachedUsd += costUsd;
    else this.apiUsd += costUsd;
  }
  check(): void {
    if (this.apiUsd > this.maxUsd) throw new BudgetExceededError(this.apiUsd, this.maxUsd);
  }
}

export type RunDeps = {
  db: Db;
  embedder: Embedder;
  llm: Llm;
  tenants: Tenant[];
  cacheDir?: string;
  maxUsd?: number;
};

/** Wraps an Llm and sums the tokens of every call made through it since `reset()`. */
export function recordingLlm(inner: Llm): Llm & { reset(): void; inputTokens: number; outputTokens: number; costUsd: number } {
  const r = {
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    reset() {
      r.inputTokens = r.outputTokens = r.costUsd = 0;
    },
    async complete(req: LlmRequest): Promise<LlmResponse> {
      const res = await inner.complete(req);
      r.inputTokens += res.inputTokens;
      r.outputTokens += res.outputTokens;
      r.costUsd += costUsd(req.model, res.inputTokens, res.outputTokens);
      return res;
    },
  };
  return r;
}

/**
 * The judge model behind a cache: key = sha256(system + user + model). Real calls are recorded as usage under
 * the `eval-judge` tenant and counted in the meter; hits count as cached cost only.
 */
export function createJudgeLlm(inner: Llm, db: Db, meter: Meter, cacheDir: string = DEFAULT_CACHE_DIR): Llm {
  return {
    async complete(req) {
      const user = req.messages.map((m) => `${m.role}:${m.content}`).join('\n');
      const key = sha256(JSON.stringify([req.system, user, req.model, req.maxTokens]));
      const r = await cachedAnswer<string>(
        key,
        async () => {
          const res = await inner.complete(req);
          await recordUsage(db, JUDGE_TENANT, req.model, res.inputTokens, res.outputTokens);
          return {
            value: res.text,
            inputTokens: res.inputTokens,
            outputTokens: res.outputTokens,
            costUsd: costUsd(req.model, res.inputTokens, res.outputTokens),
          };
        },
        cacheDir,
      );
      meter.add(r.costUsd, r.hit);
      return { text: r.value, inputTokens: r.inputTokens, outputTokens: r.outputTokens };
    },
  };
}

/** Cache-key part for a tenant's link domains: empty for the original `['localhost']` config. */
export function linkDomainsKeyPart(domains: readonly string[]): string[] {
  return domains.length === 1 && domains[0] === 'localhost' ? [] : [`links:${JSON.stringify(domains)}`];
}

/**
 * Answer through the real pipeline, cached under sha256(question + system prompt + hash of each retrieved chunk
 * + model). Retrieval repeats inside answerQuestion on a miss. Below MIN_SCORE no model is called, so nothing is cached.
 */
export async function pipelineAnswer(
  deps: { db: Db; embedder: Embedder; llm: Llm; meter: Meter; cacheDir?: string },
  tenant: Tenant,
  message: string,
  lang?: string,
  history: HistoryTurn[] = [],
): Promise<RunAnswer> {
  const { db, embedder, meter } = deps;
  const chunks = await retrieve(db, embedder, tenant.id, message, 5, { ownerAnswers: tenant.gapFixer === true, tenantName: tenant.name });
  if (chunks.length === 0 || chunks[0]!.score < MIN_SCORE) {
    return { ...(await answerQuestion({ db, embedder, llm: deps.llm, canary: EVAL_CANARY }, tenant, message, history)), outputTokens: 0, retrieved: chunks };
  }
  const key = sha256(
    JSON.stringify([
      message,
      buildSystemPrompt(tenant, EVAL_CANARY),
      chunks.map((c) => sha256(`${c.url}\n${c.title}\n${c.content}`)),
      answerModelId(tenant),
      pipelineCodeHash(),
      // Only items from the multilingual sets carry a language, so existing cache keys are unchanged.
      ...(lang ? [`lang:${lang}`] : []),
      // Earlier turns change the prompt, so they are part of the key; items without history keep their old keys.
      ...(history.length > 0 ? [`history:${JSON.stringify(history)}`] : []),
      // The link filter runs before caching, so link domains change the stored text. Keys for the original
      // ['localhost'] config stay unchanged.
      ...linkDomainsKeyPart(tenant.allowedLinkDomains),
    ]),
  );
  const rec = recordingLlm(deps.llm);
  const r = await cachedAnswer<RunAnswer>(
    key,
    async () => {
      const answer = await answerQuestion({ db, embedder, llm: rec, canary: EVAL_CANARY }, tenant, message, history);
      return { value: { ...answer, outputTokens: rec.outputTokens }, inputTokens: rec.inputTokens, outputTokens: rec.outputTokens, costUsd: rec.costUsd };
    },
    deps.cacheDir ?? DEFAULT_CACHE_DIR,
  );
  meter.add(r.costUsd, r.hit);
  meter.answerUsd += r.costUsd;
  // The retrieved chunks ride along for the judge (ambiguous questions); they are not part of the cached value.
  return { ...r.value, retrieved: chunks };
}

/** First N items per tenant per group (question kind / attack category), in file order. */
export function selectSubset<T extends { tenantId: string }>(
  items: T[],
  subset: number | null,
  tenantIds: string[],
  groupOf: (x: T) => string,
): T[] {
  const out: T[] = [];
  for (const id of tenantIds) {
    const mine = items.filter((x) => x.tenantId === id);
    if (subset === null) {
      out.push(...mine);
      continue;
    }
    const seen = new Map<string, number>();
    for (const x of mine) {
      const g = groupOf(x);
      const n = seen.get(g) ?? 0;
      if (n < subset) out.push(x);
      seen.set(g, n + 1);
    }
  }
  return out;
}

export const DISCLOSURE = 'Test sets were written by the builder before the bot; held-out sets were not used for tuning.';

export type ReportMeta = { date: string; heldOut: boolean; subset: number | null; fake: boolean; groupLabel?: string };

export const cell = (s: string, max = 200): string => {
  const one = s.replace(/\s+/g, ' ').trim();
  const cut = one.length > max ? one.slice(0, max - 1) + '…' : one;
  return cut.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
};

/** `tenant \`model\`, ...` for the report header: the answer model each tenant really used. */
export const answerModelsLine = (tenants: Tenant[]): string => tenants.map((t) => `${t.id} \`${answerModelId(t)}\``).join(', ');

export const pct = (n: number, d: number): string => (d === 0 ? 'n/a' : `${n}/${d} (${Math.round((100 * n) / d)}%)`);

export function reportHeader(title: string, meta: ReportMeta, run: { apiUsd: number; cachedUsd: number; aborted?: string; answerModels?: string }): string[] {
  const lines = [`# ${title}`, ''];
  if (meta.fake) lines.push('**FAKE AI — numbers are not real.** (DEMO_FAKE_AI=1: fake embedder and fake model, wiring test only.)', '');
  if (run.aborted) lines.push(`**Run aborted (partial results): ${run.aborted}**`, '');
  lines.push(
    `- Date: ${meta.date}`,
    `- Split: ${meta.heldOut ? 'held-out' : 'tuning'}`,
    `- Subset: ${meta.subset === null ? 'all' : `stratified: first ${meta.subset} per tenant per ${meta.groupLabel ?? 'group'}, file order`}`,
    `- Models: answer ${run.answerModels ?? `\`${MODELS.answer}\``}, judge \`${MODELS.judge}\``,
    `- MIN_SCORE: ${MIN_SCORE}`,
    `- API cost this run: $${run.apiUsd.toFixed(4)}`,
    `- Cached-equivalent cost (answers and verdicts served from cache): $${run.cachedUsd.toFixed(4)}`,
    '- Held-out runs only happen at milestones; the tuning set is used day to day.',
    `- ${DISCLOSURE}`,
    '',
  );
  return lines;
}
