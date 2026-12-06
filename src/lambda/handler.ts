import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import type { APIGatewayProxyEventV2, Context as LambdaCtx } from 'aws-lambda';
import { SSMClient } from '@aws-sdk/client-ssm';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { Hono, type Context } from 'hono';
import { handle } from 'hono/aws-lambda';
import type { Db } from '../db/client.js';
import { openPgDb } from '../db/pg.js';
import type { Embedder } from '../ai/embedder.js';
import type { Llm } from '../ai/llm.js';
import { createAnthropicLlm } from '../ai/llm.js';
import { createBudgetedVoyageEmbedder } from '../ai/budgetedEmbedder.js';
import { loadSecrets, SecretsError } from '../config/secrets.js';
import { createLiveNotifier, sesSender, slackPoster, type PostSlack } from '../notify/live.js';
import { isAllowedOrigin } from '../security/origin.js';
import { voyageBudgetUsd } from '../security/providerBudget.js';
import type { Resolver } from '../security/ssrf.js';
import { createApp, UNAVAILABLE } from '../server/app.js';
import { loadTenantsFile } from '../tenants/store.js';
import type { Tenant } from '../tenants/types.js';
import { JobError, parseJobEvent, runJob, type JobDeps, type JobEvent } from './jobs.js';

export type { JobEvent } from './jobs.js';

/** Secrets the function cannot start without (SSM `/ssb/<NAME>`). `SLACK_WEBHOOK_PAGESTACK` is optional. */
export const REQUIRED_SECRETS = ['CHATBOT_ANTHROPIC_API_KEY', 'VOYAGE_API_KEY', 'DATABASE_URL', 'VISITOR_HASH_SECRET', 'DEMO_OWNER_EMAIL'];
/** Non-secret Lambda env the function cannot start without. */
const REQUIRED_ENV = ['PUBLIC_BASE_URL', 'SES_FROM'];

class ConfigError extends Error {
  override name = 'ConfigError';
}

export type HandlerOptions = {
  /** Non-secret config. Default `process.env`. */
  env?: Record<string, string | undefined>;
  ssm?: Pick<SSMClient, 'send'>;
  ses?: Pick<SESv2Client, 'send'>;
  postSlack?: PostSlack;
  /** Default `openPgDb`. */
  openDb?: (url: string) => Promise<Db>;
  /** Default: budgeted Voyage embedder and the Anthropic LLM. Tests pass fakes. */
  makeAi?: (db: Db, secrets: Record<string, string>, env: Record<string, string | undefined>) => { embedder: Embedder; llm: Llm };
  /** Bundle root holding config/, dist/, demo-sites/. Default `LAMBDA_TASK_ROOT`, else the cwd. */
  root?: string;
  now?: () => Date;
  applySchema?: JobDeps['applySchema'];
  prospect?: { fetchFn?: typeof fetch; resolver?: Resolver };
  /** One-line logs: error names and counts only. Default console.error. */
  log?: (line: string) => void;
};

type Runtime = { app: Hono; jobDeps: JobDeps };
type LambdaEnv = { requestContext?: { http?: { sourceIp?: string } } };

/** API Gateway's view of the caller. X-Forwarded-For is client-controlled and never read. */
export function sourceIp(c: Context): string {
  return (c.env as LambdaEnv | undefined)?.requestContext?.http?.sourceIp || 'unknown';
}

const defaultAi: NonNullable<HandlerOptions['makeAi']> = (db, secrets, env) => ({
  embedder: createBudgetedVoyageEmbedder({
    db,
    apiKey: secrets.VOYAGE_API_KEY!,
    model: env.VOYAGE_MODEL ?? 'voyage-3.5-lite',
    dim: Number(env.EMBED_DIM ?? 1024),
    budgetUsd: voyageBudgetUsd(),
  }),
  llm: createAnthropicLlm(secrets.CHATBOT_ANTHROPIC_API_KEY!),
});

/** Name (and a pg/node error code) only: never the message, which may hold a host, URL or value. */
function initFailure(e: unknown): string {
  if (e instanceof SecretsError || e instanceof ConfigError) return `${e.name}: ${e.message}`;
  const name = e instanceof Error && e.name ? e.name : 'UnknownError';
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{2,32}$/.test(code) ? `${name} ${code}` : name;
}

/** Messages that are fixed text with no input echoed, safe to hand back to the invoker. */
const SAFE_JOB_MESSAGE = /^(Blocked: [a-z -]+|Invalid URL|Invalid start URL|A prospect demo needs a hostname, not an IP address|No pages could be fetched \([a-z .,-]+\)|prospect needs a url|tenantId must be a tenant id)$/;

/**
 * Build the Lambda entry point. Dependencies are built lazily on the first event and kept for the
 * container; a failed build (SSM, a missing secret or env, the database) is dropped so the next event retries.
 */
