import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import { getTenant } from '../tenants/store.js';
import { discoverUrls, fetchDoc, MAX_PAGES_TENANT, type Doc } from './crawl.js';
import { ingestDocs, type IngestResult } from './ingest.js';
import type { Llm } from '../ai/llm.js';
import { generateSuggestions, type SuggestResult } from '../suggest/generate.js';

export async function countChunks(db: Db, tenantId: string): Promise<number> {
  const r = await db.query<{ n: number | string }>('select count(*)::int as n from chunks where tenant_id = $1', [tenantId]);
  return Number(r.rows[0]?.n ?? 0);
}

/**
 * Crawl a tenant's configured sources and ingest them into `db`. Throws for an unknown or expired tenant.
 * With `llm`, page-aware suggested questions are generated after the ingest succeeds.
 */
export async function ingestTenant(
  db: Db,
  embedder: Embedder,
  tenantId: string,
  llm?: Llm,
): Promise<IngestResult & { tenantId: string; suggestions?: SuggestResult }> {
  const tenant = await getTenant(db, tenantId);
  if (!tenant) throw new Error(`Unknown or expired tenant: ${tenantId}`);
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
      // Name only, like crawlSite: messages can carry URLs, and this also runs in the Lambda jobs (names and counts only).
      console.error(`skip page: ${err instanceof Error ? err.name : 'error'}`);
    }
  }
  const r = await ingestDocs(db, embedder, tenant.id, docs);
  const suggestions = llm ? await generateSuggestions({ db, embedder, llm }, tenant, docs) : undefined;
  return { tenantId: tenant.id, ...r, ...(suggestions ? { suggestions } : {}) };
}
