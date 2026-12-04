import { startDevServer } from './devServer.js';

// DATA_DIR lets the dev server use its own db dir while ingest/eval write ./data/pg (never open one dir from two processes).
startDevServer().catch((e) => {
  console.error(e instanceof Error && e.message ? e.message : 'error');
  process.exit(1);
});
