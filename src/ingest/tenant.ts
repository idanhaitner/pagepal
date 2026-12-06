import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import { getTenant } from '../tenants/store.js';
import { discoverUrls, fetchDoc, fetchDocWithMedia, MAX_PAGES_TENANT, type Doc } from './crawl.js';
import { extractImageDocs, type ImageIngestStats } from './images.js';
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
 * With `llm` and `tenant.imageIngest`, images and scanned PDFs are read with Claude vision and ingested with the pages.
 */
export async function ingestTenant(
  db: Db,
  embedder: Embedder,
  tenantId: string,
  llm?: Llm,
): Promise<IngestResult & { tenantId: string; suggestions?: SuggestResult; images?: ImageIngestStats }> {
  const tenant = await getTenant(db, tenantId);
  if (!tenant) throw new Error(`Unknown or expired tenant: ${tenantId}`);
  const { sitemapUrl, urls = [], pdfs = [] } = tenant.sources;
  const found = await discoverUrls(
    { ...(sitemapUrl ? { sitemapUrl } : {}), urls: [...urls, ...pdfs] },
    { maxPages: MAX_PAGES_TENANT },
  );
  const imageLlm = tenant.imageIngest === true ? llm : undefined;
  if (tenant.imageIngest === true && !llm) console.warn('image ingest skipped: no LLM configured');
  const docs: Doc[] = [];
  const media: Parameters<typeof extractImageDocs>[2] = { candidates: [], scannedPdfs: [] };
  for (const url of found) {
    try {
      if (!imageLlm) {
        docs.push(await fetchDoc(url));
        continue;
      }
      const { doc, images, scannedPdf } = await fetchDocWithMedia(url);
      docs.push(doc);
      for (const image of images) media.candidates.push({ pageUrl: url, pageTitle: doc.title, image });
      if (scannedPdf) media.scannedPdfs.push({ url, title: doc.title, bytes: scannedPdf });
    } catch (err) {
      // Name only, like crawlSite: messages can carry URLs, and this also runs in the Lambda jobs (names and counts only).
      console.error(`skip page: ${err instanceof Error ? err.name : 'error'}`);
    }
  }
  let images: ImageIngestStats | undefined;
  let imageFailed = false;
  if (imageLlm) {
    try {
      const out = await extractImageDocs({ db, llm: imageLlm }, tenant, media);
      docs.push(...out.docs);
      images = out.stats;
      console.log(`image ingest: ${Object.entries(images).map(([k, v]) => `${k}=${v}`).join(' ')}`);
    } catch (err) {
      // Never fail the page ingest for the image step; name only, as above.
      console.error(`skip images: ${err instanceof Error ? err.name : 'error'}`);
      imageFailed = true;
    }
  }
  // A failed image step returns no image docs; keep stale chunks this run (stale pages too) so paid-for image text survives. The next clean run prunes.
  const r = await ingestDocs(db, embedder, tenant.id, docs, { keepStale: imageFailed });
  const suggestions = llm ? await generateSuggestions({ db, embedder, llm }, tenant, docs) : undefined;
  return { tenantId: tenant.id, ...r, ...(suggestions ? { suggestions } : {}), ...(images ? { images } : {}) };
}
