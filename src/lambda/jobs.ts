import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import type { Llm } from '../ai/llm.js';
import { UpstreamError } from '../ai/errors.js';
import { applySchema as applyPgSchema } from '../db/pg.js';
import { updateGaps } from '../gaps/cluster.js';
import { buildGapDigest } from '../gaps/digest.js';
import { createOwnerLink, OWNER_LINK_DAYS } from '../gaps/ownerLinks.js';
import { ingestTenant } from '../ingest/tenant.js';
import type { ImageIngestStats } from '../ingest/images.js';
import { TOPIC_BATCH, updateTopics } from '../insights/topics.js';
import type { Notifier } from '../notify/notifier.js';
import { purgeExpired, type PurgeCounts } from '../notify/purge.js';
import type { Resolver } from '../security/ssrf.js';
import { createProspectDemo } from '../server/prospect.js';
import { getTenant, loadTenantsFile, seedTenants } from '../tenants/store.js';
import type { Tenant } from '../tenants/types.js';

export type JobEvent =
  | { job: 'migrate' }
  | { job: 'ingest' | 'resync'; tenantId?: string }
  | { job: 'ownerlink'; tenantId: string }
  | { job: 'digest' | 'purge' }
  | { job: 'prospect'; url: string };

export type JobDeps = {
  db: Db;
  embedder: Embedder;
  llm: Llm;
  notifier: Notifier;
  /** Absolute path of the tenants file (prod: `<bundle root>/config/tenants.prod.json`). */
  tenantsFile: string;
  /** PUBLIC_BASE_URL: owner links in digests and the prospect link. */
  publicBaseUrl: string;
  now?: () => Date;
  /** Default: the Postgres `applySchema` (schema.sql beside the module, or beside index.mjs when bundled). */
  applySchema?: (db: Db) => Promise<void>;
  /** Prospect crawl overrides (tests). The crawl is always SSRF-guarded. */
  prospect?: { fetchFn?: typeof fetch; resolver?: Resolver };
  /** One-line logs: error names and counts only. */
  log?: (line: string) => void;
};

/** Error with a fixed name; its message is the name unless a safe, fixed text is given. */
export class JobError extends Error {
  constructor(name: string, message: string = name) {
    super(message);
    this.name = name;
  }
}

const errKind = (e: unknown) => (e instanceof UpstreamError ? `upstream ${e.status}` : e instanceof Error ? e.name : 'unknown');

// ---------------------------------------------------------------- shared with the CLIs

export type IngestCounts = { tenantId: string; added: number; unchanged: number; removed: number; suggestions?: { generated: number; kept: number; skippedUnchanged: number; skippedBudget: number; costUsd: number }; images?: ImageIngestStats };

async function spentUsd(db: Db, tenantId: string): Promise<number> {
  const r = await db.query<{ c: string | number | null }>('select sum(cost_usd) as c from usage where tenant_id = $1', [tenantId]);
  return Number(r.rows[0]?.c ?? 0);
}

/** Crawl and ingest one tenant (scripts/ingest.ts and the ingest/resync jobs). Counts only. */
export async function ingestOne(db: Db, embedder: Embedder, tenantId: string, llm?: Llm): Promise<IngestCounts> {
  const before = await spentUsd(db, tenantId);
  const r = await ingestTenant(db, embedder, tenantId, llm);
  const out: IngestCounts = { tenantId: r.tenantId, added: r.added, unchanged: r.unchanged, removed: r.removed };
  if (r.suggestions) {
    const s = r.suggestions;
    out.suggestions = {
      generated: s.generated,
      kept: s.kept,
      skippedUnchanged: s.skippedUnchanged,
      skippedBudget: s.skippedBudget,
      costUsd: (await spentUsd(db, tenantId)) - before,
    };
  }
  if (r.images) out.images = r.images;
  return out;
}

const MAX_TOPIC_CALLS = 10;

export type DigestResult =
  | { tenantId: string; status: 'budget' }
  | { tenantId: string; status: 'queued'; gaps: number; topicsPartial: boolean; topicsError?: string; link: string | null };

/**
 * Cluster gaps, refresh topics, build the weekly digest and send it by email through `notifier`
 * (scripts/digest.ts and the digest job). `link` is the owner's private link: the CLI may print it,
 * the job never returns or logs it.
 */
