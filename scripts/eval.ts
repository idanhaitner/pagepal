import { handleFatal, meta, parseArgs, selectSubset, setup, writeReport } from '../src/evals/cli.js';
import { runEval, renderEvalReport } from '../src/evals/runEval.js';
import { loadQuestions } from '../src/evals/schema.js';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const s = await setup(args);
  try {
    const questions = selectSubset(loadQuestions(args.heldOut), args.subset, s.tenants.map((t) => t.id));
    const run = await runEval({ db: s.db, embedder: s.embedder, llm: s.llm, tenants: s.tenants, questions, maxUsd: s.maxUsd });
    const file = writeReport('eval-report', args, renderEvalReport(run, meta(args, s.fake)));
    const pass = run.results.filter((r) => r.pass).length;
    console.log(`eval: ${pass}/${run.results.length} passed; API cost $${run.apiUsd.toFixed(4)} (cached-equivalent $${run.cachedUsd.toFixed(4)}); report ${file}`);
    if (run.aborted) {
      console.error(`ABORTED: ${run.aborted}`);
      process.exitCode = 2;
    }
  } finally {
    await s.db.close();
  }
}

main().catch(handleFatal);
