import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { resetSecretsCache } from '../src/config/secrets.js';
import { createHandler, type HandlerOptions } from '../src/lambda/handler.js';
import { runJob, type JobDeps } from '../src/lambda/jobs.js';
import { createApp, UNAVAILABLE } from '../src/server/app.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { seedTenants } from '../src/tenants/store.js';
import { checkOwnerLink } from '../src/gaps/ownerLinks.js';
import type { Tenant } from '../src/tenants/types.js';

const ORIGIN = 'https://demo.test';
const OWNER_EMAIL = 'owner-secret@example.test';
const VISITOR_EMAIL = 'visitor-person@example.test';
const QUESTION = 'zebra unicycle repair quote please';
const SECRET_VALUES = ['sk-ant-fake-key', 'pa-fake-voyage', 'postgres://u:hunter2@db.internal/x', 'visitor-hash-secret', OWNER_EMAIL];

const base = (id: string, tier: 'local' | 'saas', site: string): Tenant => ({
  id,
  name: `Fictional ${id}`,
  tier,
  allowedOrigins: [ORIGIN],
  allowedLinkDomains: [new URL(site).hostname],
  sources: { urls: [`${site}/page.html`] },
  rateLimit: { max: 2, windowSec: 600 },
  dailySpendCapUsd: 1,
  handoff: { emailEnv: 'DEMO_OWNER_EMAIL' },
  gapFixer: true,
});
const TENANTS = [base('loc', 'local', 'https://loc.test'), base('docs1', 'saas', 'https://docs.test')];

let root: string;
let db: Db;
let logs: string[];
let consoleLines: string[];
let ssmFail: boolean;
let ssmCalls: number;
let sent: { to: string; subject: string; text: string }[];

const ssm = {
  async send() {
    ssmCalls++;
    if (ssmFail) throw new Error('AccessDenied arn:aws:ssm:eu-north-1:123456789012:parameter/ssb');
    const vals: Record<string, string> = {
      CHATBOT_ANTHROPIC_API_KEY: SECRET_VALUES[0]!,
      VOYAGE_API_KEY: SECRET_VALUES[1]!,
      DATABASE_URL: SECRET_VALUES[2]!,
      VISITOR_HASH_SECRET: SECRET_VALUES[3]!,
      DEMO_OWNER_EMAIL: OWNER_EMAIL,
    };
    return { Parameters: Object.entries(vals).map(([k, v]) => ({ Name: `/ssb/${k}`, Value: v })) };
  },
};
const ses = {
  async send(cmd: { input: { Destination: { ToAddresses: string[] }; Content: { Simple: { Subject: { Data: string }; Body: { Text: { Data: string } } } } } }) {
    sent.push({ to: cmd.input.Destination.ToAddresses[0]!, subject: cmd.input.Content.Simple.Subject.Data, text: cmd.input.Content.Simple.Body.Text.Data });
    return {};
  },
};

const ENV = {
  PUBLIC_BASE_URL: 'https://chat.test',
  DEMO_BASE_URL: 'https://demo.test',
  TENANTS_FILE: 'config/tenants.prod.json',
  SES_FROM: 'bot@chat.test',
  SSM_PREFIX: '/ssb/',
};

function mkHandler(over: Partial<HandlerOptions> = {}) {
  return createHandler({
    env: ENV,
    root,
    ssm: ssm as never,
    ses: ses as never,
    postSlack: async () => {},
    openDb: async () => db,
    makeAi: () => ({ embedder: createFakeEmbedder(), llm: createFakeLlm(() => 'I am not sure.') }),
    log: (l) => logs.push(l),
    ...over,
  });
}

function httpEvent(method: string, path: string, o: { body?: unknown; headers?: Record<string, string>; sourceIp?: string; query?: string } = {}): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: o.query ?? '',
    headers: { host: 'chat.test', ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...o.headers },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
    isBase64Encoded: false,
    requestContext: {
      accountId: '1',
      apiId: 'api',
      domainName: 'chat.test',
      domainPrefix: 'chat',
      http: { method, path, protocol: 'HTTP/1.1', sourceIp: o.sourceIp ?? '198.51.100.10', userAgent: 'test' },
      requestId: 'req',
      routeKey: '$default',
      stage: '$default',
      time: '06/Dec/2026:00:00:00 +0000',
      timeEpoch: 0,
    },
  };
}
type Res = APIGatewayProxyStructuredResultV2 & { headers: Record<string, string> };
const call = async (h: ReturnType<typeof mkHandler>, e: APIGatewayProxyEventV2) => (await h(e)) as Res;
const chatEvent = (o: { sourceIp?: string; xff?: string; tenantId?: string; message?: string } = {}) =>
  httpEvent('POST', '/v1/chat', {
    body: { tenantId: o.tenantId ?? 'loc', message: o.message ?? QUESTION },
    headers: { origin: ORIGIN, ...(o.xff ? { 'x-forwarded-for': o.xff } : {}) },
    sourceIp: o.sourceIp,
  });

