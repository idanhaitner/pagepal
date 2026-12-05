import { loadDotEnv } from './demoEnv.js';
import { MissingEnvError, startDevServer } from './devServer.js';

if (loadDotEnv()) console.log('Loaded .env');
// DATA_DIR lets the dev server use its own db dir while ingest/eval write ./data/pg (never open one dir from two processes).
startDevServer().catch((e) => {
  console.error(e instanceof MissingEnvError ? e.message : e instanceof Error ? e.name : 'error');
  process.exit(1);
});
