import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import type { Llm } from '../ai/llm.js';
import { UpstreamError } from '../ai/errors.js';
import { handleHandoff } from '../notify/handoff.js';
import type { Notifier } from '../notify/notifier.js';
import { answerQuestion } from '../rag/answer.js';
import { visitorLang } from '../rag/prompt.js';
import { isAllowedOrigin } from '../security/origin.js';
import { validateChat, validateHandoff } from '../security/input.js';
import { checkRateLimit } from '../security/rateLimit.js';
import { anthropicBudgetUsd, checkProviderBudget } from '../security/providerBudget.js';
import { checkSpend } from '../security/spend.js';
import { visitorKey } from '../security/visitor.js';
import { getTenant, parseTenant } from '../tenants/store.js';
import type { Tenant } from '../tenants/types.js';
import { esc } from './esc.js';
import { registerOwnerPage, OWNER_CSP } from './ownerPage.js';
import { renderDashboard } from './dashboardView.js';
import { sampleDashboardModel } from '../insights/stats.js';
import { maskPersonal } from '../insights/mask.js';
import { clean } from '../gaps/text.js';

export type AppDeps = {
  db: Db;
  embedder: Embedder;
  llm: Llm;
  notifier: Notifier;
  canary: string;
  visitorSecret: string;
  clientIp: (c: Context) => string;
  staticDirs?: { widget?: string; sites?: string };
  /** Public origin of this server (PUBLIC_BASE_URL); the owner page's same-origin check uses it, never the Host header. */
  publicBaseUrl?: string;
  /**
   * Production only: rewrite the demo sites' dev URLs in /sites/* text responses (html, xml, txt).
   * `http://localhost:8787/sites/` becomes `${demoBase}/sites/`, then any other `http://localhost:8787` becomes `apiBase`.
   * Dev passes nothing and serves the files byte for byte.
   */
  demoRewrite?: { demoBase: string; apiBase: string };
  /** Clock, injectable for tests. */
  now?: () => Date;
};

const MAX_BODY = 32 * 1024;
const DEV_BASE = 'http://localhost:8787';
const HSTS = 'max-age=31536000; includeSubDomains';
/** Exported so the Lambda handler can answer with the same body when it cannot start (secrets or database down). */
export const UNAVAILABLE = {
  status: 'unavailable',
  text: 'The assistant is temporarily unavailable. You can leave your email and the team will get back to you.',
  sources: [],
  handoff: true,
} as const;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