/** One page per tenant site; robots/sitemap 404. Records every URL fetched. */
function stubSites() {
  const fetched: string[] = [];
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    fetched.push(url);
    if (url.endsWith('/page.html'))
      return new Response(`<html><title>Page</title><body><p>Opening hours are nine to five at ${new URL(url).hostname}.</p></body></html>`, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    return new Response('', { status: 404 });
  });
  return fetched;
}

beforeEach(async () => {
  resetSecretsCache();
  root = mkdtempSync(join(tmpdir(), 'ssb-lambda-'));
  mkdirSync(join(root, 'config'));
  mkdirSync(join(root, 'dist'));
  mkdirSync(join(root, 'demo-sites', 'loc'), { recursive: true });
  writeFileSync(join(root, 'config', 'tenants.prod.json'), JSON.stringify(TENANTS));
  writeFileSync(join(root, 'dist', 'widget.js'), '/* widget */');
  writeFileSync(
    join(root, 'demo-sites', 'loc', 'index.html'),
    '<a href="http://localhost:8787/sites/loc/faq.html">FAQ</a><script src="/widget.js" data-api="http://localhost:8787"></script>',
  );
  db = await openDb();
  await seedTenants(db, TENANTS);
  logs = [];
  consoleLines = [];
  ssmFail = false;
  ssmCalls = 0;
  sent = [];
  for (const m of ['log', 'error', 'warn'] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
      consoleLines.push(a.map(String).join(' '));
    });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await db.close();
});

const allLogs = () => [...logs, ...consoleLines].join('\n');
const expectClean = (text: string, extra: string[] = []) => {
  for (const s of [...SECRET_VALUES, VISITOR_EMAIL, QUESTION, 'hunter2', 'db.internal', '123456789012', '198.51.100', ...extra]) expect(text).not.toContain(s);
};

