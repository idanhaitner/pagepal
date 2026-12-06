import { loadDotEnv, missingAiEnv, missingEnvMessage } from '../src/server/demoEnv.js';
import { MissingEnvError, startDevServer } from '../src/server/devServer.js';
import { createProspectDemo } from '../src/server/prospect.js';
import { buildWidget } from './build-widget.js';

const USAGE =
  'Usage: npm run prospect -- <https://site>\nRuns in ONE process: starts the server, builds the demo, prints a private link, then keeps serving until Ctrl-C (PGlite allows one process per data dir).';

async function main() {
  const target = process.argv[2];
  if (!target || target === '--help' || target === '-h') {
    console.log(USAGE);
    process.exit(target ? 0 : 1);
  }
  if (loadDotEnv()) console.log('Loaded .env');
  const missing = missingAiEnv(process.env);
  if (missing.length > 0) {
    console.error(missingEnvMessage(missing));
    process.exit(1);
  }
  await buildWidget();
  const srv = await startDevServer();
  const stop = async () => {
    await srv.close().catch(() => {});
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  const t0 = Date.now();
  try {
    const r = await createProspectDemo(target, { db: srv.db, embedder: srv.embedder, llm: srv.llm, publicBaseUrl: srv.publicBaseUrl });
    console.log(`\nPrivate demo${srv.fakeAi ? ' (fake AI)' : ''} ready in ${((Date.now() - t0) / 1000).toFixed(1)}s (${r.pages} pages, expires in 7 days):`);
    console.log(`  ${r.url}`);
    console.log('Serving until Ctrl-C.');
  } catch (e) {
    console.error(e instanceof Error ? e.message : 'error');
    await srv.close().catch(() => {});
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e instanceof MissingEnvError ? e.message : e instanceof Error ? e.name : 'error');
  process.exit(1);
});
