import { mkdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { openDb } from '../db/client.js';
import { createFakeEmbedder, createVoyageEmbedder, type Embedder } from '../ai/embedder.js';
import { createAnthropicLlm, createFakeLlm, type Llm } from '../ai/llm.js';
import { parseTenant, seedTenants } from '../tenants/store.js';
import type { Notifier } from '../notify/notifier.js';
import { createApp } from './app.js';

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function main() {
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
    embedder = createVoyageEmbedder({ apiKey: voyage, model: process.env.VOYAGE_MODEL ?? 'voyage-3.5-lite', dim });
    llm = createAnthropicLlm(anthropic);
  }

  let visitorSecret = process.env.VISITOR_HASH_SECRET;
  if (!visitorSecret) {
    visitorSecret = randomBytes(32).toString('hex');
    console.log('VISITOR_HASH_SECRET not set: using a random secret for this process only (dev).');
  }

  mkdirSync('./data', { recursive: true });
  const db = await openDb('./data/pg');
  const raw = JSON.parse(readFileSync(new URL('../../config/tenants.json', import.meta.url), 'utf8')) as unknown;
  await seedTenants(db, (Array.isArray(raw) ? raw : (raw as { tenants: unknown[] }).tenants).map(parseTenant));

  // Placeholder until the real notifier lands: logs channel and tenant only, never the payload.
  const notifier: Notifier = {
    async send(channel, tenantId) {
      console.log(`notify ${channel} tenant=${tenantId}`);
    },
  };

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