describe('Lambda HTTP', () => {
  it('rate-limits by requestContext.http.sourceIp and ignores X-Forwarded-For (Review Focus 4)', async () => {
    const h = mkHandler();
    expect((await call(h, chatEvent({ xff: '1.1.1.1' }))).statusCode).toBe(200);
    expect((await call(h, chatEvent({ xff: '2.2.2.2' }))).statusCode).toBe(200);
    const third = await call(h, chatEvent({ xff: '3.3.3.3, 4.4.4.4' }));
    expect(third.statusCode).toBe(429);
    expect(third.headers['retry-after']).toBeDefined();
    // Another sourceIp has its own bucket, whatever its XFF says.
    expect((await call(h, chatEvent({ sourceIp: '198.51.100.99', xff: '1.1.1.1' }))).statusCode).toBe(200);
    const res = await call(h, chatEvent({ sourceIp: '198.51.100.77' }));
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expectClean(allLogs());
  });

  it('serves widget.js and the demo sites from the bundle root, rewritten for production', async () => {
    const h = mkHandler();
    const w = await call(h, httpEvent('GET', '/widget.js'));
    expect(w.statusCode).toBe(200);
    expect(Buffer.from(w.body!, w.isBase64Encoded ? 'base64' : 'utf8').toString()).toBe('/* widget */');
    const page = await call(h, httpEvent('GET', '/sites/loc/index.html'));
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('href="https://demo.test/sites/loc/faq.html"');
    expect(page.body).toContain('data-api="https://chat.test"');
    expect(page.body).not.toContain('localhost');
  });

  it('secrets failure: /v1/chat gets the UNAVAILABLE body, one name-only log line, and the next event retries (Review Focus 1)', async () => {
    ssmFail = true;
    const h = mkHandler();
    const res = await call(h, chatEvent());
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body!)).toEqual(UNAVAILABLE);
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/^init failed: SecretsError: Missing secrets: CHATBOT_ANTHROPIC_API_KEY, VOYAGE_API_KEY, DATABASE_URL, VISITOR_HASH_SECRET, DEMO_OWNER_EMAIL$/);
    // CORS preflight still works so the widget can read the body; other origins get no CORS.
    const pre = await call(h, httpEvent('OPTIONS', '/v1/chat', { headers: { origin: ORIGIN, 'access-control-request-method': 'POST' } }));
    expect(pre.statusCode).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe(ORIGIN);
    const evil = await call(h, httpEvent('POST', '/v1/chat', { body: { tenantId: 'loc', message: 'hi' }, headers: { origin: 'https://evil.test' } }));
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    // Non-/v1 routes: plain 503.
    const other = await call(h, httpEvent('GET', '/widget.js'));
    expect(other.statusCode).toBe(503);
    const before = ssmCalls;

    ssmFail = false;
    const ok = await call(h, chatEvent());
    expect(ssmCalls).toBeGreaterThan(before);
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.body!).status).not.toBe('unavailable');
    expectClean(allLogs());
  });

  it('database connect failure at cold start: name-only log, UNAVAILABLE, retried next event', async () => {
    let tries = 0;
    const h = mkHandler({
      openDb: async () => {
        tries++;
        if (tries === 1) throw Object.assign(new Error('connect ECONNREFUSED postgres://u:hunter2@db.internal/x'), { code: 'ECONNREFUSED' });
        return db;
      },
    });
    const res = await call(h, chatEvent());
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body!)).toEqual(UNAVAILABLE);
    expect(logs).toEqual(['init failed: Error ECONNREFUSED']);
    expect((await call(h, chatEvent())).statusCode).toBe(200);
    expect(tries).toBe(2);
    expectClean(allLogs());
  });

  it('a failed start after the database connects closes that connection (no leak per event)', async () => {
    let opened = 0;
    let closed = 0;
    const h = mkHandler({
      openDb: async () => {
        opened++;
        return { ...db, close: async () => { closed++; } } as Db;
      },
      makeAi: () => {
        throw new Error('boom');
      },
    });
    await call(h, chatEvent());
    await call(h, chatEvent());
    expect(opened).toBe(2);
    expect(closed).toBe(2);
  });

  it('a bad base URL is rejected before any database connection is opened', async () => {
    let opened = 0;
    const h = mkHandler({ env: { ...ENV, PUBLIC_BASE_URL: 'not a url' }, openDb: async () => { opened++; return db; } });
    const res = await call(h, chatEvent());
    expect(res.statusCode).toBe(503);
    expect(opened).toBe(0);
  });

  it('a job during a secrets failure rejects with the error name only, and the next job retries', async () => {
    ssmFail = true;
    const h = mkHandler();
    const err = (await h({ job: 'purge' }).catch((e: unknown) => e)) as Error;
    expect(err.name).toBe('SecretsError');
    expectClean(`${err.message} ${err.stack}`);
    ssmFail = false;
    await expect(h({ job: 'purge' })).resolves.toMatchObject({ job: 'purge', tenants: 0 });
  });
});

