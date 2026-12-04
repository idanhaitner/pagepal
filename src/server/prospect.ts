import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import { discoverUrls, fetchDoc, MAX_PAGES_PROSPECT, type Doc } from '../ingest/crawl.js';
import { ingestDocs } from '../ingest/ingest.js';
import { assertPublicUrl, defaultResolver, guardedFetch, type Resolver } from '../security/ssrf.js';
import { seedTenants } from '../tenants/store.js';
import type { Tenant } from '../tenants/types.js';

export const PROSPECT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PROSPECT_BASE = 'http://localhost:8787';

export type ProspectDeps = {
  db: Db;
  embedder: Embedder;
  fetchFn?: typeof fetch;
  resolver?: Resolver;
  now?: () => Date;
};

const slug = (host: string) => host.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'site';

/**
 * Create a private, expiring demo tenant for a prospect's site, ingest up to MAX_PAGES_PROSPECT pages
 * (robots respected, same-origin only, every fetch SSRF-guarded) and return the private URL.
 * The prospect's name/URL lives only in the database (data/ is gitignored), never in the repo.
 */
export async function createProspectDemo(rawUrl: string, deps: ProspectDeps): Promise<{ url: string; tenantId: string; pages: number }> {
  const resolver = deps.resolver ?? defaultResolver;
  let start: URL;
  try {
    start = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }
  if (isIP(start.hostname.replace(/^\[|\]$/g, ''))) throw new Error('A prospect demo needs a hostname, not an IP address');
  await assertPublicUrl(start.href, resolver); // also rejects non-http(s)
  const host = start.hostname.toLowerCase().replace(/\.$/, '');
  const fetchFn = guardedFetch(deps.fetchFn ?? fetch, resolver);
  const now = (deps.now ?? (() => new Date()))();

  let found: string[] = [];
  try {
    found = await discoverUrls({ sitemapUrl: `${start.origin}/sitemap.xml`, urls: [start.href] }, { maxPages: MAX_PAGES_PROSPECT, fetchFn });
  } catch {
    found = await discoverUrls({ urls: [start.href] }, { maxPages: MAX_PAGES_PROSPECT, fetchFn });
  }
  const docs: Doc[] = [];
  for (const u of found.slice(0, MAX_PAGES_PROSPECT)) {
    try {
      docs.push(await fetchDoc(u, fetchFn));
    } catch (err) {
      console.error(`skip page: ${err instanceof Error ? err.name : 'error'}`);
    }
  }
  if (docs.length === 0) throw new Error('No pages could be fetched (blocked by robots.txt, errors, or a non-public address)');

  const tenantId = `p-${slug(host)}-${randomBytes(3).toString('hex')}`;
  const viewToken = randomBytes(16).toString('hex');
  const tenant: Tenant = {
    id: tenantId,
    name: `Prospect demo for ${host}`,
    tier: 'local',
    allowedOrigins: [PROSPECT_BASE],
    allowedLinkDomains: [host],
    sources: { urls: [start.href] },
    rateLimit: { max: 20, windowSec: 600 },
    dailySpendCapUsd: 0.5,
    handoff: {},
    expiresAt: new Date(now.getTime() + PROSPECT_TTL_MS).toISOString(),
    viewToken,
    gapFixer: true,
    languages: true,
  };
  await seedTenants(deps.db, [tenant]);
  await ingestDocs(deps.db, deps.embedder, tenantId, docs);
  return { url: `${PROSPECT_BASE}/p/${tenantId}?t=${viewToken}`, tenantId, pages: docs.length };
}
