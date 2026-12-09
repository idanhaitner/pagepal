export type Tier = 'local' | 'saas';

export type Tenant = {
  id: string;
  name: string;
  tier: Tier;
  allowedOrigins: string[];
  allowedLinkDomains: string[];
  sources: { sitemapUrl?: string; urls?: string[]; pdfs?: string[] };
  rateLimit: { max: number; windowSec: number };
  dailySpendCapUsd: number;
  /** `emailEnv` / `slackWebhookEnv` name env vars (SSM in prod) holding the address / webhook URL, so neither lives in the repo. */
  handoff: { email?: string; emailEnv?: string; slackWebhookEnv?: string };
  expiresAt?: string;
  /** Prospect demos only: secret required (as ?t=) to view the private demo page. */
  viewToken?: string;
  /** Owner gap-fixer page on/off. parseTenant fills false. */
  gapFixer?: boolean;
  /** Premium plan: required for `languages: true`, `answerModel: 'sonnet'` and `imageIngest: true`. parseTenant fills false. */
  premium?: boolean;
  /** Two-letter lowercase language code. parseTenant fills 'en'. */
  language?: string;
  /** Premium: answer in the visitor's language. Off: always reply in `language`. parseTenant fills false. */
  languages?: boolean;
  /** Premium answer model. parseTenant fills 'haiku'. */
  answerModel?: 'haiku' | 'sonnet';
  /** Premium: read images on ingest with Claude vision. parseTenant fills false. */
  imageIngest?: boolean;
  /** Days a chat message (question, answer, sources) is kept before purge deletes it. Default DEFAULT_MESSAGE_RETENTION_DAYS. */
  messageRetentionDays?: number;
  /** Site look read at crawl time (prospect demos), every field validated; see src/ingest/brand.ts. */
  brand?: TenantBrand;
};

/** Chat messages are purged after this many days unless the tenant sets `messageRetentionDays`. */
export const DEFAULT_MESSAGE_RETENTION_DAYS = 365;

export type TenantBrand = {
  accent?: string;
  font?: string;
  headingFont?: string;
  fontFromGoogle?: boolean;
  headingFontFromGoogle?: boolean;
  fontGeneric?: 'sans' | 'serif' | 'mono';
  /** A logo is stored in brand_logos and served at /p/:id/logo. */
  hasLogo?: boolean;
};

export type Features = {
  docsIngest: boolean;
  slackHandoff: boolean;
  digest: boolean;
  evalReport: boolean;
  attackReport: boolean;
};

/** Tier feature flags. The security baseline is the same for both tiers; only extras differ. */
export function features(tier: Tier): Features {
  const on = tier === 'saas';
  return { docsIngest: on, slackHandoff: on, digest: true, evalReport: on, attackReport: on };
}
