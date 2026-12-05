import type { Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import { openGaps } from '../gaps/cluster.js';
import {
  deleteOwnerAnswer, dismissGap, getOpenGapLabel, getOwnerAnswer, listOwnerAnswers, saveOwnerAnswer, updateOwnerAnswer,
} from '../gaps/ownerAnswers.js';
import { checkOwnerLink } from '../gaps/ownerLinks.js';
import { OWNER_SESSION_DAYS, signInWithLink, ownerSessionExpiry, revokeAll } from '../gaps/ownerSessions.js';
import { clean } from '../gaps/text.js';
import { checkRateLimit } from '../security/rateLimit.js';
import { visitorKey } from '../security/visitor.js';
import { getTenant } from '../tenants/store.js';
import { esc } from './esc.js';
import type { Tenant } from '../tenants/types.js';

export type OwnerPageDeps = {
  db: Db;
  embedder: Embedder;
  visitorSecret: string;
  clientIp: (c: Context) => string;
  /** The server's own public origin source (PUBLIC_BASE_URL). Never derived from the Host header. */
  publicBaseUrl: string;
  now?: () => Date;
};

const TENANT_ID = /^[a-z0-9-]{1,80}$/;
const COOKIE = 'ssb_owner';
const TOKEN_SHAPE = /^[0-9a-f]{64}$/;
const NUM_ID = /^[0-9]{1,9}$/;
const MAX_ANSWER = 1000;
const MAX_BODY = 8 * 1024;
const CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

const STYLE = `:root{--fg:#1d2230;--mut:#5a6275;--bg:#f6f5f2;--card:#fff;--line:#e3e1db;--acc:#1b5fd1;--bad:#a4281c}
*{box-sizing:border-box}
body{margin:0;padding:24px 16px 64px;background:var(--bg);color:var(--fg);font:17px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:min(42rem,100%);margin:0 auto}
h1{margin:0 0 8px;font-size:clamp(1.5rem,4vw,2rem);line-height:1.2;letter-spacing:-.02em;text-wrap:balance}
h2{margin:32px 0 12px;font-size:1.2rem}
p{margin:0 0 12px;color:var(--mut)}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px;margin:0 0 16px;box-shadow:0 10px 28px -20px rgba(29,34,48,.35)}
.card h3{margin:0 0 4px;font-size:1.05rem;overflow-wrap:anywhere}
.meta{font-size:.9rem;color:var(--mut)}
ul{margin:6px 0 12px;padding-left:1.2em;color:var(--mut);font-size:.95rem;overflow-wrap:anywhere}
textarea{display:block;width:100%;min-height:6.5rem;margin:10px 0;padding:10px;border:1px solid var(--line);border-radius:10px;font:inherit;color:var(--fg);background:#fff}
button{font:inherit;padding:9px 16px;border-radius:10px;border:1px solid var(--acc);background:var(--acc);color:#fff;cursor:pointer}
button.sec{background:#fff;color:var(--fg);border-color:var(--line)}
.row{display:flex;flex-wrap:wrap;gap:8px}
.err{padding:12px 14px;border:1px solid var(--bad);border-radius:10px;color:var(--bad);background:#fff;margin:0 0 16px}
.note{margin-top:24px;padding-top:16px;border-top:1px solid var(--line);font-size:.9rem}
`;

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
<style>
${STYLE}
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}

const plural = (n: number) => (n === 1 ? 'asked 1 time' : `asked ${n} times`);

