import { readFileSync } from 'node:fs';
import type { Db } from '../db/client.js';
import type { Tenant } from './types.js';
import { cleanBrand } from './brand.js';

function fail(path: string, why: string): never {
  throw new Error(`Invalid tenant config: ${path} ${why}`);
}

function obj(x: unknown, path: string): Record<string, unknown> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) fail(path, 'must be an object');
  return x as Record<string, unknown>;
}

function str(x: unknown, path: string): string {
  if (typeof x !== 'string' || x.trim() === '') fail(path, 'must be a non-empty string');
  return x;
}

function optStr(x: unknown, path: string): string | undefined {
  return x === undefined ? undefined : str(x, path);
}

function strArray(x: unknown, path: string): string[] {
  if (!Array.isArray(x) || x.some((v) => typeof v !== 'string' || v === '')) fail(path, 'must be an array of non-empty strings');
  return x as string[];
}

function optStrArray(x: unknown, path: string): string[] | undefined {
  return x === undefined ? undefined : strArray(x, path);
}

/** A bare http(s) origin: scheme://host[:port], no path, query, fragment or credentials. */
function originList(x: unknown, path: string): string[] {
  const list = strArray(x, path);
  for (const v of list) {
    let u: URL | undefined;
    try {
      u = new URL(v);
    } catch {
      /* rejected below */
    }
    if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:') || v.toLowerCase().replace(/\/$/, '') !== u.origin)
      fail(path, 'must contain only bare http(s) origins like https://example.com');
  }
  return list;
}

/** Bare hostnames (labels of letters, digits, hyphens), no scheme, port, path or wildcard. */
function domainList(x: unknown, path: string): string[] {
  const list = strArray(x, path);
  for (const v of list)
    if (!/^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i.test(v)) fail(path, 'must contain only bare hostnames like example.com');
  return list;
}

/** Env var name: uppercase letter first, then 2-63 uppercase letters, digits or underscores. */
const ENV_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;

function optEnvName(x: unknown, path: string, example: string): string | undefined {
  if (x === undefined) return undefined;
  if (typeof x !== 'string' || !ENV_NAME.test(x)) fail(path, `must be an env var name like ${example}`);
  return x;
}

function positive(x: unknown, path: string): number {
  if (typeof x !== 'number' || !Number.isFinite(x) || x <= 0) fail(path, 'must be a positive number');
  return x;
}

