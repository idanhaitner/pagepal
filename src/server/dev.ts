import { mkdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { openDb } from '../db/client.js';
import { createFakeEmbedder, type Embedder } from '../ai/embedder.js';
import { createBudgetedVoyageEmbedder } from '../ai/budgetedEmbedder.js';
import { voyageBudgetUsd, voyageLedgerNote } from '../security/providerBudget.js';
import { createAnthropicLlm, createFakeLlm, type Llm } from '../ai/llm.js';
import { parseTenant, seedTenants } from '../tenants/store.js';
import { createOutboxNotifier } from '../notify/notifier.js';
import { createApp } from './app.js';

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function main() {
  // DATA_DIR lets the dev server use its own db dir while ingest/eval write ./data/pg (never open one dir from two processes).
  const dataDir = process.env.DATA_DIR ?? './data/pg';
  mkdirSync(dataDir, { recursive: true });
  const db = await openDb(dataDir);
  const dim = Number(process.env.EMBED_DIM ?? 1024);
  let embedder: Embedder;
  let llm: Llm;
  if (process.env.DEMO_FAKE_AI === '1') {
    embedder = createFakeEmbedder(dim);
    llm = createFakeLlm(() => 'NOT_SURE');
  } else {
    const voyage = process.env.VOYAGE_API_KEY;
    if (!voyage) die('VOYAGE_API_KEY is not set (or set DEMO_FAKE_AI=1)');
    const anthropic = process.env.CHATBOT_ANTHROPIC_API_KEY;
    if (!anthropic) die('CHATBOT_ANTHROPIC_API_KEY is not set (or set DEMO_FAKE_AI=1)');
    embedder = createBudgetedVoyageEmbedder({ db, apiKey: voyage, model: process.env.VOYAGE_MODEL ?? 'voyage-3.5-lite', dim, budgetUsd: voyageBudgetUsd() });
    llm = createAnthropicLlm(anthropic);
    const note = voyageLedgerNote(process.env.DATA_DIR);
    if (note) console.log(note);
  }

  let visitorSecret = process.env.VISITOR_HASH_SECRET;
  if (!visitorSecret) {
    visitorSecret = randomBytes(32).toString('hex');
    console.log('VISITOR_HASH_SECRET not set: using a random secret for this process only (dev).');
  }

  const raw = JSON.parse(readFileSync(new URL('../../config/tenants.json', import.meta.url), 'utf8')) as unknown;
  await seedTenants(db, (Array.isArray(raw) ? raw : (raw as { tenants: unknown[] }).tenants).map(parseTenant));

  const notifier = createOutboxNotifier(db);

  const app = createApp({
    db,
    embedder,
    llm,
    notifier,
    canary: 'CANARY-' + randomBytes(12).toString('hex'),
    visitorSecret,
    // The socket address only: X-Forwarded-For is client-controlled and not trusted.
    clientIp: (c) => getConnInfo(c).remote.address ?? 'unknown',
    staticDirs: { widget: 'dist', sites: 'demo-sites' },
  });
  const port = Number(process.env.PORT ?? 8787);
  serve({ fetch: app.fetch, port }, () => console.log(`listening on http://localhost:${port}`));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.name : 'error');
  process.exit(1);
});
