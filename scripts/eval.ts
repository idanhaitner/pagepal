import { countUpstreamErrors, handleFatal, meta, parseArgs, selectSubset, setup, writeReport } from '../src/evals/cli.js';
import { runEval, renderEvalReport } from '../src/evals/runEval.js';
import { loadQuestions } from '../src/evals/schema.js';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const s = await setup(args);
  try {
    const all = loadQuestions(args.heldOut, args.set);
    const questions = selectSubset(all, args.subset, s.tenants.map((t) => t.id), (q) => q.kind);
    const run = await runEval({ db: s.db, embedder: s.embedder, llm: s.llm, tenants: s.tenants, questions, maxUsd: s.maxUsd });
    const file = writeReport(args.set === 'multilingual' ? 'multilingual-eval-report' : 'eval-report', args, renderEvalReport(run, meta(args, s.fake, 'kind'), all));
    const pass = run.results.filter((r) => r.pass).length;
    console.log(`eval: ${pass}/${run.results.length} passed; API cost $${run.apiUsd.toFixed(4)} (cached-equivalent $${run.cachedUsd.toFixed(4)}); report ${file}`);
    if (!s.fake) console.log(await s.voyageLine());
    const errs = countUpstreamErrors(run.results);
    if (errs > 0) console.error(`WARNING: ${errs} item(s) hit upstream errors and are counted as failures; the numbers are not trustworthy.`);
    if (run.aborted) {
      console.error(`ABORTED: ${run.aborted}`);
      process.exitCode = 2;
    }
  } finally {
    await s.db.close();
  }
}

main().catch(handleFatal);