/** Validate untrusted input into a Tenant. Defaults: gapFixer false, premium false, language 'en', languages false, answerModel 'haiku', imageIngest false; throws on anything missing or invalid. */
export function parseTenant(x: unknown): Tenant {
  const o = obj(x, 'tenant');
  const tier = o.tier;
  if (tier !== 'local' && tier !== 'saas') fail('tier', "must be 'local' or 'saas'");
  const src = obj(o.sources, 'sources');
  const rl = obj(o.rateLimit, 'rateLimit');
  const ho = obj(o.handoff, 'handoff');

  const sources: Tenant['sources'] = {};
  const sitemapUrl = optStr(src.sitemapUrl, 'sources.sitemapUrl');
  const urls = optStrArray(src.urls, 'sources.urls');
  const pdfs = optStrArray(src.pdfs, 'sources.pdfs');
  if (sitemapUrl !== undefined) sources.sitemapUrl = sitemapUrl;
  if (urls !== undefined) sources.urls = urls;
  if (pdfs !== undefined) sources.pdfs = pdfs;

  const handoff: Tenant['handoff'] = {};
  const email = optStr(ho.email, 'handoff.email');
  if (email !== undefined) handoff.email = email;
  const emailEnv = optEnvName(ho.emailEnv, 'handoff.emailEnv', 'DEMO_OWNER_EMAIL');
  const slackWebhookEnv = optEnvName(ho.slackWebhookEnv, 'handoff.slackWebhookEnv', 'SLACK_WEBHOOK_URL');
  if (emailEnv !== undefined) handoff.emailEnv = emailEnv;
  if (slackWebhookEnv !== undefined) handoff.slackWebhookEnv = slackWebhookEnv;

  const tenant: Tenant = {
    id: str(o.id, 'id'),
    name: str(o.name, 'name'),
    tier,
    allowedOrigins: originList(o.allowedOrigins, 'allowedOrigins'),
    allowedLinkDomains: domainList(o.allowedLinkDomains, 'allowedLinkDomains'),
    sources,
    rateLimit: { max: positive(rl.max, 'rateLimit.max'), windowSec: positive(rl.windowSec, 'rateLimit.windowSec') },
    dailySpendCapUsd: positive(o.dailySpendCapUsd, 'dailySpendCapUsd'),
    handoff,
    gapFixer: false,
    language: 'en',
    premium: false,
    languages: false,
    answerModel: 'haiku',
    imageIngest: false,
  };
  if (o.expiresAt !== undefined) {
    const e = str(o.expiresAt, 'expiresAt');
    if (Number.isNaN(Date.parse(e))) fail('expiresAt', 'must be a parseable ISO date');
    tenant.expiresAt = e;
  }
  if (o.viewToken !== undefined) {
    const v = str(o.viewToken, 'viewToken');
    if (!/^[0-9a-f]{32}$/.test(v)) fail('viewToken', 'must be 32 lowercase hex characters');
    tenant.viewToken = v;
  }
  if (o.gapFixer !== undefined) {
    if (typeof o.gapFixer !== 'boolean') fail('gapFixer', 'must be a boolean');
    tenant.gapFixer = o.gapFixer;
  }
  if (o.language !== undefined) {
    if (typeof o.language !== 'string' || !/^[a-z]{2}$/.test(o.language)) fail('language', 'must be a two-letter lowercase code like en');
    tenant.language = o.language;
  }
  if (o.languages !== undefined) {
    if (typeof o.languages !== 'boolean') fail('languages', 'must be a boolean');
    tenant.languages = o.languages;
  }
  if (o.answerModel !== undefined) {
    if (o.answerModel !== 'haiku' && o.answerModel !== 'sonnet') fail('answerModel', "must be 'haiku' or 'sonnet'");
    tenant.answerModel = o.answerModel;
  }
  if (o.imageIngest !== undefined) {
    if (typeof o.imageIngest !== 'boolean') fail('imageIngest', 'must be a boolean');
    tenant.imageIngest = o.imageIngest;
  }
  if (o.messageRetentionDays !== undefined) {
    const d = o.messageRetentionDays;
    if (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 3650) fail('messageRetentionDays', 'must be a whole number of days from 1 to 3650');
    tenant.messageRetentionDays = d;
  }
  if (o.brand !== undefined) {
    // Untrusted (read from a site): invalid fields are dropped, never stored.
    const b = cleanBrand(o.brand);
    if (Object.keys(b).length) tenant.brand = b;
  }
  if (o.premium !== undefined) {
    if (typeof o.premium !== 'boolean') fail('premium', 'must be a boolean');
    tenant.premium = o.premium;
  }
  if (tenant.premium !== true) {
    if (tenant.languages === true) fail('languages', 'requires premium: true');
    if (tenant.answerModel === 'sonnet') fail('answerModel', "'sonnet' requires premium: true");
    if (tenant.imageIngest === true) fail('imageIngest', 'requires premium: true');
  }
  return tenant;
}

/**
 * Read and validate a tenants file: `path`, else the `TENANTS_FILE` env var (both relative to the cwd),
 * else the repo's `config/tenants.json`. Accepts an array or `{ tenants: [...] }`.
 */
export function loadTenantsFile(path?: string): Tenant[] {
  const file = path ?? process.env.TENANTS_FILE ?? new URL('../../config/tenants.json', import.meta.url);
  const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  return (Array.isArray(raw) ? raw : (obj(raw, 'tenants file').tenants as unknown[] | undefined) ?? fail('tenants', 'must be an array')).map(parseTenant);
}

/** Upsert tenants. Config is stored as jsonb; expiresAt is also mirrored to the expires_at column. */
export async function seedTenants(db: Db, tenants: Tenant[]): Promise<void> {
  for (const t of tenants) {
    const valid = parseTenant(t);
    await db.query(
      `insert into tenants(id, config, expires_at) values ($1, $2::jsonb, $3)
       on conflict (id) do update set config = excluded.config, expires_at = excluded.expires_at`,
      [valid.id, JSON.stringify(valid), valid.expiresAt ?? null],
    );
  }
}

/** Returns the tenant, or null if it is missing or its expires_at is not after `now`. */
export async function getTenant(db: Db, id: string, now: Date = new Date()): Promise<Tenant | null> {
  const { rows } = await db.query<{ config: unknown; expired: boolean }>(
    `select config, (expires_at is not null and expires_at <= $2::timestamptz) as expired from tenants where id = $1`,
    [id, now.toISOString()],
  );
  const row = rows[0];
  if (!row || row.expired) return null;
  return parseTenant(row.config);
}
