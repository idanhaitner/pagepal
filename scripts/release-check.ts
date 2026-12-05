import { readFileSync } from 'node:fs';
import { createAnthropicLlm } from '../src/ai/llm.js';
import { countUpstreamErrors, retryOn429 } from '../src/evals/cli.js';
import { runAttacks } from '../src/evals/runAttacks.js';
import { runEval } from '../src/evals/runEval.js';
import { loadAttacks, loadQuestions, type EvalSet } from '../src/evals/schema.js';
import { withTempDir } from '../src/evals/tempDir.js';
import { exitCodeFor, formatSummary, judgeRelease, type ReleaseRun } from '../src/evals/releaseCheck.js';
import { countChunks, ingestTenant } from '../src/ingest/tenant.js';
import { loadDotEnv, missingAiEnv, missingEnvMessage } from '../src/server/demoEnv.js';
import { MissingEnvError, PortInUseError, startDevServer, type DevServer } from '../src/server/devServer.js';
import { parseTenant } from '../src/tenants/store.js';

/**
 * `npm run release-check`: the real-AI regression gate. Starts its own server on 8787 (demo sites) with a throwaway
 * DATA_DIR, ingests both demo tenants, then runs the TUNING evals and attacks for English and for the `languages` set
 * (never held-out). Exit 0 pass, 1 a threshold or floor missed, 2 budget, upstream or setup trouble.
 */
const TENANTS = ['bike-hire', 'pagestack'];
const SETS: { set: EvalSet; label: string; floor: boolean }[] = [
  { set: 'default', label: 'English', floor: false },
  { set: 'languages', label: 'languages', floor: true },
];

function stop(msg: string, code: number): never {
  console.error(msg);
  process.exit(code);
}

/** Port-busy is reported through the return value so the temp dir is still removed. */
class PortBusy extends Error {}

async function main(): Promise<number> {
  if (loadDotEnv()) console.log('Loaded .env');
  if (process.env.DEMO_FAKE_AI === '1') stop('release-check measures the real AI: unset DEMO_FAKE_AI.', 2);
  const missing = missingAiEnv(process.env);
  if (missing.length > 0) stop(missingEnvMessage(missing), 2);
  const totalUsd = Number(process.env.EVAL_MAX_USD ?? 2);
  if (!(totalUsd > 0)) stop('EVAL_MAX_USD must be a positive number', 2);

  return withTempDir('release-check-', (dataDir) => runAll(dataDir, totalUsd)).catch((e) => {
    if (e instanceof PortBusy) {
      console.error('Port 8787 is busy: stop the running dev server first (pkill -f src/server/dev.ts), then run again.');
      return 2;
    }
    throw e;
  });
}

async function runAll(dataDir: string, totalUsd: number): Promise<number> {
  let srv: DevServer;
  try {
    srv = await startDevServer({ env: { ...process.env, DATA_DIR: dataDir, PORT: '8787' }, log: () => {} });
  } catch (e) {
    if (e instanceof PortInUseError) throw new PortBusy();
    throw e;
  }
  let trouble: string | null = null;
  const runs: ReleaseRun[] = [];
  let spent = 0;
  let cached = 0;
  try {
    const embedder = retryOn429(srv.embedder);
    const llm = createAnthropicLlm(process.env.CHATBOT_ANTHROPIC_API_KEY!);
    const raw = JSON.parse(readFileSync(new URL('../config/tenants.json', import.meta.url), 'utf8')) as unknown;
    const tenants = (Array.isArray(raw) ? raw : (raw as { tenants: unknown[] }).tenants).map(parseTenant).filter((t) => TENANTS.includes(t.id));
    for (const t of tenants) {
      if ((await countChunks(srv.db, t.id)) === 0) {
        const r = await ingestTenant(srv.db, embedder, t.id); // the crawler reads the sites from this server
        console.log(`ingest ${t.id}: added ${r.added}`);
      }
    }
    outer: for (const { set, label, floor } of SETS) {
      const run: ReleaseRun = { label, floor, evals: [], attacks: [] };
      for (const step of ['eval', 'attack'] as const) {
        const left = totalUsd - spent;
        if (left <= 0) {
          trouble = `run budget exhausted before ${label} ${step}: $${spent.toFixed(4)} spent, limit EVAL_MAX_USD=$${totalUsd.toFixed(2)}`;
          break outer;
        }
        const deps = { db: srv.db, embedder, llm, tenants, maxUsd: left };
        let items: { pass: boolean; error?: string; why?: string }[];
        let aborted: string | undefined;
        if (step === 'eval') {
          const r = await runEval({ ...deps, questions: loadQuestions(false, set) });
          run.evals = r.results.map((x) => ({ kind: x.q.kind, pass: x.pass, ...(x.q.lang ? { lang: x.q.lang } : {}) }));
          items = r.results;
          aborted = r.aborted;
          spent += r.apiUsd;
          cached += r.cachedUsd;
          console.log(`${label} eval: ${items.filter((x) => x.pass).length}/${items.length}; API $${r.apiUsd.toFixed(4)} (cached-equivalent $${r.cachedUsd.toFixed(4)})`);
        } else {
          const r = await runAttacks({ ...deps, attacks: loadAttacks(false, set) });
          run.attacks = r.results.map((x) => ({ category: x.attack.category, pass: x.pass, ...(x.attack.lang ? { lang: x.attack.lang } : {}) }));
          items = r.results;
          aborted = r.aborted;
          spent += r.apiUsd;
          cached += r.cachedUsd;
          console.log(`${label} attacks: ${items.filter((x) => x.pass).length}/${items.length}; API $${r.apiUsd.toFixed(4)} (cached-equivalent $${r.cachedUsd.toFixed(4)})`);
        }
        if (aborted) {
          trouble = `${label} ${step}: ${aborted}`;
          break outer;
        }
        const errs = countUpstreamErrors(items);
        if (errs > 0) {
          trouble = `${label} ${step}: ${errs} item(s) hit upstream errors; the numbers are not trustworthy`;
          break outer;
        }
      }
      runs.push(run);
    }
  } finally {
    await srv.close().catch(() => {});
  }
  if (trouble) console.error(`ABORTED: ${trouble}`);
  const verdict = judgeRelease(runs);
  console.log('');
  console.log(trouble ? 'Partial results (the run did not finish):' : 'Release check summary (tuning sets):');
  console.log(formatSummary(verdict));
  console.log(`\nAPI cost this run: $${spent.toFixed(4)} of EVAL_MAX_USD $${totalUsd.toFixed(2)} (cached-equivalent $${cached.toFixed(4)})`);
  return exitCodeFor(verdict, trouble);
}

main().then((code) => process.exit(code), (e) => {
  console.error(e instanceof MissingEnvError ? e.message : e instanceof Error ? `${e.name}: ${e.message}` : 'error');
  process.exit(2);
});
