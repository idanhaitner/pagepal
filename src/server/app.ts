import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import type { Llm } from '../ai/llm.js';
import { UpstreamError } from '../ai/errors.js';
import { handleHandoff } from '../notify/handoff.js';
import type { Notifier } from '../notify/notifier.js';
import { answerQuestion } from '../rag/answer.js';
import { isAllowedOrigin } from '../security/origin.js';
import { validateChat } from '../security/input.js';
import { checkRateLimit } from '../security/rateLimit.js';
import { checkSpend } from '../security/spend.js';
import { visitorKey } from '../security/visitor.js';
import { getTenant, parseTenant } from '../tenants/store.js';
import type { Tenant } from '../tenants/types.js';

export type AppDeps = {
  db: Db;
  embedder: Embedder;
  llm: Llm;
  notifier: Notifier;
  canary: string;
  visitorSecret: string;
  clientIp: (c: Context) => string;
  staticDirs?: { widget?: string; sites?: string };
};

const MAX_BODY = 32 * 1024;
const UNAVAILABLE = {
  status: 'unavailable',
  text: 'The assistant is temporarily unavailable. You can leave your email and the team will get back to you.',
  sources: [],
  handoff: true,
} as const;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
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

export function createApp(deps: AppDeps): Hono {
  const { db } = deps;
  const app = new Hono();

  app.use('*', async (c, next) => {
    await next();
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    c.res.headers.set('Cache-Control', 'no-store');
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
      h['Access-Control-Allow-Headers'] = 'Content-Type';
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
    const tenant = await getTenant(db, b.tenantId);
    if (!tenant) return err(c, 404, 'not found');
    const origin = c.req.header('origin');
    if (!isAllowedOrigin(tenant, origin) || !origin) return err(c, 403, 'forbidden');
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
    return { tenant, body: b };
  }

  async function limited(c: Context, tenant: Tenant): Promise<Response | null> {
    const key = visitorKey(deps.clientIp(c), tenant.id, deps.visitorSecret);
    const rl = await checkRateLimit(db, tenant.id, key, tenant.rateLimit);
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
    if (!(await checkSpend(db, tenant)).allowed) return c.json(UNAVAILABLE, 503);
    try {
      const a = await answerQuestion(
        { db, embedder: deps.embedder, llm: deps.llm, canary: deps.canary },
        tenant,
        v.message,
        v.history,
      );
      await db.query('insert into messages (tenant_id, question, answer, answered, sources) values ($1, $2, $3, $4, $5)', [
        tenant.id,
        v.message,
        a.text,
        a.status === 'answered',
        a.sources.map((s) => s.url),
      ]);
      return c.json({ status: a.status, text: a.text, sources: a.sources });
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
    const { email, question } = body;
    if (typeof email !== 'string' || email.length > 254 || !EMAIL_RE.test(email)) return err(c, 400, 'invalid request');
    if (typeof question !== 'string' || question.trim() === '' || question.length > 500) return err(c, 400, 'invalid request');
    const rl = await limited(c, tenant);
    if (rl) return rl;
    try {
      await handleHandoff({ db: deps.db, notifier: deps.notifier }, tenant, email, question.trim());
    } catch (e) {
      console.error(`handoff failed: ${e instanceof Error ? e.name : 'non-error'} tenant=${tenant.id}`);
      return err(c, 500, 'internal error');
    }
    return c.json({ status: 'queued' }, 202);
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
      return c.body(new Uint8Array(f.body), 200, { 'Content-Type': f.type });
    });
  }

  return app;
}