export function createHandler(opts: HandlerOptions = {}) {
  const env = opts.env ?? process.env;
  const root = opts.root ?? env.LAMBDA_TASK_ROOT ?? process.cwd();
  const tenantsFile = resolve(root, env.TENANTS_FILE ?? 'config/tenants.prod.json');
  const log = opts.log ?? ((line: string) => console.error(line));
  let ready: Promise<Runtime> | undefined;

  async function build(): Promise<Runtime> {
    const missingEnv = REQUIRED_ENV.filter((n) => !env[n]);
    if (missingEnv.length > 0) throw new ConfigError(`Missing env: ${missingEnv.join(', ')}`);
    const secrets = await loadSecrets({ ssm: opts.ssm ?? new SSMClient({}), prefix: env.SSM_PREFIX ?? '/ssb/', required: REQUIRED_SECRETS });
    // Validate the URLs before a connection exists: a bad value must not leave an open connection behind.
    const publicBaseUrl = new URL(env.PUBLIC_BASE_URL!).origin;
    const demoBase = env.DEMO_BASE_URL ? new URL(env.DEMO_BASE_URL).origin : undefined;
    const db = await (opts.openDb ?? openPgDb)(secrets.DATABASE_URL!);
    try {
      return assemble(db, secrets, publicBaseUrl, demoBase);
    } catch (e) {
      await db.close().catch(() => {});
      throw e;
    }
  }

  function assemble(db: Db, secrets: Record<string, string>, publicBaseUrl: string, demoBase: string | undefined): Runtime {
    const { embedder, llm } = (opts.makeAi ?? defaultAi)(db, secrets, env);
    const from = env.SES_FROM!;
    const notifier = createLiveNotifier({
      db,
      sendEmail: sesSender(opts.ses ?? new SESv2Client({}), from),
      postSlack: opts.postSlack ?? slackPoster(),
      // Only the recipients the notifier may resolve by name: never the API keys or the database URL.
      env: Object.fromEntries(Object.entries(secrets).filter(([k]) => k === 'DEMO_OWNER_EMAIL' || k.startsWith('SLACK_WEBHOOK_'))),
      from,
    });
    const app = createApp({
      db,
      embedder,
      llm,
      notifier,
      canary: 'CANARY-' + randomBytes(12).toString('hex'),
      visitorSecret: secrets.VISITOR_HASH_SECRET!,
      clientIp: sourceIp,
      staticDirs: { widget: resolve(root, 'dist'), sites: resolve(root, 'demo-sites') },
      publicBaseUrl,
      ...(demoBase ? { demoRewrite: { demoBase, apiBase: publicBaseUrl } } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    });
    const jobDeps: JobDeps = {
      db,
      embedder,
      llm,
      notifier,
      tenantsFile,
      publicBaseUrl,
      log,
      ...(opts.now ? { now: opts.now } : {}),
      ...(opts.applySchema ? { applySchema: opts.applySchema } : {}),
      ...(opts.prospect ? { prospect: opts.prospect } : {}),
    };
    return { app, jobDeps };
  }

  function runtime(): Promise<Runtime> {
    if (!ready) {
      const p = build();
      ready = p;
      p.catch((e: unknown) => {
        if (ready === p) ready = undefined;
        log(`init failed: ${initFailure(e)}`);
      });
    }
    return ready;
  }

  // Served while the runtime cannot start: /v1/* get the widget's UNAVAILABLE body (with CORS for
  // the deployed tenants' origins, read from the bundled file, so the widget can show it).
  const fallback = new Hono();
  let fileTenants: Tenant[] | undefined;
  const allowed = (origin: string | undefined): boolean => {
    if (!origin) return false;
    try {
      fileTenants ??= loadTenantsFile(tenantsFile);
    } catch {
      fileTenants = [];
    }
    return fileTenants.some((t) => isAllowedOrigin(t, origin));
  };
  fallback.use('*', async (c, next) => {
    await next();
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    c.res.headers.set('Cache-Control', 'no-store');
    if (env.PUBLIC_BASE_URL?.startsWith('https://')) c.res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  });
  fallback.options('/v1/*', (c) => {
    const origin = c.req.header('origin');
    const h: Record<string, string> = { Vary: 'Origin' };
    if (origin && allowed(origin)) {
      h['Access-Control-Allow-Origin'] = origin;
      h['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
      h['Access-Control-Allow-Headers'] = 'Content-Type';
      h['Access-Control-Max-Age'] = '600';
    }
    return c.body(null, 204, h);
  });
  fallback.all('/v1/*', (c) => {
    const origin = c.req.header('origin');
    c.header('Vary', 'Origin');
    if (origin && allowed(origin)) c.header('Access-Control-Allow-Origin', origin);
    return c.json(UNAVAILABLE, 503);
  });
  fallback.all('*', (c) => c.text('Service unavailable', 503));
  const fallbackHandler = handle(fallback);

  let appHandler: { app: Hono; fn: ReturnType<typeof handle> } | undefined;

  return async function handler(event: APIGatewayProxyEventV2 | JobEvent, ctx?: LambdaCtx): Promise<unknown> {
    if (typeof event === 'object' && event !== null && 'requestContext' in event) {
      let rt: Runtime;
      try {
        rt = await runtime();
      } catch {
        return fallbackHandler(event as never, ctx as never);
      }
      if (appHandler?.app !== rt.app) appHandler = { app: rt.app, fn: handle(rt.app) };
      return appHandler.fn(event as never, ctx as never);
    }

    const jobName = typeof (event as { job?: unknown } | null)?.job === 'string' ? (event as { job: string }).job : '';
    const label = /^[a-z]{1,20}$/.test(jobName) ? jobName : 'unknown';
    let job: JobEvent;
    try {
      job = parseJobEvent(event); // before init: a bad payload never touches SSM or the database
    } catch (e) {
      log(`job ${label} failed: ${e instanceof Error ? e.name : 'Error'}`);
      throw e;
    }
    let rt: Runtime;
    try {
      rt = await runtime();
    } catch (e) {
      throw new JobError(e instanceof Error && e.name ? e.name : 'InitError', 'the function could not start (see the init log line)');
    }
    try {
      return await runJob(job, rt.jobDeps);
    } catch (e) {
      const name = e instanceof Error && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'Error';
      log(`job ${label} failed: ${name}`);
      const msg = e instanceof Error && SAFE_JOB_MESSAGE.test(e.message) ? e.message : name;
      throw new JobError(name, msg);
    }
  };
}

/** The Lambda entry point (index.mjs `handler`). */
export const handler = createHandler();