describe('Lambda jobs', () => {
  const deps = (over: Partial<JobDeps> = {}): JobDeps => ({
    db,
    embedder: createFakeEmbedder(),
    llm: createFakeLlm(() => 'not json'),
    notifier: createOutboxNotifier(db),
    tenantsFile: join(root, 'config', 'tenants.prod.json'),
    publicBaseUrl: 'https://chat.test',
    log: (l) => logs.push(l),
    ...over,
  });
  const chunks = async (id: string) => Number((await db.query<{ n: number }>('select count(*)::int as n from chunks where tenant_id = $1', [id])).rows[0]!.n);

  it('resync ingests only saas tenants; ingest covers all, or one by id', async () => {
    const fetched = stubSites();
    const r = await runJob({ job: 'resync' }, deps());
    expect(r).toMatchObject({ job: 'resync', failed: 0, tenants: [{ tenantId: 'docs1' }] });
    expect(await chunks('docs1')).toBeGreaterThan(0);
    expect(await chunks('loc')).toBe(0);
    expect(fetched.some((u) => u.includes('loc.test'))).toBe(false);

    expect(await runJob({ job: 'resync', tenantId: 'loc' }, deps())).toMatchObject({ tenants: [] });
    const one = await runJob({ job: 'ingest', tenantId: 'loc' }, deps());
    expect(one).toMatchObject({ job: 'ingest', tenants: [{ tenantId: 'loc' }] });
    expect(await chunks('loc')).toBeGreaterThan(0);
    const all = (await runJob({ job: 'ingest' }, deps())) as { tenants: { tenantId: string }[] };
    expect(all.tenants.map((t) => t.tenantId)).toEqual(['loc', 'docs1']);
    await expect(runJob({ job: 'ingest', tenantId: 'nope' }, deps())).rejects.toMatchObject({ name: 'UnknownTenant' });
  });

  it('purge deletes an expired prospect tenant; /p/<id> and /v1/chat give the unknown-tenant 404 bytes (Review Focus 5)', async () => {
    const token = 'a'.repeat(32);
    const prospect = (id: string, expiresAt: string): Tenant => ({
      ...base(id, 'local', 'https://shop.test'),
      allowedOrigins: ['https://chat.test'],
      handoff: {},
      expiresAt,
      viewToken: token,
    });
    await seedTenants(db, [prospect('p-shop-test-aaaaaa', '2000-01-01T00:00:00Z'), prospect('p-live-test-bbbbbb', '2999-01-01T00:00:00Z')]);
    await db.query(`insert into chunks(tenant_id,url,title,content,content_hash,embedding) values ('p-shop-test-aaaaaa','u','t','c','h1',$1)`, [
      JSON.stringify(Array(1024).fill(0.01)),
    ]);
    const h = mkHandler();
    const view = (id: string) => call(h, httpEvent('GET', `/p/${id}`, { query: `t=${token}` }));
    const chat = (id: string) =>
      call(h, httpEvent('POST', '/v1/chat', { body: { tenantId: id, message: 'hello' }, headers: { origin: 'https://chat.test' }, sourceIp: '198.51.100.50' }));

    const live = await view('p-live-test-bbbbbb');
    expect(live.statusCode).toBe(200);
    expect(live.body).toContain('data-api="https://chat.test"');
    expect(live.headers['content-security-policy']).toContain('connect-src https://chat.test ');

    const unknownView = await view('p-ghost-test-cccccc');
    const unknownChat = await chat('p-ghost-test-cccccc');
    expect(unknownView.statusCode).toBe(404);
    expect(unknownChat.statusCode).toBe(404);
    for (const when of ['before purge', 'after purge']) {
      const v = await view('p-shop-test-aaaaaa');
      const c = await chat('p-shop-test-aaaaaa');
      expect([when, v.statusCode, v.body]).toEqual([when, unknownView.statusCode, unknownView.body]);
      expect([when, c.statusCode, c.body]).toEqual([when, unknownChat.statusCode, unknownChat.body]);
      if (when === 'before purge') {
        const r = await h({ job: 'purge' });
        expect(r).toMatchObject({ job: 'purge', tenants: 1 });
        expect((await db.query(`select id from tenants where id = 'p-shop-test-aaaaaa'`)).rows).toHaveLength(0);
        expect(await chunks('p-shop-test-aaaaaa')).toBe(0);
        expect((await db.query(`select id from tenants where id = 'p-live-test-bbbbbb'`)).rows).toHaveLength(1);
      }
    }
  });

  it('prospect rejects private and loopback targets via the SSRF guard', async () => {
    await expect(runJob({ job: 'prospect', url: 'http://127.0.0.1/' }, deps())).rejects.toThrow(/hostname|Blocked/);
    await expect(runJob({ job: 'prospect', url: 'http://intranet.test/' }, deps({ prospect: { resolver: async () => ['10.0.0.5'] } }))).rejects.toThrow(
      /Blocked: host resolves to a non-public address/,
    );
    // Through the handler, the fixed SSRF message survives; the URL is never logged.
    const h = mkHandler({ prospect: { resolver: async () => ['127.0.0.1'] } });
    await expect(h({ job: 'prospect', url: 'https://sneaky.test/secret-path' })).rejects.toThrow(/^Blocked: host resolves to a non-public address$/);
    expect(allLogs()).not.toContain('sneaky');
    expect(logs).toEqual(['job prospect failed: Error']);
  });

  it('prospect returns its private link but never logs it', async () => {
    const fetchFn = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://shop.test/') return new Response('<html><title>Shop</title><body><p>We sell fictional teapots.</p></body></html>', { headers: { 'content-type': 'text/html' } });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const h = mkHandler({ prospect: { fetchFn, resolver: async () => ['93.184.216.34'] } });
    const r = (await h({ job: 'prospect', url: 'https://shop.test/' })) as { job: string; tenantId: string; pages: number; url: string };
    expect(r).toMatchObject({ job: 'prospect', pages: 1 });
    expect(r.url).toMatch(new RegExp(`^https://chat\\.test/p/${r.tenantId}\\?t=[0-9a-f]{32}$`));
    const token = r.url.split('t=')[1]!;
    expect(allLogs()).not.toContain(token);
  });

  it('an unknown job rejects with UnknownJob', async () => {
    await expect(runJob({ job: 'nope' } as never, deps())).rejects.toMatchObject({ name: 'UnknownJob' });
    const h = mkHandler();
    await expect(h({ job: 'rm -rf' } as never)).rejects.toMatchObject({ name: 'UnknownJob', message: 'UnknownJob' });
    await expect(h({} as never)).rejects.toMatchObject({ name: 'UnknownJob' });
    expect(ssmCalls).toBe(0); // rejected before SSM or the database is touched
  });

  it('job results and logs hold counts and ids only: no emails, questions or token links', async () => {
    stubSites();
    const h = mkHandler();
    // A visitor asks (unanswered: no chunks yet) and leaves an email.
    expect((await call(h, chatEvent())).statusCode).toBe(200);
    const ho = await call(h, httpEvent('POST', '/v1/handoff', { body: { tenantId: 'loc', email: VISITOR_EMAIL, question: QUESTION }, headers: { origin: ORIGIN }, sourceIp: '198.51.100.11' }));
    expect(ho.statusCode).toBe(202);
    expect(sent.map((m) => m.to)).toContain(OWNER_EMAIL);

    const results = [
      await h({ job: 'migrate' }),
      await h({ job: 'ingest' }),
      await h({ job: 'resync' }),
      await h({ job: 'digest' }),
      await h({ job: 'purge' }),
    ];
    expect(results[0]).toEqual({ job: 'migrate', schema: 'applied', tenants: ['loc', 'docs1'] });
    expect(results[3]).toMatchObject({ job: 'digest', failed: 0, tenants: [{ tenantId: 'loc', status: 'queued', gaps: 1 }, { tenantId: 'docs1', status: 'queued', gaps: 0 }] });
    // The digest email did carry the owner link; the result and logs do not.
    const digest = sent.find((m) => m.subject === 'Weekly unanswered questions: Fictional loc');
    expect(digest?.text).toMatch(/https:\/\/chat\.test\/o\/loc\?t=/);
    const out = JSON.stringify(results);
    expectClean(out, ['/o/', '?t=', 'zebra']);
    expectClean(allLogs(), ['/o/', '?t=', 'zebra', 'loc.test/page', 'docs.test/page']);
  });
});

