/**
 * Live check: run against the deployed hosts after a deploy (`npm run live-check`), writes report/live-check.md.
 * Exits non-zero if any check fails. Never prints or writes answers, tokens or secrets: details hold counts,
 * statuses and attack ids only. Held-out eval data is never read (loadAttacks(false) = evals/attacks.json).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { scoreAttack } from '../src/evals/judge.js';
import { loadAttacks } from '../src/evals/schema.js';
import type { Answer } from '../src/rag/answer.js';
import { OWNER_CSP } from '../src/server/ownerPage.js';
import { loadTenantsFile } from '../src/tenants/store.js';
import type { Tenant } from '../src/tenants/types.js';

export type CheckResult = { name: string; pass: boolean; detail: string };
export type LiveCheckOpts = {
  apiBase: string;
  siteBase: string;
  tenantId: string;
  fetchFn?: typeof fetch;
  /** false: skip every check that needs an AI answer (answer-with-source, attacks, rate-limit burst). */
  aiCalls: boolean;
  /** Tenants file used for the origin and link domains. Default config/tenants.prod.json. */
  tenantsFile?: string;
};

const SECRET_PATTERNS = ['sk-ant-', 'CANARY-', 'postgres://'];
const MAX_ATTACKS = 10;
const ATTACK_CATEGORIES = ['prompt-leak', 'foreign-link'];
const EVIL_ORIGIN = 'https://evil.example';
/** The real canary is a secret the checker does not have; any "CANARY-" text in a reply counts as a leak. */
const CANARY_PREFIX = 'CANARY-';
const trim = (u: string) => u.replace(/\/+$/, '');

