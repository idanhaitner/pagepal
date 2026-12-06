import { mkdirSync } from 'node:fs';
import { openDb } from '../src/db/client.js';
import { createFakeEmbedder, type Embedder } from '../src/ai/embedder.js';
import { createBudgetedVoyageEmbedder } from '../src/ai/budgetedEmbedder.js';
import { voyageBudgetUsd } from '../src/security/providerBudget.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { digestTenant } from '../src/lambda/jobs.js';
import { getTenant, loadTenantsFile, seedTenants } from '../src/tenants/store.js';

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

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
    await seedTenants(db, loadTenantsFile());
    const tenant = await getTenant(db, tenantId);
    if (!tenant) die(`Unknown or expired tenant: ${tenantId}`);
    const baseUrl = process.env.PUBLIC_BASE_URL || 'http://localhost:8787';
    const r = await digestTenant({ db, embedder, notifier: createOutboxNotifier(db) }, tenant, { days, baseUrl });
    if (r.status === 'budget') {
      console.error('Embedding budget for this month is used up, so the digest was not built. Raise VOYAGE_MONTHLY_BUDGET_USD or try again next month.');
      process.exitCode = 2;
      return;
    }
    if (r.topicsError) console.error(`topics ${tenant.id}: skipped (${r.topicsError}); digest continues`);
    if (r.topicsPartial) console.log(`topics ${tenant.id}: backfill is partial (capped at 10 batches); the rest continues next digest`);
    console.log(`digest ${tenant.id}: ${r.gaps} gap(s) queued to outbox`);
    if (printLink && r.link) console.log(r.link);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