export async function renderOwnerPage(
  db: Db, tenant: Tenant, expires: Date | null, error?: string,
): Promise<string> {
  const gaps = await openGaps(db, tenant.id, 50);
  const answers = await listOwnerAnswers(db, tenant.id);
  const base = `/o/${tenant.id}`;
  const form = (action: string, inner: string) => `<form method="post" action="${esc(`${base}/${action}`)}">${inner}</form>`;

  const gapCards = gaps
    .map((g) => {
      const others = g.wordings.filter((w) => w !== g.label);
      return `<section class="card">
<h3>${esc(g.label)}</h3>
<p class="meta">${esc(plural(g.count))}</p>
${others.length ? `<ul>${others.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
${form('answer', `<input type="hidden" name="gap_id" value="${esc(String(g.id))}">
<label class="meta" for="a-${esc(String(g.id))}">Your answer</label>
<textarea id="a-${esc(String(g.id))}" name="answer" maxlength="${esc(String(MAX_ANSWER))}" required></textarea>
<div class="row"><button type="submit">Save answer</button></div>`)}
${form('dismiss', `<input type="hidden" name="gap_id" value="${esc(String(g.id))}"><div class="row" style="margin-top:8px"><button class="sec" type="submit">Not relevant</button></div>`)}
</section>`;
    })
    .join('\n');

  const answerCards = answers
    .map(
      (a) => `<section class="card">
<h3>${esc(a.question)}</h3>
${form('edit', `<input type="hidden" name="answer_id" value="${esc(String(a.id))}">
<label class="meta" for="e-${esc(String(a.id))}">Answer</label>
<textarea id="e-${esc(String(a.id))}" name="answer" maxlength="${esc(String(MAX_ANSWER))}" required>${esc(a.answer)}</textarea>
<div class="row"><button type="submit">Save changes</button></div>`)}
${form('delete', `<input type="hidden" name="answer_id" value="${esc(String(a.id))}"><div class="row" style="margin-top:8px"><button class="sec" type="submit">Delete</button></div>`)}
</section>`,
    )
    .join('\n');

  const exp = expires ? `You are signed in on this browser until ${esc(expires.toISOString().slice(0, 10))}.` : '';
  return shell(
    `${tenant.name}: questions your bot couldn't answer`,
    `<h1 id="saved">${esc(tenant.name)}: questions your bot couldn&#39;t answer</h1>
<p>${exp}</p>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
${gapCards || '<p>No open questions right now. Nice work.</p>'}
<h2>Your answers</h2>
${answerCards || '<p>You have not answered anything yet.</p>'}
<p class="note">Only you have access to this page. Answers are shown to visitors as &#39;From ${esc(tenant.name)}&#39;.</p>
${form('signout-all', '<p>Lost your link or used a shared computer? This signs out every browser and cancels every owner link. You will need a new link from us to get back in.</p><div class="row"><button class="sec" type="submit">Sign out everywhere</button></div>')}`,
  );
}

const send = (c: Context, html: string, status: 200 | 400 | 403 | 404 | 413 | 415 | 429 | 503) =>
  c.body(html, status, { 'Content-Type': 'text/html; charset=utf-8' });

export function registerOwnerPage(app: Hono, deps: OwnerPageDeps): void {
  const { db } = deps;
  const ownOrigin = new URL(deps.publicBaseUrl).origin;
  const page = (c: Context, status: 200 | 400 | 403 | 404 | 413 | 415 | 429 | 503, title: string, text: string) =>
    send(c, shell(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`), status);
  // One body for every lookup failure so nothing reveals whether a tenant, flag or token exists.
  const notFound = (c: Context) => page(c, 404, 'Not found', 'Not found');

  // Headers on every /o/* response, then the rate limit before anything that touches a token or costs money.
  app.use('/o/*', async (c, next) => {
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'no-store');
    c.header('X-Frame-Options', 'DENY');
    c.header('Content-Security-Policy', CSP);
    const rl = await checkRateLimit(db, 'owner-page', visitorKey(deps.clientIp(c), 'owner-page', deps.visitorSecret), { max: 60, windowSec: 600 });
    if (!rl.allowed) {
      c.header('Retry-After', String(Math.max(1, Math.ceil(rl.retryAfterSec))));
      return page(c, 429, 'Too many requests', 'Too many requests. Please try again later.');
    }
    await next();
  });
  app.use('/o/*', bodyLimit({ maxSize: MAX_BODY, onError: (c) => page(c, 413, 'Too large', 'Request too large.') }));

  const base = new URL(deps.publicBaseUrl);
  const secureCookie = !(base.protocol === 'http:' && base.hostname === 'localhost');
  const idOf = (c: Context): string | null => {
    const id = c.req.param('tenantId') ?? '';
    return TENANT_ID.test(id) ? id : null;
  };
  const tenantWithFlag = async (id: string, now: Date): Promise<Tenant | null> => {
    const tenant = await getTenant(db, id, now);
    return tenant && tenant.gapFixer === true ? tenant : null;
  };

  /** Sign-in gate: a valid, unexpired owner link for this tenant, and the flag on. */
  async function gateLink(c: Context, token: unknown): Promise<Tenant | null> {
    const id = idOf(c);
    if (id === null || typeof token !== 'string' || !TOKEN_SHAPE.test(token)) return null;
    const now = deps.now?.() ?? new Date();
    // Token lookup first: it binds the token to the tenant, so every well-formed request does the same work
    // up to the first failure, whether or not the tenant exists or has the flag on.
    if (!(await checkOwnerLink(db, id, token, now))) return null;
    return tenantWithFlag(id, now);
  }

  /** Session gate: the cookie must be a live session of exactly this tenant, and the flag on. Returns its expiry. */
  async function gateSession(c: Context): Promise<{ tenant: Tenant; expires: Date } | null> {
    const id = idOf(c);
    const sid = getCookie(c, COOKIE);
    if (id === null || typeof sid !== 'string' || !TOKEN_SHAPE.test(sid)) return null;
    const now = deps.now?.() ?? new Date();
    const expires = await ownerSessionExpiry(db, id, sid, now);
    if (!expires) return null;
    const tenant = await tenantWithFlag(id, now);
    return tenant ? { tenant, expires } : null;
  }

  app.get('/o/:tenantId', async (c) => {
    const token = c.req.query('t');
    if (token !== undefined) {
      // A link opened (or prefetched by a scanner) only shows a button. Signing in needs a POST.
      const tenant = await gateLink(c, token);
      if (!tenant || typeof token !== 'string') return notFound(c);
      return send(c, shell('Sign in', `<h1>Open your questions page</h1>
<p>Press the button to sign in on this browser.</p>
<form method="post" action="${esc(`/o/${tenant.id}/signin`)}"><input type="hidden" name="t" value="${esc(token)}"><div class="row"><button type="submit">Sign in</button></div></form>`), 200);
    }
    const s = await gateSession(c);
    if (!s) return notFound(c);
    return send(c, await renderOwnerPage(db, s.tenant, s.expires), 200);
  });

  // Static, no lookups and no data: the same page whatever the id.
  app.get('/o/:tenantId/signed-out', (c) =>
    page(c, 200, 'Signed out', 'You are signed out everywhere and your owner links no longer work. Ask us for a new link to sign in again.'));

  const sameOrigin = (c: Context): boolean => {
    const origin = c.req.header('origin');
    // This page sends Referrer-Policy: no-referrer, so browsers send `Origin: null` on its own form posts. The
    // browser-set Sec-Fetch-Site still tells a same-origin post from a cross-site one, so it decides in that case.
    if (origin !== undefined && origin !== 'null') return origin === ownOrigin;
    return c.req.header('sec-fetch-site') === 'same-origin';
  };

  type Form = Record<string, string | undefined>;
  const field = (f: Form, k: string): string | undefined => (typeof f[k] === 'string' ? f[k] : undefined);

  /** Parse a same-origin form post; the caller then authenticates it. */
  async function form(c: Context): Promise<Form | Response> {
    if (!sameOrigin(c)) return page(c, 403, 'Forbidden', 'Forbidden.');
    const ct = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (ct !== 'application/x-www-form-urlencoded') return page(c, 415, 'Unsupported', 'Unsupported content type.');
    try {
      return (await c.req.parseBody()) as Form;
    } catch {
      return notFound(c);
    }
  }

  async function post(c: Context, action: (tenant: Tenant, f: Form, expires: Date) => Promise<Response>): Promise<Response> {
    const f = await form(c);
    if (f instanceof Response) return f;
    const s = await gateSession(c);
    if (!s) return notFound(c);
    return action(s.tenant, f, s.expires);
  }

  app.post('/o/:tenantId/signin', async (c) => {
    const f = await form(c);
    if (f instanceof Response) return f;
    const tenant = await gateLink(c, field(f, 't'));
    if (!tenant) return notFound(c);
    const token = field(f, 't');
    // Insert only while the link still exists: a "sign out everywhere" between the check and here wins.
    const made = typeof token === 'string' ? await signInWithLink(db, tenant.id, token, deps.now?.() ?? new Date()) : null;
    if (!made) return notFound(c);
    const { sessionId } = made;
    setCookie(c, COOKIE, sessionId, {
      httpOnly: true, sameSite: 'Strict', path: `/o/${tenant.id}`, maxAge: OWNER_SESSION_DAYS * 86_400, secure: secureCookie,
    });
    return c.redirect(`/o/${tenant.id}`, 303);
  });

  app.post('/o/:tenantId/signout-all', (c) =>
    post(c, async (tenant) => {
      await revokeAll(db, tenant.id);
      deleteCookie(c, COOKIE, { path: `/o/${tenant.id}`, secure: secureCookie });
      return c.redirect(`/o/${tenant.id}/signed-out`, 303);
    }),
  );

  const back = (c: Context, tenant: Tenant) => c.redirect(`/o/${tenant.id}#saved`, 303);
  const numId = (f: Form, k: string): number | null => {
    const v = field(f, k);
    return v !== undefined && NUM_ID.test(v) ? Number(v) : null;
  };
  /** Returns the cleaned answer, or null if it is not 1..1000 characters after cleaning. */
  const cleanAnswer = (f: Form): string | null => {
    const a = field(f, 'answer');
    if (a === undefined) return null;
    const s = clean(a);
    return s.length >= 1 && s.length <= MAX_ANSWER ? s : null;
  };
  const invalid = async (c: Context, tenant: Tenant, expires: Date) =>
    send(c, await renderOwnerPage(db, tenant, expires, `Please write an answer of 1 to ${MAX_ANSWER} characters.`), 400);
  const unavailable = async (c: Context, tenant: Tenant, expires: Date) =>
    send(c, await renderOwnerPage(db, tenant, expires, 'Could not save right now, please try again later.'), 503);

  /** Embed before any database write so a failure leaves nothing behind. */
  async function embedAnswer(question: string, answer: string): Promise<number[] | null> {
    try {
      const v = await deps.embedder.embed([`${question}\n${answer}`], 'document');
      return v.length === 1 && v[0] ? v[0] : null;
    } catch (e) {
      console.error(`owner answer embed failed: ${e instanceof Error ? e.name : 'non-error'}`);
      return null;
    }
  }

  app.post('/o/:tenantId/answer', (c) =>
    post(c, async (tenant, f, expires) => {
      const gapId = numId(f, 'gap_id');
      const label = gapId === null ? null : await getOpenGapLabel(db, tenant.id, gapId);
      if (gapId === null || label === null) return notFound(c);
      const answer = cleanAnswer(f);
      if (answer === null) return invalid(c, tenant, expires);
      const vec = await embedAnswer(label, answer);
      if (!vec) return unavailable(c, tenant, expires);
      if ((await saveOwnerAnswer(db, tenant.id, gapId, answer, vec)) === null) return notFound(c);
      return back(c, tenant);
    }),
  );

  app.post('/o/:tenantId/dismiss', (c) =>
    post(c, async (tenant, f, expires) => {
      const gapId = numId(f, 'gap_id');
      if (gapId === null || !(await dismissGap(db, tenant.id, gapId))) return notFound(c);
      return back(c, tenant);
    }),
  );

  app.post('/o/:tenantId/edit', (c) =>
    post(c, async (tenant, f, expires) => {
      const id = numId(f, 'answer_id');
      const row = id === null ? null : await getOwnerAnswer(db, tenant.id, id);
      if (id === null || row === null) return notFound(c);
      const answer = cleanAnswer(f);
      if (answer === null) return invalid(c, tenant, expires);
      const vec = await embedAnswer(row.question, answer);
      if (!vec) return unavailable(c, tenant, expires);
      if (!(await updateOwnerAnswer(db, tenant.id, id, answer, vec))) return notFound(c);
      return back(c, tenant);
    }),
  );

  app.post('/o/:tenantId/delete', (c) =>
    post(c, async (tenant, f, expires) => {
      const id = numId(f, 'answer_id');
      if (id === null || !(await deleteOwnerAnswer(db, tenant.id, id))) return notFound(c);
      return back(c, tenant);
    }),
  );
}