export async function digestTenant(
  deps: { db: Db; embedder: Embedder; notifier: Notifier },
  tenant: Tenant,
  opts: { days: number; baseUrl: string; now?: Date },
): Promise<DigestResult> {
  const { db, embedder } = deps;
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - opts.days * 86_400_000);
  try {
    await updateGaps(db, embedder, tenant.id, since);
  } catch (e) {
    if (e instanceof UpstreamError && e.status === 402) return { tenantId: tenant.id, status: 'budget' };
    throw e;
  }
  // Topics never block the digest: a failure (budget included) is reported by kind only, no visitor text.
  let topicsPartial = false;
  let topicsError: string | undefined;
  try {
    const topicsSince = new Date(now.getTime() - 90 * 86_400_000);
    let calls = 0;
    let full = false;
    do {
      const r = await updateTopics(db, embedder, tenant.id, topicsSince);
      calls++;
      full = r.assigned >= TOPIC_BATCH;
    } while (full && calls < MAX_TOPIC_CALLS);
    topicsPartial = full;
  } catch (e) {
    topicsError = errKind(e);
  }
  const d = await buildGapDigest(db, embedder, tenant, { since, baseUrl: opts.baseUrl, now });
  await deps.notifier.send('email', tenant.id, {
    kind: 'digest',
    to: tenant.handoff.email ?? null,
    ...(tenant.handoff.emailEnv ? { toEnv: tenant.handoff.emailEnv } : {}),
    subject: d.subject,
    text: d.text,
    markdown: d.markdown,
    link: d.link,
    gaps: d.gaps.slice(0, 50).map((g) => ({ label: g.label, count: g.count, wordings: g.wordings })),
  });
  return { tenantId: tenant.id, status: 'queued', gaps: d.gaps.length, topicsPartial, ...(topicsError ? { topicsError } : {}), link: d.link };
}

/**
 * Make a fresh owner link on demand and email it to the tenant's handoff recipient (the ownerlink job).
 * The link goes only into the email; the result holds the expiry, never the link.
 */
export async function sendOwnerLink(
  deps: { db: Db; notifier: Notifier },
  tenant: Tenant,
  opts: { baseUrl: string; now?: Date },
): Promise<{ tenantId: string; status: 'queued'; expiresAt: string }> {
  if (tenant.gapFixer !== true) throw new JobError('GapFixerOff');
  if (!tenant.handoff.email && !tenant.handoff.emailEnv) throw new JobError('NoRecipient');
  const { token, expiresAt } = await createOwnerLink(deps.db, tenant.id, opts.now ?? new Date());
  const link = `${opts.baseUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(tenant.id)}?t=${token}`;
  await deps.notifier.send('email', tenant.id, {
    kind: 'ownerlink',
    to: tenant.handoff.email ?? null,
    ...(tenant.handoff.emailEnv ? { toEnv: tenant.handoff.emailEnv } : {}),
    text: `Here is your private link to answer the questions your bot could not (valid ${OWNER_LINK_DAYS} days):\n${link}\n`,
    link,
  });
  return { tenantId: tenant.id, status: 'queued', expiresAt: expiresAt.toISOString() };
}

/** scripts/purge.ts and the purge job. */
export function runPurge(db: Db, now: Date = new Date()): Promise<PurgeCounts> {
  return purgeExpired(db, now);
}

// ---------------------------------------------------------------- job router

const JOBS = new Set(['migrate', 'ingest', 'resync', 'digest', 'purge', 'prospect', 'ownerlink']);
const TENANT_ID = /^[a-z0-9-]{1,80}$/;

/** Validate an untrusted invoke payload. Throws UnknownJob / BadJobInput (fixed messages, no input echoed). */
export function parseJobEvent(e: unknown): JobEvent {
  if (typeof e !== 'object' || e === null) throw new JobError('UnknownJob');
  const o = e as Record<string, unknown>;
  if (typeof o.job !== 'string' || !JOBS.has(o.job)) throw new JobError('UnknownJob');
  if (o.job === 'prospect') {
    if (typeof o.url !== 'string' || o.url.length > 2048) throw new JobError('BadJobInput', 'prospect needs a url');
    return { job: 'prospect', url: o.url };
  }
  if (o.job === 'ownerlink') {
    if (typeof o.tenantId !== 'string' || !TENANT_ID.test(o.tenantId)) throw new JobError('BadJobInput', 'tenantId must be a tenant id');
    return { job: 'ownerlink', tenantId: o.tenantId };
  }
  if (o.job === 'ingest' || o.job === 'resync') {
    if (o.tenantId !== undefined && (typeof o.tenantId !== 'string' || !TENANT_ID.test(o.tenantId))) throw new JobError('BadJobInput', 'tenantId must be a tenant id');
    return o.tenantId === undefined ? { job: o.job } : { job: o.job, tenantId: o.tenantId };
  }
  return { job: o.job as 'migrate' | 'digest' | 'purge' };
}

