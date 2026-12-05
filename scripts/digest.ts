import { mkdirSync, readFileSync } from 'node:fs';
import { openDb } from '../src/db/client.js';
import { createFakeEmbedder, type Embedder } from '../src/ai/embedder.js';
import { createBudgetedVoyageEmbedder } from '../src/ai/budgetedEmbedder.js';
import { UpstreamError } from '../src/ai/errors.js';
import { voyageBudgetUsd } from '../src/security/providerBudget.js';
import { updateTopics, TOPIC_BATCH } from '../src/insights/topics.js';
import { updateGaps } from '../src/gaps/cluster.js';
import { buildGapDigest } from '../src/gaps/digest.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { getTenant, parseTenant, seedTenants } from '../src/tenants/store.js';

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

const MAX_TOPIC_CALLS = 10;

async function main() {
  const args = process.argv.slice(2);
  const printLink = args.includes('--print-link');
  const [tenantId, daysArg] = args.filter((a) => a !== '--print-link');
  if (!tenantId) die('Usage: npm run digest -- <tenantId> [days=7] [--print-link]');
  const days = daysArg === undefined ? 7 : Number(daysArg);
  if (!Number.isFinite(days) || days <= 0) die('days must be a positive number');

  const fake = process.env.DEMO_FAKE_AI === '1';
  const apiKey = process.env.VOYAGE_API_KEY;
  if (!fake && !apiKey) die('VOYAGE_API_KEY is not set (or set DEMO_FAKE_AI=1 for the offline embedder)');

  mkdirSync('./data', { recursive: true });
  const db = await openDb('./data/pg');
  const dim = Number(process.env.EMBED_DIM ?? 1024);
  let embedder: Embedder;
  if (fake) {
    embedder = createFakeEmbedder(dim);
  } else {
    embedder = createBudgetedVoyageEmbedder({ db, apiKey: apiKey!, model: process.env.VOYAGE_MODEL ?? 'voyage-3.5-lite', dim, budgetUsd: voyageBudgetUsd() });
  }
  try {
    const raw = JSON.parse(readFileSync(new URL('../config/tenants.json', import.meta.url), 'utf8')) as unknown;
    await seedTenants(db, (Array.isArray(raw) ? raw : (raw as { tenants: unknown[] }).tenants).map(parseTenant));
    const tenant = await getTenant(db, tenantId);
    if (!tenant) die(`Unknown or expired tenant: ${tenantId}`);
    const since = new Date(Date.now() - days * 86_400_000);
    try {
      await updateGaps(db, embedder, tenant.id, since);
    } catch (e) {
      if (e instanceof UpstreamError && e.status === 402) {
        console.error('Embedding budget for this month is used up, so the digest was not built. Raise VOYAGE_MONTHLY_BUDGET_USD or try again next month.');
        process.exitCode = 2;
        return;
      }
      throw e;
    }
    // Topics never block the digest: a failure (budget included) is logged by kind only, no visitor text.
    try {
      const topicsSince = new Date(Date.now() - 90 * 86_400_000);
      let calls = 0;
      let full = false;
      do {
        const r = await updateTopics(db, embedder, tenant.id, topicsSince);
        calls++;
        full = r.assigned >= TOPIC_BATCH;
      } while (full && calls < MAX_TOPIC_CALLS);
      if (full) console.log(`topics ${tenant.id}: backfill is partial (capped at ${MAX_TOPIC_CALLS} batches); the rest continues next digest`);
    } catch (e) {
      const kind = e instanceof UpstreamError ? `upstream ${e.status}` : e instanceof Error ? e.name : 'unknown';
      console.error(`topics ${tenant.id}: skipped (${kind}); digest continues`);
    }
    const baseUrl = process.env.PUBLIC_BASE_URL || 'http://localhost:8787';
    const d = await buildGapDigest(db, embedder, tenant, { since, baseUrl });
    await createOutboxNotifier(db).send('email', tenant.id, {
      kind: 'digest', to: tenant.handoff.email ?? null, ...(tenant.handoff.emailEnv ? { toEnv: tenant.handoff.emailEnv } : {}), subject: d.subject, text: d.text, markdown: d.markdown, link: d.link,
    });
    console.log(`digest ${tenant.id}: ${d.gaps.length} gap(s) queued to outbox`);
    if (printLink && d.link) console.log(d.link);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