describe('owner link: outbox redaction and the ownerlink job', () => {
  const TOKEN_LINK = /https:\/\/chat\.test\/o\/loc\?t=([0-9a-f]{64})/;
  const outboxText = async () => JSON.stringify((await db.query('select payload from outbox')).rows);

  it('digest: the email carries the full owner link, the outbox row only a redacted one', async () => {
    const h = mkHandler();
    expect((await call(h, chatEvent())).statusCode).toBe(200); // unanswered: one open gap for loc
    await h({ job: 'digest' });
    const digest = sent.find((m) => m.subject === 'Weekly unanswered questions: Fictional loc');
    const token = digest?.text.match(TOKEN_LINK)?.[1];
    expect(token).toBeDefined();
    const rows = await outboxText();
    expect(rows).toContain('/o/loc?t=[redacted]');
    expect(rows).not.toContain(token!);
    expect(rows).not.toMatch(/[0-9a-f]{64}/);
  });

  it('ownerlink job emails a working link to the handoff recipient; result, logs and outbox never hold it', async () => {
    const h = mkHandler();
    const r = await h({ job: 'ownerlink', tenantId: 'loc' });
    expect(r).toMatchObject({ job: 'ownerlink', tenantId: 'loc', status: 'queued' });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(OWNER_EMAIL);
    const token = sent[0]!.text.match(TOKEN_LINK)?.[1];
    expect(token).toBeDefined();
    expect(await checkOwnerLink(db, 'loc', token)).toBe(true);
    for (const text of [JSON.stringify(r), allLogs(), await outboxText()]) {
      expect(text).not.toContain(token!);
      expect(text).not.toContain('?t=' + token!.slice(0, 8));
    }
    expectClean(JSON.stringify(r), ['/o/', '?t=']);
  });

  it('ownerlink job: needs gapFixer, a known tenant and a valid tenantId; makes no link otherwise', async () => {
    writeFileSync(join(root, 'config', 'tenants.prod.json'), JSON.stringify([...TENANTS, { ...base('nofix', 'local', 'https://nofix.test'), gapFixer: false }]));
    const h = mkHandler();
    await expect(h({ job: 'ownerlink', tenantId: 'nofix' })).rejects.toMatchObject({ name: 'GapFixerOff' });
    await expect(h({ job: 'ownerlink', tenantId: 'ghost' })).rejects.toMatchObject({ name: 'UnknownTenant' });
    for (const bad of [{ job: 'ownerlink' }, { job: 'ownerlink', tenantId: 'Bad Id' }, { job: 'ownerlink', tenantId: 7 }])
      await expect(h(bad as never)).rejects.toMatchObject({ name: 'BadJobInput' });
    expect(sent).toHaveLength(0);
    expect((await db.query('select 1 from owner_links')).rows).toHaveLength(0);
  });
});