/** Serve a file from `base/<rel segments>`, refusing traversal, dotfiles and anything with an unlisted type (so never .md). */
async function serveFile(base: string, rawRel: string): Promise<{ body: Buffer; type: string } | null> {
  const segs: string[] = [];
  for (const raw of rawRel.split('/')) {
    if (raw === '') continue;
    let s: string;
    try {
      s = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (s.startsWith('.') || /[\\/\0]/.test(s)) return null;
    segs.push(s);
  }
  if (segs.length === 0) segs.push('index.html');
  const root = resolve(base);
  const full = resolve(root, ...segs);
  if (!full.startsWith(root + sep)) return null;
  const type = TYPES[extname(full).toLowerCase()];
  if (!type) return null;
  try {
    return { body: await readFile(full), type };
  } catch {
    return null;
  }
}

/** Chat and handoff requests per tenant per minute across all visitors. */
const ALL_VISITORS_LIMIT = { max: 60, windowSec: 60 };

export function createApp(deps: AppDeps): Hono {
  const { db } = deps;
  const app = new Hono();
  const https = deps.publicBaseUrl?.startsWith('https://') === true;
  /** The widget's API origin on pages this app renders (the prospect page). */
  const apiBase = deps.publicBaseUrl ? new URL(deps.publicBaseUrl).origin : DEV_BASE;

  app.use('*', async (c, next) => {
    await next();
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    c.res.headers.set('Cache-Control', 'no-store');
    if (https) c.res.headers.set('Strict-Transport-Security', HSTS);
  });

  const err = (c: Context, status: 400 | 403 | 404 | 413 | 429 | 500, error: string) => c.json({ error }, status);

  app.notFound((c) => err(c, 404, 'not found'));
  app.onError((e, c) => {
    console.error(`unhandled ${e instanceof Error ? e.name : 'error'}`);
    return err(c, 500, 'internal error');
  });

  // ---- CORS ----
  app.options('/v1/*', async (c) => {
    const origin = c.req.header('origin');
    let ok = false;
    if (origin) {
      const { rows } = await db.query<{ config: unknown }>('select config from tenants where expires_at is null or expires_at > now()');
      for (const r of rows) {
        try {
          if (isAllowedOrigin(parseTenant(r.config), origin)) {
            ok = true;
            break;
          }
        } catch {
          /* skip a malformed row */
        }
      }
    }
    const h: Record<string, string> = { Vary: 'Origin' };
    if (ok && origin) {
      h['Access-Control-Allow-Origin'] = origin;
      h['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
      h['Access-Control-Allow-Headers'] = 'Content-Type, X-Demo-Token';
      h['Access-Control-Max-Age'] = '600';
    }
    return c.body(null, 204, h);
  });

  app.use('/v1/*', bodyLimit({ maxSize: MAX_BODY, onError: (c) => err(c, 413, 'payload too large') }));

  /** Steps shared by chat and handoff: parse, tenant, origin. Returns a Response on rejection. */
  async function front(c: Context): Promise<Response | { tenant: Tenant; body: Record<string, unknown> }> {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return err(c, 400, 'invalid request');
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return err(c, 400, 'invalid request');
    const b = body as Record<string, unknown>;
    if (typeof b.tenantId !== 'string') return err(c, 400, 'invalid request');
    // Throttle tenant-id probing before any lookup (VS-02), per visitor, under a pseudo-tenant key.
    const probe = await checkRateLimit(db, 'tenant-probe', visitorKey(deps.clientIp(c), 'tenant-probe', deps.visitorSecret), { max: 300, windowSec: 600 });
    if (!probe.allowed) {
      c.header('Retry-After', String(Math.max(1, Math.ceil(probe.retryAfterSec))));
      return err(c, 429, 'too many requests');
    }
    const tenant = await getTenant(db, b.tenantId);
    if (!tenant) return err(c, 404, 'not found');
    const origin = c.req.header('origin');
    if (tenant.viewToken) {
      // Private prospect demo: the token from its private page is required, and every failure looks exactly like an unknown tenant.
      const given = Buffer.from(c.req.header('x-demo-token') ?? '');
      const want = Buffer.from(tenant.viewToken);
      if (!origin || !isAllowedOrigin(tenant, origin) || given.length !== want.length || !timingSafeEqual(given, want)) return err(c, 404, 'not found');
    }
    if (!isAllowedOrigin(tenant, origin) || !origin) return err(c, 403, 'forbidden');
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
    return { tenant, body: b };
  }

  async function limited(c: Context, tenant: Tenant): Promise<Response | null> {
    const key = visitorKey(deps.clientIp(c), tenant.id, deps.visitorSecret);
    let rl = await checkRateLimit(db, tenant.id, key, tenant.rateLimit);
    // All visitors together (VS-03): many addresses cannot burn a tenant's daily cap faster than this. Checked only
    // for visitors under their own limit, so a throttled abuser does not consume it.
    if (rl.allowed) rl = await checkRateLimit(db, tenant.id, 'all-visitors', ALL_VISITORS_LIMIT);
    if (rl.allowed) return null;
    c.header('Retry-After', String(Math.max(1, Math.ceil(rl.retryAfterSec))));
    return err(c, 429, 'too many requests');
  }

  app.post('/v1/chat', async (c) => {
    const f = await front(c);
    if (f instanceof Response) return f;
    const { tenant, body } = f;
    const v = validateChat(body);
    if (!v.ok) return err(c, 400, 'invalid request');
    const rl = await limited(c, tenant);
    if (rl) return rl;
    if (!(await checkSpend(db, tenant)).allowed || !(await checkProviderBudget(db, 'anthropic', anthropicBudgetUsd())).allowed) return c.json(UNAVAILABLE, 503);
    try {
      const a = await answerQuestion(
        { db, embedder: deps.embedder, llm: deps.llm, canary: deps.canary },
        tenant,
        v.message,
        v.history,
      );
      await db.query('insert into messages (tenant_id, question, answer, answered, sources, conversation_id, page_path, reply_lang) values ($1, $2, $3, $4, $5, $6, $7, $8)', [
        tenant.id,
        v.message,
        a.text,
        a.status === 'answered',
        [...a.sources.filter((s) => s.kind === 'page').map((s) => s.url as string), ...(a.ownerIds ?? []).map((id) => `owner:${id}`)],
        v.conversationId ?? null,
        v.pagePath ?? null,
        visitorLang(v.message, tenant),
      ]);
      return c.json({ status: a.status, text: a.text, sources: a.sources, ...(a.offTopic ? { handoff: false } : a.handoff ? { handoff: true } : {}) });
    } catch (e) {
      if (e instanceof UpstreamError) return c.json(UNAVAILABLE, 503);
      console.error(`chat failed: ${e instanceof Error ? e.name : 'non-error'} tenant=${tenant.id}`);
      return err(c, 500, 'internal error');
    }
  });

  app.post('/v1/handoff', async (c) => {
    const f = await front(c);
    if (f instanceof Response) return f;
    const { tenant, body } = f;
    const v = validateHandoff(body);
    if (!v.ok) return err(c, 400, 'invalid request');
    const rl = await limited(c, tenant);
    if (rl) return rl;
    try {
      await handleHandoff({ db: deps.db, notifier: deps.notifier }, tenant, v.email, v.question);
    } catch (e) {
      console.error(`handoff failed: ${e instanceof Error ? e.name : 'non-error'} tenant=${tenant.id}`);
      return err(c, 500, 'internal error');
    }
    return c.json({ status: 'queued' }, 202);
  });

  /** Drop query and hash, treat `/` as `/index.html`, ignore a trailing slash. */
  const normUrl = (u: string): string | null => {
    try {
      const x = new URL(u);
      const p = x.pathname.replace(/\/+$/, '').replace(/\/index\.html$/, '');
      return `${x.origin}${p}`;
    } catch {
      return null;
    }
  };

  app.post('/v1/suggest', async (c) => {
    const f = await front(c);
    if (f instanceof Response) return f;
    const { tenant, body } = f;
    const path = body.path;
    if (typeof path !== 'string' || path.length > 300 || !path.startsWith('/') || path.startsWith('//')) return err(c, 400, 'invalid request');
    const key = visitorKey(deps.clientIp(c), tenant.id, deps.visitorSecret);
    const rl = await checkRateLimit(db, 'suggest:' + tenant.id, key, { max: 30, windowSec: 600 });
    if (!rl.allowed) {
      c.header('Retry-After', String(Math.max(1, Math.ceil(rl.retryAfterSec))));
      return err(c, 429, 'too many requests');
    }
    const wanted = new Set(tenant.allowedOrigins.map((o) => normUrl(o + path)));
    const { rows } = await db.query<{ url: string; questions: unknown }>('select url, questions from page_suggestions where tenant_id = $1', [tenant.id]);
    const hit = rows.find((r) => wanted.has(normUrl(r.url)));
    const questions = hit && Array.isArray(hit.questions) ? hit.questions.filter((q): q is string => typeof q === 'string').slice(0, 3) : [];
    return c.json({ questions });
  });

  // ---- static ----
  app.get('/widget.js', async (c) => {
    const dir = deps.staticDirs?.widget;
    const f = dir ? await serveFile(dir, 'widget.js') : null;
    if (!f) return err(c, 404, 'not found');
    return c.body(new Uint8Array(f.body), 200, { 'Content-Type': 'application/javascript; charset=utf-8' });
  });

  const sites = deps.staticDirs?.sites;
  if (sites) {
    app.get('/sites/:tenantId/*', async (c) => {
      const id = c.req.param('tenantId');
      if (!/^[a-z0-9-]+$/.test(id)) return err(c, 404, 'not found');
      const prefix = `/sites/${id}`;
      const f = await serveFile(`${sites}/${id}`, c.req.path.slice(prefix.length));
      if (!f) return err(c, 404, 'not found');
      const rw = deps.demoRewrite;
      if (rw && /^(text\/html|application\/xml|text\/plain)\b/.test(f.type)) {
        const demoBase = rw.demoBase.replace(/\/+$/, '');
        const text = f.body
          .toString('utf8')
          .split(`${DEV_BASE}/sites/`)
          .join(`${demoBase}/sites/`)
          .split(DEV_BASE)
          .join(rw.apiBase.replace(/\/+$/, ''));
        return c.body(text, 200, { 'Content-Type': f.type });
      }
      return c.body(new Uint8Array(f.body), 200, { 'Content-Type': f.type });
    });
  }

  // ---- private prospect demo ----
  const PROSPECT_ID = /^p-[a-z0-9-]+-[0-9a-f]{6}$/;
  const PAGE_CSP = `default-src 'none'; script-src 'self'; connect-src ${apiBase} 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  /** Shared gate for the prospect page and its sample dashboard: rate limit (own bucket), id shape, expiry, view token. */
  async function prospectGate(c: Context, bucket: string): Promise<Tenant | Response> {
    // Same plain 404 for every failure so nothing reveals whether a tenant exists.
    const notFound = () =>
      c.body('Not found', 404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
    const id = c.req.param('tenantId') ?? '';
    const rl = await checkRateLimit(db, bucket, visitorKey(deps.clientIp(c), bucket, deps.visitorSecret), { max: 60, windowSec: 600 });
    if (!rl.allowed) {
      c.header('Retry-After', String(Math.max(1, Math.ceil(rl.retryAfterSec))));
      return c.body('Too many requests', 429, { 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
    }
    if (!PROSPECT_ID.test(id)) return notFound();
    const tenant = await getTenant(db, id, deps.now?.() ?? new Date());
    const given = Buffer.from(c.req.query('t') ?? '');
    const want = Buffer.from(tenant?.viewToken ?? '');
    if (!tenant || !tenant.viewToken || given.length !== want.length || !timingSafeEqual(given, want)) return notFound();
    return tenant;
  }
  app.get('/p/:tenantId', async (c) => {
    const tenant = await prospectGate(c, 'prospect-view');
    if (tenant instanceof Response) return tenant;
    const host = tenant.allowedLinkDomains[0] ?? 'prospect';
    return c.html(prospectPage(host, tenant.id, tenant.viewToken ?? '', apiBase), 200, {
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': PAGE_CSP,
    });
  });
  // The owner dashboard with made-up numbers: read-only, never creates a session or sets a cookie.
  app.get('/p/:tenantId/dashboard', async (c) => {
    const tenant = await prospectGate(c, 'prospect-dashboard');
    if (tenant instanceof Response) return tenant;
    const { rows } = await db.query<{ questions: unknown }>('select questions from page_suggestions where tenant_id = $1 order by url', [tenant.id]);
    const seen = new Set<string>();
    const suggestions: string[] = [];
    for (const r of rows) {
      for (const q of Array.isArray(r.questions) ? r.questions : []) {
        const s = typeof q === 'string' ? maskPersonal(clean(q)) : '';
        if (s && !seen.has(s)) { seen.add(s); suggestions.push(s); }
      }
    }
    const now = deps.now?.() ?? new Date();
    const html = renderDashboard(sampleDashboardModel(tenant, suggestions, now), { tenantId: tenant.id, now, readOnly: true });
    return c.html(html, 200, {
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': OWNER_CSP,
    });
  });

  // ---- private owner page ----
  registerOwnerPage(app, {
    db,
    embedder: deps.embedder,
    visitorSecret: deps.visitorSecret,
    clientIp: deps.clientIp,
    publicBaseUrl: deps.publicBaseUrl ?? 'http://localhost:8787',
    now: deps.now,
  });

  return app;
}

/** Generic starter questions that fit most business sites; the widget drops any it cannot use. */
const PROSPECT_SUGGESTIONS = 'What do you offer?|What are your prices?|How can I contact you?';

function prospectPage(host: string, tenantId: string, viewToken: string, apiBase: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>Private demo for ${esc(host)}</title>
<style>
:root{--fg:#1d2230;--mut:#5a6275;--bg:#f6f5f2;--card:#fff;--line:#e3e1db;--acc:#1b5fd1}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px 120px;background:var(--bg);color:var(--fg);font:17px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:min(40rem,100%);background:var(--card);border:1px solid var(--line);border-radius:16px;padding:40px 36px;box-shadow:0 12px 32px -18px rgba(29,34,48,.35)}
h1{margin:0 0 12px;font-size:clamp(1.6rem,4vw,2.2rem);line-height:1.15;letter-spacing:-.02em;text-wrap:balance}
p{margin:0 0 12px;color:var(--mut)}
ol{margin:20px 0 0;padding-left:1.2em;color:var(--fg)}
li{margin:6px 0}
.note{margin-top:24px;padding-top:16px;border-top:1px solid var(--line);font-size:.9rem}
::selection{background:#cfe0ff}
</style>
</head>
<body>
<main>
<h1>Private demo for ${esc(host)}</h1>
<p>This assistant answers from the pages of ${esc(host)}. Try asking it a question using the chat button.</p>
<ol>
<li>Open the chat with the button in the bottom-right corner.</li>
<li>Ask what your customers usually ask, or tap a suggested question.</li>
<li>Each answer links the page it came from. When the site does not cover a question, the assistant says so and offers an email handoff.</li>
</ol>
<p>Curious what you would see as the owner? <a href="/p/${esc(encodeURIComponent(tenantId))}/dashboard?t=${esc(encodeURIComponent(viewToken))}">See a sample owner dashboard</a> (made-up numbers).</p>
<p class="note">This demo is private and expires automatically.</p>
</main>
<script src="/widget.js" data-tenant="${esc(tenantId)}" data-token="${esc(viewToken)}" data-api="${esc(apiBase)}" data-title="${esc(host.slice(0, 60))}" data-suggest="${esc(PROSPECT_SUGGESTIONS)}" defer></script>
</body>
</html>`;
}
