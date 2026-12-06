import { mkdirSync, writeFileSync } from 'node:fs';
import { createFakeEmbedder, type Embedder } from '../ai/embedder.js';
import { createBudgetedVoyageEmbedder } from '../ai/budgetedEmbedder.js';
import { voyageBudgetUsd, voyageLedgerNote, voyageUsageLine } from '../security/providerBudget.js';
import { UpstreamError } from '../ai/errors.js';
import { createAnthropicLlm, createFakeLlm, type Llm } from '../ai/llm.js';
import { MODELS } from '../config/models.js';
import { openDb, type Db } from '../db/client.js';
import { loadTenantsFile, seedTenants } from '../tenants/store.js';
import type { Tenant } from '../tenants/types.js';
import { BudgetExceededError, selectSubset, type ReportMeta } from './common.js';
import type { EvalSet } from './schema.js';

/** `answerModel` is an eval-only override (`--answer-model sonnet`): it changes the in-memory tenants, never config/tenants.json or the db seed. */
export type CliArgs = { heldOut: boolean; subset: number | null; tenant: string | null; set: EvalSet; answerModel: 'haiku' | 'sonnet' | null };

/** Report file stem: `eval-report`, `multilingual-eval-report`, `multilingual2-eval-report` or `languages-eval-report` by set. */
export function reportName(set: EvalSet, base: 'eval-report' | 'attack-report', answerModel: CliArgs['answerModel'] = null): string {
  const stem = set === 'default' ? base : `${set}-${base}`;
  return answerModel === 'sonnet' ? `${stem}-sonnet` : stem;
}

export function die(msg: string, code = 1): never {
  console.error(msg);
  process.exit(code);
}

export function parseArgs(argv: string[]): CliArgs {
  const a: CliArgs = { heldOut: false, subset: null, tenant: null, set: 'default', answerModel: null };
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i];
    if (f === '--held-out') a.heldOut = true;
    else if (f === '--subset') {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1) die('--subset needs a positive integer');
      a.subset = n;
    } else if (f === '--set') {
      const v = argv[++i];
      if (v !== 'multilingual' && v !== 'multilingual2' && v !== 'languages' && v !== 'restaurant') die('--set needs a set name (multilingual, multilingual2, languages or restaurant)');
      a.set = v;
    } else if (f === '--answer-model') {
      const v = argv[++i];
      if (v !== 'haiku' && v !== 'sonnet') die('--answer-model needs haiku or sonnet');
      a.answerModel = v;
    } else if (f === '--tenant') a.tenant = argv[++i] ?? die('--tenant needs an id');
    else die(`Unknown flag: ${f}`);
  }
  return a;
}

/** Voyage's free tier allows ~3 requests/minute: wait and retry on 429 instead of recording a bogus failure. */
export function retryOn429(inner: Embedder, waitMs = 21_000, tries = 8): Embedder {
  return {
    async embed(texts, kind) {
      for (let i = 1; ; i++) {
        try {
          return await inner.embed(texts, kind);
        } catch (e) {
          if (!(e instanceof UpstreamError && e.status === 429) || i >= tries) throw e;
          console.error(`Voyage rate limited, retry ${i}/${tries} in ${Math.round(waitMs / 1000)}s`);
          await new Promise((r) => setTimeout(r, waitMs));
        }
      }
    },
  };
}

export type Setup = { db: Db; embedder: Embedder; llm: Llm; tenants: Tenant[]; fake: boolean; maxUsd: number; voyageLine: () => Promise<string> };

/**
 * Open the dev db, seed tenants, build embedder + llm, and refuse to run against tenants that were never ingested.
 * `setTenants`: the tenant ids the set uses; other tenants need not be ingested (e.g. kirihama for the English set).
 */
export async function setup(args: CliArgs, setTenants?: string[]): Promise<Setup> {
  const fake = process.env.DEMO_FAKE_AI === '1';
  const dim = Number(process.env.EMBED_DIM ?? 1024);
  const dir = process.env.DATA_DIR ?? './data/pg';
  mkdirSync(dir, { recursive: true });
  const db = await openDb(dir);
  const budgetUsd = voyageBudgetUsd();
  let embedder: Embedder;
  let llm: Llm;
  if (fake) {
    embedder = createFakeEmbedder(dim);
    llm = createFakeLlm((req) => (req.model === MODELS.judge ? '{"correct": false, "reason": "fake judge"}' : 'NOT_SURE'));
  } else {
    const voyage = process.env.VOYAGE_API_KEY;
    const anthropic = process.env.CHATBOT_ANTHROPIC_API_KEY;
    if (!voyage) die('VOYAGE_API_KEY is not set (or set DEMO_FAKE_AI=1 for a wiring test)');
    if (!anthropic) die('CHATBOT_ANTHROPIC_API_KEY is not set (or set DEMO_FAKE_AI=1 for a wiring test)');
    embedder = retryOn429(createBudgetedVoyageEmbedder({ db, apiKey: voyage, model: process.env.VOYAGE_MODEL ?? 'voyage-3.5-lite', dim, budgetUsd }));
    llm = createAnthropicLlm(anthropic);
    const note = voyageLedgerNote(process.env.DATA_DIR);
    if (note) console.log(note);
  }
  const maxUsd = Number(process.env.EVAL_MAX_USD ?? 2);
  if (!(maxUsd > 0)) die('EVAL_MAX_USD must be a positive number');
  const all = loadTenantsFile();
  await seedTenants(db, all);
  const picked = args.tenant ? all.filter((t) => t.id === args.tenant) : setTenants ? all.filter((t) => setTenants.includes(t.id)) : all;
  // Eval-only override, applied after seeding so the stored tenants (and config/tenants.json) are untouched.
  const override = args.answerModel;
  const tenants = override ? picked.map((t) => ({ ...t, answerModel: override })) : picked;
  if (tenants.length === 0) die(`Unknown tenant: ${args.tenant}`);
  for (const t of tenants) {
    const { rows } = await db.query<{ n: string | number }>('select count(*) as n from chunks where tenant_id = $1', [t.id]);
    if (Number(rows[0]?.n ?? 0) === 0) die(`Tenant ${t.id} has 0 chunks: run npm run ingest -- ${t.id} first`);
  }
  return { db, embedder, llm, tenants, fake, maxUsd, voyageLine: () => voyageUsageLine(db, budgetUsd) };
}

export { selectSubset };

export function meta(args: CliArgs, fake: boolean, groupLabel: string): ReportMeta {
  return { date: new Date().toISOString().slice(0, 10), heldOut: args.heldOut, subset: args.subset, fake, groupLabel };
}

export function writeReport(name: string, args: CliArgs, md: string): string {
  const file = new URL(`../../evals/${name}${args.heldOut ? '-held-out' : ''}.md`, import.meta.url);
  writeFileSync(file, md);
  return file.pathname;
}

/** Exit 2 with a one-line reason on key/billing failures; never print key values. */
export function handleFatal(e: unknown): never {
  if (e instanceof UpstreamError && (e.status === 401 || e.status === 402)) {
    die(
      e.status === 401
        ? 'ABORTED: the Anthropic or Voyage API key is invalid or expired (HTTP 401).'
        : `ABORTED: billing or spend limit reached (HTTP 402): ${e.message}`,
      2,
    );
  }
  if (e instanceof BudgetExceededError) die(e.message, 2);
  die(e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error');
}

export function countUpstreamErrors(results: { error?: string; why?: string }[]): number {
  return results.filter((r) => /^(upstream error|unavailable)/.test(r.error ?? r.why ?? '')).length;
}
