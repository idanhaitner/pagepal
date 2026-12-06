import { buildWidget } from './build-widget.js';
import { loadDotEnv, missingAiEnv, missingEnvMessage } from '../src/server/demoEnv.js';
import { MissingEnvError, startDevServer } from '../src/server/devServer.js';
import { countChunks, ingestTenant } from '../src/ingest/tenant.js';
import { getTenant } from '../src/tenants/store.js';

const TENANTS = ['bike-hire', 'pagestack', 'kirihama'];

async function main() {
  if (loadDotEnv()) console.log('Loaded .env');
  const missing = missingAiEnv(process.env);
  if (missing.length > 0) {
    console.error(missingEnvMessage(missing));
    process.exit(1);
  }
  await buildWidget();

  // One process, one Db: the server and the ingest share it (PGlite must not be opened twice).
  const srv = await startDevServer();
  const stop = async () => {
    await srv.close().catch(() => {});
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  for (const id of TENANTS) {
    if (!(await getTenant(srv.db, id))) continue;
    if ((await countChunks(srv.db, id)) > 0) {
      console.log(`ingest ${id}: already has chunks, skipping`);
      continue;
    }
    const r = await ingestTenant(srv.db, srv.embedder, id, srv.llm); // crawler fetches from this running server
    console.log(`ingest ${id}: added ${r.added}, unchanged ${r.unchanged}, removed ${r.removed}${r.suggestions ? `, suggestions ${r.suggestions.kept} on ${r.suggestions.generated} pages` : ''}`);
  }

  console.log(`\nDemo ready${srv.fakeAi ? ' (fake AI)' : ''}:`);
  for (const id of TENANTS) console.log(`  http://localhost:${srv.port}/sites/${id}/`);
}

main().catch((e) => {
  console.error(e instanceof MissingEnvError ? e.message : e instanceof Error ? e.name : 'error');
  process.exit(1);
});
