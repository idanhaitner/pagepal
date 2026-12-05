import { mkdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { openDb, type Db } from '../db/client.js';
import { createFakeEmbedder, type Embedder } from '../ai/embedder.js';
import { createBudgetedVoyageEmbedder } from '../ai/budgetedEmbedder.js';
import { createDemoFakeLlm } from '../ai/demoLlm.js';
import { voyageBudgetUsd, voyageLedgerNote } from '../security/providerBudget.js';
import { createAnthropicLlm, type Llm } from '../ai/llm.js';
import { parseTenant, seedTenants } from '../tenants/store.js';
import { createOutboxNotifier } from '../notify/notifier.js';
import { missingAiEnv, missingEnvMessage } from './demoEnv.js';
import { createApp } from './app.js';

/** Missing env names only; safe to print. Other errors print their name only (messages may hold paths or values). */
export class MissingEnvError extends Error {
  override name = 'MissingEnvError';
}

/** Another demo/dev/prospect server holds the port. Safe to print (the scripts print MissingEnvError messages). */
export class PortInUseError extends MissingEnvError {
  override name = 'PortInUseError';
}

/** Fails fast when the port is taken, so a second server never opens the same PGlite data dir. */
async function assertPortFree(port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', (e: NodeJS.ErrnoException) =>
      reject(
        e.code === 'EADDRINUSE'
          ? new PortInUseError(
              `Port ${port} is already in use: another \`npm run demo\`, \`npm run dev\` or \`npm run prospect\` is still running. Stop it (Ctrl-C) and try again.`,
            )
          : e,
      ),
    );
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve()));
  });
}

export type DevServer = { db: Db; embedder: Embedder; llm: Llm; port: number; address: string; fakeAi: boolean; close(): Promise<void> };

/**
 * Opens the database, seeds tenants and serves the app + demo sites. Reads DATA_DIR, PORT, EMBED_DIM,
 * DEMO_FAKE_AI and the AI keys from `opts.env` (default process.env). Throws a key-name-only Error when keys are missing.
 * One PGlite data dir must never be opened from two processes: ingest through the returned db instead.
 */
export async function startDevServer(opts: { env?: NodeJS.ProcessEnv; log?: (m: string) => void } = {}): Promise<DevServer> {
  const env = opts.env ?? process.env;
  const log = opts.log ?? ((m: string) => console.log(m));
  const missing = missingAiEnv(env);
  if (missing.length > 0) throw new MissingEnvError(missingEnvMessage(missing));

  const port = Number(env.PORT ?? 8787);
  await assertPortFree(port);

  const dataDir = env.DATA_DIR ?? './data/pg';
  mkdirSync(dataDir, { recursive: true });
  const db = await openDb(dataDir);
  try {
    const dim = Number(env.EMBED_DIM ?? 1024);
    const fakeAi = env.DEMO_FAKE_AI === '1';
    let embedder: Embedder;
    let llm: Llm;
    if (fakeAi) {
      embedder = createFakeEmbedder(dim);
      llm = createDemoFakeLlm();
    } else {
      embedder = createBudgetedVoyageEmbedder({ db, apiKey: env.VOYAGE_API_KEY!, model: env.VOYAGE_MODEL ?? 'voyage-3.5-lite', dim, budgetUsd: voyageBudgetUsd() });
      llm = createAnthropicLlm(env.CHATBOT_ANTHROPIC_API_KEY!);
      const note = voyageLedgerNote(env.DATA_DIR);
      if (note) log(note);
    }

    let visitorSecret = env.VISITOR_HASH_SECRET;
    if (!visitorSecret) {
      visitorSecret = randomBytes(32).toString('hex');
      log('VISITOR_HASH_SECRET not set: using a random secret for this process only (dev).');
    }

    const raw = JSON.parse(readFileSync(new URL('../../config/tenants.json', import.meta.url), 'utf8')) as unknown;
    await seedTenants(db, (Array.isArray(raw) ? raw : (raw as { tenants: unknown[] }).tenants).map(parseTenant));

    const app = createApp({
      db,
      embedder,
      llm,
      notifier: createOutboxNotifier(db),
      canary: 'CANARY-' + randomBytes(12).toString('hex'),
      visitorSecret,
      // The socket address only: X-Forwarded-For is client-controlled and not trusted.
      clientIp: (c) => getConnInfo(c).remote.address ?? 'unknown',
      staticDirs: { widget: 'dist', sites: 'demo-sites' },
      publicBaseUrl: env.PUBLIC_BASE_URL || 'http://localhost:8787',
    });
    const server = await new Promise<ReturnType<typeof serve>>((resolve, reject) => {
      // Loopback only (security scan VS-01): the Gate B server holds real keys and must not be reachable from the LAN.
      const s = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
        log(`listening on http://localhost:${port}`);
        resolve(s);
      });
      s.once('error', reject);
    });
    const bound = server.address();
    return {
      db,
      embedder,
      llm,
      port,
      address: typeof bound === 'object' && bound ? bound.address : '',
      fakeAi,
      async close() {
        await new Promise<void>((r) => {
          server.close(() => r());
          (server as { closeAllConnections?: () => void }).closeAllConnections?.();
        });
        await db.close();
      },
    };
  } catch (err) {
    await db.close();
    throw err;
  }
}
