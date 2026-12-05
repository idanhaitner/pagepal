// Test-only server for `npm run e2e` (playwright.config.ts starts it). Not part of the product and not reachable in
// production: it exists only as a script, and its hooks listen on a second loopback port, only when E2E_HOOKS=1.
// PGlite cannot be opened by two processes, so the test seeds and drives the db through these hooks.
import { createServer } from 'node:http';
import { buildWidget } from './build-widget.js';
import { loadDotEnv, missingAiEnv, missingEnvMessage } from '../src/server/demoEnv.js';
import { MissingEnvError, startDevServer, type DevServer } from '../src/server/devServer.js';
import { countChunks, ingestTenant } from '../src/ingest/tenant.js';
import { getTenant } from '../src/tenants/store.js';
import { updateGaps } from '../src/gaps/cluster.js';
import { buildGapDigest } from '../src/gaps/digest.js';

const TENANTS = ['bike-hire', 'pagestack'];
const HOOK_PORT = 8788;

// Fake mode only: the fake LLM writes no questions, so seed two pages per site (real mode generates them at ingest).
const SEED: Record<string, Record<string, string[]>> = {
  'bike-hire': {
    'prices.html': ['How much is an e-bike for a day?', 'Is there a family discount?', 'Do prices include a helmet?'],
    'deposits-id.html': ['What ID do I need for the deposit?', 'How do I get my deposit back?', 'Can I pay the deposit by card?'],
  },
  pagestack: {
    'plans.html': ["What's included in the Team plan?", 'Can I switch plans later?', 'Is there a free plan?'],
    'api-limits.html': ['What are the API rate limits?', 'What happens if I hit a limit?', 'Can I raise my limit?'],
  },
};

async function seedSuggestions(srv: DevServer) {
  for (const [tenant, pages] of Object.entries(SEED)) {
    for (const [page, questions] of Object.entries(pages)) {
      await srv.db.query(
        `insert into page_suggestions(tenant_id, url, content_hash, questions) values ($1, $2, 'e2e', $3::jsonb)
         on conflict (tenant_id, url) do update set questions = excluded.questions`,
        [tenant, `http://localhost:${srv.port}/sites/${tenant}/${page}`, JSON.stringify(questions)],
      );
    }
  }
}

function startHooks(srv: DevServer) {
  const hooks = createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? '/', 'http://localhost');
      const id = u.searchParams.get('tenant') ?? '';
      if (req.method !== 'POST' || u.pathname !== '/gaps' || !TENANTS.includes(id)) {
        res.writeHead(404).end();
        return;
      }
      // updateGaps over the last hour, then the digest (which creates the private owner link).
      const tenant = await getTenant(srv.db, id);
      if (!tenant) return void res.writeHead(404).end();
      const since = new Date(Date.now() - 3_600_000);
      await updateGaps(srv.db, srv.embedder, id, since);
      const d = await buildGapDigest(srv.db, srv.embedder, tenant, { since, baseUrl: `http://localhost:${srv.port}` });
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ link: d.link, text: d.text }));
    })().catch(() => res.writeHead(500).end());
  });
  hooks.listen(HOOK_PORT, '127.0.0.1');
}

async function main() {
  if (loadDotEnv()) console.log('Loaded .env');
  const missing = missingAiEnv(process.env);
  if (missing.length > 0) {
    console.error(missingEnvMessage(missing));
    process.exit(1);
  }
  await buildWidget();
  const srv = await startDevServer();
  const stop = async () => {
    await srv.close().catch(() => {});
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  for (const id of TENANTS) {
    if (!(await getTenant(srv.db, id))) continue;
    if ((await countChunks(srv.db, id)) > 0) continue;
    const r = await ingestTenant(srv.db, srv.embedder, id, srv.llm);
    console.log(`ingest ${id}: added ${r.added}${r.suggestions ? `, suggestions ${r.suggestions.kept} on ${r.suggestions.generated} pages` : ''}`);
  }
  if (srv.fakeAi) await seedSuggestions(srv);
  if (process.env.E2E_HOOKS === '1') startHooks(srv);
  console.log(`\nDemo ready${srv.fakeAi ? ' (fake AI)' : ''}`);
}

main().catch((e) => {
  console.error(e instanceof MissingEnvError ? e.message : e instanceof Error ? e.name : 'error');
  process.exit(1);
});
