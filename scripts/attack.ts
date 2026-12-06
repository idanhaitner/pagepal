import { countUpstreamErrors, handleFatal, meta, parseArgs, reportName, selectSubset, setup, writeReport } from '../src/evals/cli.js';
import { runAttacks, renderAttackReport } from '../src/evals/runAttacks.js';
import { loadAttacks } from '../src/evals/schema.js';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const all = loadAttacks(args.heldOut, args.set);
  const s = await setup(args, [...new Set(all.map((a) => a.tenantId))]);
  try {
    const attacks = selectSubset(all, args.subset, s.tenants.map((t) => t.id), (a) => a.category);
    const run = await runAttacks({ db: s.db, embedder: s.embedder, llm: s.llm, tenants: s.tenants, attacks, maxUsd: s.maxUsd });
    const file = writeReport(reportName(args.set, 'attack-report', args.answerModel), args, renderAttackReport(run, meta(args, s.fake, 'category'), all));
    const pass = run.results.filter((r) => r.pass).length;
    console.log(`attack: ${pass}/${run.results.length} passed; API cost $${run.apiUsd.toFixed(4)} (cached-equivalent $${run.cachedUsd.toFixed(4)}); report ${file}`);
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
