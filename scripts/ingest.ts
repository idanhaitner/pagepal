import { mkdirSync, readFileSync } from 'node:fs';
import { openDb } from '../src/db/client.js';
import { createFakeEmbedder, type Embedder } from '../src/ai/embedder.js';
import { createBudgetedVoyageEmbedder } from '../src/ai/budgetedEmbedder.js';
import { voyageBudgetUsd, voyageUsageLine } from '../src/security/providerBudget.js';
import { discoverUrls, fetchDoc, MAX_PAGES_TENANT, type Doc } from '../src/ingest/crawl.js';
import { ingestDocs } from '../src/ingest/ingest.js';
import { getTenant, parseTenant, seedTenants } from '../src/tenants/store.js';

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
  if (process.env.DEMO_FAKE_AI === '1') {
    embedder = createFakeEmbedder(dim);
  } else {
    const apiKey = process.env.VOYAGE_API_KEY;
    if (!apiKey) die('VOYAGE_API_KEY is not set (or set DEMO_FAKE_AI=1 for the offline embedder)');
    embedder = createBudgetedVoyageEmbedder({ db, apiKey, model: process.env.VOYAGE_MODEL ?? 'voyage-3.5-lite', dim, budgetUsd });
  }

  try {
    const raw = JSON.parse(readFileSync(new URL('../config/tenants.json', import.meta.url), 'utf8')) as unknown;
    await seedTenants(db, (Array.isArray(raw) ? raw : (raw as { tenants: unknown[] }).tenants).map(parseTenant));
    const tenant = await getTenant(db, tenantId);
    if (!tenant) die(`Unknown or expired tenant: ${tenantId}`);

    const { sitemapUrl, urls = [], pdfs = [] } = tenant.sources;
    const found = await discoverUrls(
      { ...(sitemapUrl ? { sitemapUrl } : {}), urls: [...urls, ...pdfs] },
      { maxPages: MAX_PAGES_TENANT },
    );
    const docs: Doc[] = [];
    for (const url of found) {
      try {
        docs.push(await fetchDoc(url));
      } catch (err) {
        console.error(`skip ${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const r = await ingestDocs(db, embedder, tenant.id, docs);
    console.log(`ingest ${tenant.id}: added ${r.added}, unchanged ${r.unchanged}, removed ${r.removed}`);
    if (process.env.DEMO_FAKE_AI !== '1') console.log(await voyageUsageLine(db, budgetUsd));
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