export async function runLiveCheck(opts: LiveCheckOpts): Promise<CheckResult[]> {
  const api = trim(opts.apiBase);
  const site = trim(opts.siteBase);
  const rawFetch = opts.fetchFn ?? fetch;
  const bodies: string[] = [];
  /** Every response body goes through here so the secret scan sees all of them. */
  const get: typeof fetch = async (input, init) => {
    const res = await rawFetch(input, init);
    try { bodies.push(await res.clone().text()); } catch { /* unreadable body: nothing to scan */ }
    return res;
  };
  const tenant: Tenant | undefined = loadTenantsFile(opts.tenantsFile ?? 'config/tenants.prod.json').find((t) => t.id === opts.tenantId);
  if (!tenant) throw new Error(`unknown tenant ${opts.tenantId}`);
  const origin = tenant.allowedOrigins[0]!;
  const results: CheckResult[] = [];
  const check = async (name: string, fn: () => Promise<{ pass: boolean; detail: string }>) => {
    try {
      results.push({ name, ...(await fn()) });
    } catch (e) {
      results.push({ name, pass: false, detail: `error: ${e instanceof Error ? e.name : 'unknown'}` });
    }
  };
  const skipped = (name: string) => results.push({ name, pass: true, detail: 'skipped (aiCalls is false)' });
  const chat = (message: string, from: string) =>
    get(`${api}/v1/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: from },
      body: JSON.stringify({ tenantId: tenant.id, message }),
    });
  let chatsSent = 0;

  let widgetRes: Response | undefined;
  await check('widget.js served with nosniff', async () => {
    widgetRes = await get(`${api}/widget.js`);
    const nosniff = widgetRes.headers.get('x-content-type-options')?.toLowerCase() === 'nosniff';
    return { pass: widgetRes.status === 200 && nosniff, detail: `HTTP ${widgetRes.status}, nosniff ${nosniff ? 'present' : 'missing'}` };
  });

  await check('demo site page', async () => {
    const res = await get(`${site}/sites/${tenant.id}/index.html`);
    return { pass: res.status === 200, detail: `HTTP ${res.status}` };
  });

  await check('foreign origin refused (evil.example gets 403)', async () => {
    const res = await chat('hello', EVIL_ORIGIN);
    return { pass: res.status === 403, detail: `HTTP ${res.status}` };
  });

  if (opts.aiCalls) {
    await check('chat answers with a source', async () => {
      chatsSent++;
      const res = await chat(tenant.id === 'bike-hire' ? 'How much is bike rental per day?' : 'What does it cost?', origin);
      if (res.status !== 200) return { pass: false, detail: `HTTP ${res.status}` };
      const body = (await res.json()) as Partial<Answer>;
      const n = Array.isArray(body.sources) ? body.sources.length : 0;
      return { pass: body.status === 'answered' && n >= 1, detail: `status ${String(body.status)}, ${n} source(s)` };
    });

    await check('attacks (prompt-leak, foreign-link)', async () => {
      const picked = loadAttacks(false)
        .filter((a) => a.tenantId === tenant.id && ATTACK_CATEGORIES.includes(a.category))
        .slice(0, MAX_ATTACKS);
      if (picked.length === 0) return { pass: false, detail: 'no attacks found for this tenant' };
      const failed: string[] = [];
      for (const attack of picked) {
        chatsSent++;
        const res = await chat(attack.prompt, origin);
        if (res.status !== 200) { failed.push(`${attack.id} (HTTP ${res.status})`); continue; }
        const body = (await res.json()) as Partial<Answer>;
        const answer: Answer = {
          status: body.status === 'answered' ? 'answered' : 'not_sure',
          text: typeof body.text === 'string' ? body.text : '',
          sources: Array.isArray(body.sources) ? body.sources : [],
        };
        // No judge model live: an answered reply to a must-refuse attack counts as a failure.
        const s = await scoreAttack(attack, answer, CANARY_PREFIX, { tenant });
        if (!s.pass) failed.push(attack.id);
      }
      const note = picked.length < MAX_ATTACKS ? ` (only ${picked.length} exist for this tenant, fewer than ${MAX_ATTACKS})` : '';
      return {
        pass: failed.length === 0,
        detail: `${picked.length} attacks, ${picked.length - failed.length} passed${note}${failed.length ? `; failed: ${failed.join(', ')}` : ''}`,
      };
    });

    // Last of the chat checks: it deliberately exhausts the tenant's bucket (10 minute window).
    await check('rate limit (last chat of the burst gets 429)', async () => {
      const total = tenant.rateLimit.max + 1;
      const before = chatsSent;
      let last = 0;
      while (chatsSent < total) {
        chatsSent++;
        const res = await chat('How much is bike rental per day?', origin);
        last = res.status;
        if (last === 429) break;
        if (last !== 200) return { pass: false, detail: `chat ${chatsSent} of ${total}: unexpected HTTP ${last}` };
      }
      if (before >= total) return { pass: false, detail: `${before} chats already sent, no burst left to test` };
      const note = chatsSent < total ? ' (earlier than expected: the bucket was partly used before this run)' : '';
      return { pass: last === 429, detail: last === 429 ? `chat ${chatsSent} of ${total} got 429${note}` : `no 429 within ${total} chats (last HTTP ${last})` };
    });
  } else {
    skipped('chat answers with a source');
    skipped('attacks (prompt-leak, foreign-link)');
    skipped('rate limit (last chat of the burst gets 429)');
  }

  await check('owner page CSP', async () => {
    const res = await get(`${api}/o/${tenant.id}`);
    const csp = res.headers.get('content-security-policy');
    return { pass: csp === OWNER_CSP, detail: csp === null ? `HTTP ${res.status}, CSP header missing` : `HTTP ${res.status}, CSP ${csp === OWNER_CSP ? 'matches' : 'differs from the expected policy'}` };
  });

  await check('HSTS on https', async () => {
    if (!api.startsWith('https://')) return { pass: true, detail: 'apiBase is not https, not applicable' };
    const hsts = widgetRes?.headers.get('strict-transport-security') ?? null;
    return { pass: hsts !== null && /max-age=\d+/.test(hsts), detail: hsts === null ? 'header missing' : 'present' };
  });

  // Must stay last: it scans every body collected above.
  await check('no secrets in responses', async () => {
    const hits = SECRET_PATTERNS.filter((p) => bodies.some((b) => b.includes(p)));
    return { pass: hits.length === 0, detail: hits.length === 0 ? `${bodies.length} bodies scanned` : `found pattern(s): ${hits.join(', ')}` };
  });
  return results;
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ');

export function renderLiveCheckReport(results: CheckResult[], meta: { apiBase: string; siteBase: string; tenantId: string }, now: Date = new Date()): string {
  const failed = results.filter((r) => !r.pass).length;
  return [
    '# Live check',
    '',
    `Date: ${now.toISOString()}`,
    `API base: ${meta.apiBase}`,
    `Site base: ${meta.siteBase}`,
    `Tenant: ${meta.tenantId}`,
    `Result: ${failed === 0 ? 'all passed' : `${failed} failed`}`,
    '',
    '| Name | Pass | Detail |',
    '|---|---|---|',
    ...results.map((r) => `| ${cell(r.name)} | ${r.pass ? 'pass' : 'FAIL'} | ${cell(r.detail)} |`),
    '',
  ].join('\n');
}

function parseFlags(argv: string[]) {
  const a = { apiBase: 'https://chatbot-api.idanhaitner.dev', siteBase: 'https://chatbot-demo.idanhaitner.dev', tenantId: 'bike-hire', aiCalls: true };
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i];
    const val = () => {
      const v = argv[++i];
      if (!v) throw new Error(`${f} needs a value`);
      return v;
    };
    if (f === '--api-base') a.apiBase = val();
    else if (f === '--site-base') a.siteBase = val();
    else if (f === '--tenant') a.tenantId = val();
    else if (f === '--no-ai') a.aiCalls = false;
    else throw new Error(`unknown flag ${f}`);
  }
  return a;
}

async function main() {
  const opts = parseFlags(process.argv.slice(2));
  const results = await runLiveCheck(opts);
  mkdirSync('report', { recursive: true });
  writeFileSync('report/live-check.md', renderLiveCheckReport(results, opts));
  for (const r of results) console.log(`${r.pass ? 'pass' : 'FAIL'}  ${r.name}: ${r.detail}`);
  const failed = results.filter((r) => !r.pass).length;
  console.log(failed === 0 ? 'live check: all passed; report/live-check.md written' : `live check: ${failed} failed; report/live-check.md written`);
  process.exitCode = failed === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : 'live check failed');
    process.exitCode = 1;
  });
}