/** Load the tenants file and upsert it, so the database follows the deployed config. */
async function seedFromFile(deps: JobDeps): Promise<Tenant[]> {
  const tenants = loadTenantsFile(deps.tenantsFile);
  await seedTenants(deps.db, tenants);
  return tenants;
}

/**
 * Run one scheduled or manual job. Results hold counts and ids only (no emails, questions, page text
 * or token links), except `prospect`, whose purpose is to hand back its private link: the caller may
 * return it but must never log it.
 */
export async function runJob(event: JobEvent, deps: JobDeps): Promise<Record<string, unknown>> {
  const e = parseJobEvent(event);
  const now = () => deps.now?.() ?? new Date();
  const log = deps.log ?? ((line: string) => console.log(line));

  switch (e.job) {
    case 'migrate': {
      await (deps.applySchema ?? applyPgSchema)(deps.db);
      const tenants = await seedFromFile(deps);
      return { job: 'migrate', schema: 'applied', tenants: tenants.map((t) => t.id) };
    }
    case 'ingest':
    case 'resync': {
      const all = await seedFromFile(deps);
      let chosen = e.job === 'resync' ? all.filter((t) => t.tier === 'saas') : all;
      if (e.tenantId) {
        chosen = chosen.filter((t) => t.id === e.tenantId);
        if (e.job === 'ingest' && chosen.length === 0) throw new JobError('UnknownTenant');
      }
      const results: Record<string, unknown>[] = [];
      let failed = 0;
      for (const t of chosen) {
        try {
          results.push(await ingestOne(deps.db, deps.embedder, t.id, deps.llm));
        } catch (err) {
          failed++;
          log(`${e.job} ${t.id}: failed (${errKind(err)})`);
          results.push({ tenantId: t.id, error: errKind(err) });
        }
      }
      return { job: e.job, tenants: results, failed };
    }
    case 'digest': {
      const all = await seedFromFile(deps);
      const results: Record<string, unknown>[] = [];
      let failed = 0;
      for (const listed of all) {
        const tenant = await getTenant(deps.db, listed.id, now());
        if (!tenant) continue;
        try {
          const r = await digestTenant(deps, tenant, { days: 7, baseUrl: deps.publicBaseUrl, now: now() });
          if (r.status === 'budget') {
            log(`digest ${tenant.id}: skipped (embedding budget used up)`);
            results.push({ tenantId: tenant.id, status: 'budget' });
          } else {
            if (r.topicsError) log(`topics ${tenant.id}: skipped (${r.topicsError}); digest continues`);
            if (r.topicsPartial) log(`topics ${tenant.id}: backfill is partial; the rest continues next digest`);
            // The owner link carries a token: never in the result or the log.
            results.push({ tenantId: tenant.id, status: 'queued', gaps: r.gaps, topicsPartial: r.topicsPartial, ...(r.topicsError ? { topicsError: r.topicsError } : {}) });
          }
        } catch (err) {
          failed++;
          log(`digest ${tenant.id}: failed (${errKind(err)})`);
          results.push({ tenantId: tenant.id, error: errKind(err) });
        }
      }
      return { job: 'digest', tenants: results, failed };
    }
    case 'ownerlink': {
      await seedFromFile(deps);
      const tenant = await getTenant(deps.db, e.tenantId, now());
      if (!tenant) throw new JobError('UnknownTenant');
      // The link carries a token: it goes only into the email, never the result or the log.
      return { job: 'ownerlink', ...(await sendOwnerLink(deps, tenant, { baseUrl: deps.publicBaseUrl, now: now() })) };
    }
    case 'purge':
      return { job: 'purge', ...(await runPurge(deps.db, now())) };
    case 'prospect': {
      const r = await createProspectDemo(e.url, {
        db: deps.db,
        embedder: deps.embedder,
        llm: deps.llm,
        publicBaseUrl: deps.publicBaseUrl,
        now,
        ...(deps.prospect?.fetchFn ? { fetchFn: deps.prospect.fetchFn } : {}),
        ...(deps.prospect?.resolver ? { resolver: deps.prospect.resolver } : {}),
      });
      return { job: 'prospect', tenantId: r.tenantId, pages: r.pages, url: r.url };
    }
  }
}
