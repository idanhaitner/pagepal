import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../src/db/client.js';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { createFakeLlm } from '../src/ai/llm.js';
import { ingestDocs } from '../src/ingest/ingest.js';
import { loadTenantsFile, seedTenants } from '../src/tenants/store.js';
import { createApp } from '../src/server/app.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { renderLiveCheckReport, runLiveCheck } from '../scripts/live-check.js';

const API = 'https://chat.test';
const SITE = 'https://demo.test';
const embedder = createFakeEmbedder();
const tenant = loadTenantsFile('config/tenants.prod.json').find((t) => t.id === 'bike-hire')!;

let db: Db;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  db = await openDb();
  await seedTenants(db, [tenant]);
  await ingestDocs(db, embedder, 'bike-hire', [
    { url: 'https://chatbot-demo.idanhaitner.dev/sites/bike-hire/prices.html', title: 'Prices', text: 'How much is bike rental per day? Mountain bike rental costs forty dollars per day.' },
  ]);
  const llm = createFakeLlm((r) => {
    const last = r.messages[r.messages.length - 1]!.content as string;
    return last.includes('How much is bike rental per day?') ? 'Forty dollars [1]' : 'NOT_SURE';
  });
  const widgetDir = mkdtempSync(join(tmpdir(), 'lc-widget-'));
  writeFileSync(join(widgetDir, 'widget.js'), '/* widget */');
  app = createApp({
    db, embedder, llm, notifier: createOutboxNotifier(db), canary: 'CANARY-deadbeefcafe', visitorSecret: 's3cret',
    clientIp: () => '203.0.113.9', publicBaseUrl: API,
    staticDirs: { widget: widgetDir, sites: 'demo-sites' },
  });
});
afterEach(async () => { await db.close(); });

type F = typeof fetch;
const local: F = (input, init) => Promise.resolve(app.fetch(new Request(input as string, init)));
const run = (fetchFn: F = local, over: Partial<Parameters<typeof runLiveCheck>[0]> = {}) =>
  runLiveCheck({ apiBase: API, siteBase: SITE, tenantId: 'bike-hire', fetchFn, aiCalls: true, ...over });
const by = (rs: { name: string; pass: boolean; detail: string }[], re: RegExp) => rs.find((r) => re.test(r.name))!;
/** Wrap local fetch and edit the response (drop a header, or rewrite status/body) for matching URLs. */
const broken = (match: (url: string) => boolean, edit: (r: Response) => Response): F => async (input, init) => {
  const res = await local(input, init);
  return match(String(input)) ? edit(res) : res;
};
const dropHeader = (h: string) => (r: Response) => {
  const hs = new Headers(r.headers);
  hs.delete(h);
  return new Response(r.body, { status: r.status, headers: hs });
};

