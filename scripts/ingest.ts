import { mkdirSync, readFileSync } from 'node:fs';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder, type Embedder } from '../src/ai/embedder.js';
import { createAnthropicLlm, type Llm } from '../src/ai/llm.js';
import { createDemoFakeLlm } from '../src/ai/demoLlm.js';
import { createBudgetedVoyageEmbedder } from '../src/ai/budgetedEmbedder.js';
import { voyageBudgetUsd, voyageUsageLine } from '../src/security/providerBudget.js';
import { ingestTenant } from '../src/ingest/tenant.js';
import { parseTenant, seedTenants } from '../src/tenants/store.js';

async function spentUsd(db: Db, tenantId: string): Promise<number> {
  const r = await db.query<{ c: string | number | null }>('select sum(cost_usd) as c from usage where tenant_id = $1', [tenantId]);
  return Number(r.rows[0]?.c ?? 0);
}

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function main() {
  const tenantId = process.argv[2];
  if (!tenantId) die('Usage: npm run ingest -- <tenantId>');

  mkdirSync('./data', { recursive: true });
  const db = await openDb('./data/pg');
  const budgetUsd = voyageBudgetUsd();
  const dim = Number(process.env.EMBED_DIM ?? 1024);
  let embedder: Embedder;
  let llm: Llm;
  if (process.env.DEMO_FAKE_AI === '1') {
    embedder = createFakeEmbedder(dim);
    llm = createDemoFakeLlm();
  } else {
    const apiKey = process.env.VOYAGE_API_KEY;
    if (!apiKey) die('VOYAGE_API_KEY is not set (or set DEMO_FAKE_AI=1 for the offline embedder)');
    embedder = createBudgetedVoyageEmbedder({ db, apiKey, model: process.env.VOYAGE_MODEL ?? 'voyage-3.5-lite', dim, budgetUsd });
    const anthropicKey = process.env.CHATBOT_ANTHROPIC_API_KEY;
    if (!anthropicKey) die('CHATBOT_ANTHROPIC_API_KEY is not set (page-aware suggestions need it; or set DEMO_FAKE_AI=1)');
    llm = createAnthropicLlm(anthropicKey);
  }

  try {
    const raw = JSON.parse(readFileSync(new URL('../config/tenants.json', import.meta.url), 'utf8')) as unknown;
    await seedTenants(db, (Array.isArray(raw) ? raw : (raw as { tenants: unknown[] }).tenants).map(parseTenant));
    const spentBefore = await spentUsd(db, tenantId);
    const r = await ingestTenant(db, embedder, tenantId, llm);
    console.log(`ingest ${r.tenantId}: added ${r.added}, unchanged ${r.unchanged}, removed ${r.removed}`);
    if (r.suggestions) {
      const s = r.suggestions;
      const cost = (await spentUsd(db, tenantId)) - spentBefore;
      console.log(
        `suggestions ${r.tenantId}: generated ${s.generated} pages, kept ${s.kept} questions, unchanged ${s.skippedUnchanged}, over budget ${s.skippedBudget}, cost $${cost.toFixed(5)}`,
      );
    }
    if (process.env.DEMO_FAKE_AI !== '1') console.log(await voyageUsageLine(db, budgetUsd));
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