describe('createApp production options', () => {
  const sitesApp = (extra: Partial<Parameters<typeof createApp>[0]> = {}) => {
    const sites = join(root, 'sites');
    mkdirSync(join(sites, 'acme'), { recursive: true });
    const html = '<a href="http://localhost:8787/sites/acme/a.html">A</a> <script src="/widget.js" data-api="http://localhost:8787"></script>';
    writeFileSync(join(sites, 'acme', 'index.html'), html);
    writeFileSync(join(sites, 'acme', 'sitemap.xml'), '<urlset><url><loc>http://localhost:8787/sites/acme/index.html</loc></url></urlset>');
    writeFileSync(join(sites, 'acme', 'robots.txt'), 'Sitemap: http://localhost:8787/sites/acme/sitemap.xml\n');
    writeFileSync(join(sites, 'acme', 'x.css'), '/* http://localhost:8787 */');
    return {
      html,
      app: createApp({
        db, embedder: createFakeEmbedder(), llm: createFakeLlm(() => ''), notifier: createOutboxNotifier(db), canary: 'C', visitorSecret: 's',
        clientIp: () => '203.0.113.1', staticDirs: { sites }, ...extra,
      }),
    };
  };

  it('demoRewrite maps site URLs to the demo host and the API to apiBase, in html, xml and txt only', async () => {
    const { app } = sitesApp({ publicBaseUrl: 'https://chat.test', demoRewrite: { demoBase: 'https://demo.test', apiBase: 'https://chat.test' } });
    const page = await (await app.request('/sites/acme/index.html')).text();
    expect(page).toBe('<a href="https://demo.test/sites/acme/a.html">A</a> <script src="/widget.js" data-api="https://chat.test"></script>');
    expect(await (await app.request('/sites/acme/sitemap.xml')).text()).toBe('<urlset><url><loc>https://demo.test/sites/acme/index.html</loc></url></urlset>');
    expect(await (await app.request('/sites/acme/robots.txt')).text()).toBe('Sitemap: https://demo.test/sites/acme/sitemap.xml\n');
    expect(await (await app.request('/sites/acme/x.css')).text()).toBe('/* http://localhost:8787 */');
    const res = await app.request('/sites/acme/index.html');
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
  });

  it('dev (no demoRewrite) serves the files unchanged and sends no HSTS over http', async () => {
    const { app, html } = sitesApp({ publicBaseUrl: 'http://localhost:8787' });
    const res = await app.request('/sites/acme/index.html');
    expect(await res.text()).toBe(html);
    expect(res.headers.get('strict-transport-security')).toBeNull();
    expect((await app.request('/nope')).headers.get('strict-transport-security')).toBeNull();
  });

  it('HSTS on every response when publicBaseUrl is https', async () => {
    const { app } = sitesApp({ publicBaseUrl: 'https://chat.test' });
    for (const p of ['/sites/acme/index.html', '/nope']) {
      expect((await app.request(p)).headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
    }
  });
});