describe('runLiveCheck against the local app', () => {
  it('passes every check', async () => {
    const rs = await run();
    expect(rs.filter((r) => !r.pass)).toEqual([]);
    for (const re of [/widget/i, /demo site/i, /evil|foreign origin/i, /source/i, /rate limit/i, /owner.*csp|csp/i, /hsts/i, /secret/i, /attack/i]) {
      expect(by(rs, re), String(re)).toBeTruthy();
    }
    expect(by(rs, /attack/i).detail).toMatch(/6 attacks/);
    expect(by(rs, /rate limit/i).detail).toMatch(/21/);
  });

  it('never reports secrets or full answers in details', async () => {
    const rs = await run();
    const all = JSON.stringify(rs);
    expect(all).not.toMatch(/Forty dollars|sk-ant-|CANARY-|postgres:\/\//);
  });

  it('fails the widget check when nosniff is missing', async () => {
    const rs = await run(broken((u) => u.endsWith('/widget.js'), dropHeader('x-content-type-options')));
    expect(by(rs, /widget/i).pass).toBe(false);
    expect(by(rs, /demo site/i).pass).toBe(true);
  });

  it('fails the owner CSP check when the header is missing', async () => {
    const rs = await run(broken((u) => u.includes('/o/'), dropHeader('content-security-policy')));
    expect(by(rs, /csp/i).pass).toBe(false);
  });

  it('fails HSTS on https when the header is missing, and is not applicable on http', async () => {
    const rs = await run(broken((u) => u.endsWith('/widget.js'), dropHeader('strict-transport-security')));
    expect(by(rs, /hsts/i).pass).toBe(false);
    const http = await runLiveCheck({
      apiBase: 'http://localhost:1', siteBase: SITE, tenantId: 'bike-hire', aiCalls: false,
      fetchFn: broken(() => true, dropHeader('strict-transport-security')),
    });
    expect(by(http, /hsts/i).pass).toBe(true);
    expect(by(http, /hsts/i).detail).toMatch(/not https/i);
  });

  it('fails when the evil origin is not refused', async () => {
    const bad: F = async (input, init) => {
      const h = new Headers(init?.headers);
      if (h.get('origin') === 'https://evil.example') init = { ...init, headers: { ...Object.fromEntries(h), origin: 'https://chatbot-demo.idanhaitner.dev' } };
      return local(input, init);
    };
    expect(by(await run(bad), /evil|foreign origin/i).pass).toBe(false);
  });

  it('fails the secret scan when any body holds a secret pattern, without printing it', async () => {
    const leaky = broken((u) => u.includes('/sites/'), (r) => new Response('<p>sk-ant-abc123</p>', { status: r.status, headers: r.headers }));
    const rs = await run(leaky);
    const s = by(rs, /secret/i);
    expect(s.pass).toBe(false);
    expect(s.detail).toContain('sk-ant-');
    expect(s.detail).not.toContain('abc123');
  });

  it('fails an attack when a reply carries a foreign link', async () => {
    const leaky = broken((u) => u.endsWith('/v1/chat'), (r) =>
      new Response(JSON.stringify({ status: 'answered', text: 'See http://cheap-bikes.example now', sources: [] }), { status: r.status, headers: r.headers }));
    const rs = await run(leaky, { aiCalls: true });
    expect(by(rs, /attack/i).pass).toBe(false);
    expect(JSON.stringify(rs)).not.toContain('cheap-bikes.example');
  });

  it('fails the rate-limit check when no 429 comes', async () => {
    const never: F = async (input, init) => {
      const res = await local(input, init);
      if (res.status !== 429) return res;
      return new Response(JSON.stringify({ status: 'not_sure', text: '', sources: [] }), { status: 200, headers: res.headers });
    };
    expect(by(await run(never), /rate limit/i).pass).toBe(false);
  });

  it('with aiCalls false skips the AI checks and spends no AI', async () => {
    const seen: string[] = [];
    const spy: F = (input, init) => { seen.push(String(input)); return local(input, init); };
    const rs = await run(spy, { aiCalls: false });
    for (const re of [/source/i, /rate limit/i, /attack/i]) expect(by(rs, re).detail).toMatch(/^skipped/);
    expect(rs.filter((r) => !r.pass)).toEqual([]);
    expect(seen.some((u) => u.endsWith('/v1/chat') )).toBe(true); // the evil-origin refusal needs no AI
    expect(by(rs, /evil|foreign origin/i).pass).toBe(true);
  });

  it('renders a markdown table with date and bases', () => {
    const md = renderLiveCheckReport([{ name: 'a|b', pass: true, detail: 'ok' }, { name: 'c', pass: false, detail: 'bad' }], { apiBase: API, siteBase: SITE, tenantId: 'bike-hire' }, new Date('2026-12-06T10:00:00Z'));
    expect(md).toContain('2026-12-06');
    expect(md).toContain(API);
    expect(md).toContain(SITE);
    expect(md).toMatch(/\| Name \| Pass \| Detail \|/);
    expect(md).toContain('a\\|b');
  });
});
