// Test-only server for `npm run e2e` (playwright.config.ts starts it). Not part of the product and not reachable in
// production: it exists only as a script, and its hooks listen on a second loopback port, only when E2E_HOOKS=1.
// PGlite cannot be opened by two processes, so the test seeds and drives the db through these hooks.
import { createServer } from 'node:http';
import { FAKE_NOT_SURE_MARKER } from '../src/ai/demoLlm.js';
import { toVector } from '../src/ingest/ingest.js';
import { createHash, randomBytes } from 'node:crypto';
import { buildWidget } from './build-widget.js';
import { loadDotEnv, missingAiEnv, missingEnvMessage } from '../src/server/demoEnv.js';
import { MissingEnvError, startDevServer, type DevServer } from '../src/server/devServer.js';
import { countChunks, ingestTenant } from '../src/ingest/tenant.js';
import { getTenant } from '../src/tenants/store.js';
import { updateGaps } from '../src/gaps/cluster.js';
import { updateTopics } from '../src/insights/topics.js';
import { seedTenants } from '../src/tenants/store.js';
import { buildGapDigest } from '../src/gaps/digest.js';
import { HOOK_PORT, hookTenant } from './e2eHooks.js';

const TENANTS = ['bike-hire', 'pagestack'];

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

// Fake mode only: the fake embedder is lexical, so an off-site question never scores above MIN_SCORE and the product
// (correctly) treats it as off-topic: no email form. To still exercise the real on-topic not-sure + email flow, seed one
// decoy chunk per "uncovered" question the specs ask. It passes the score gate (same words), and the fake LLM answers
// NOT_SURE for it, so the answer path is the real one: retrieve, gate, LLM not-sure, localized reply plus handoff.
// Keep in sync with UNCOVERED / NATIVE_UNCOVERED (e2e/languages.spec.ts), `uncovered` (widget.spec.ts) and the owner-flow question (features.spec.ts) and the dashboard spec (dashboard.spec.ts).
const NOT_SURE_QUESTIONS: Record<string, string[]> = {
  'bike-hire': ['Is there a locker for my backpack?', 'Do you hire out dog trailers for bikes?', 'Is there a phone charging point in the shop?'],
  pagestack: [
    'Can I embed a Miro board in a page?',
    '¿Puedo insertar un tablero de Miro en una página?',
    'Puis-je intégrer un tableau Miro dans une page ?',
    'Kann ich ein Miro-Board in eine Seite einbetten?',
    'هل يمكنني تضمين لوحة Miro في صفحة؟',
  ],
};

async function seedNotSureDecoys(srv: DevServer) {
  for (const [tenant, questions] of Object.entries(NOT_SURE_QUESTIONS)) {
    const contents = questions.map((q) => `${FAKE_NOT_SURE_MARKER} ${q}`);
    const vectors = await srv.embedder.embed(contents, 'document');
    for (let i = 0; i < contents.length; i++) {
      const hash = createHash('sha256').update(`e2e-not-sure:${contents[i]}`).digest('hex');
      await srv.db.query(
        `insert into chunks(tenant_id, url, title, content, content_hash, embedding)
         values ($1, $2, 'Not covered', $3, $4, $5::vector) on conflict (tenant_id, content_hash) do nothing`,
        [tenant, `http://localhost:${srv.port}/sites/${tenant}/not-covered-${i}.html`, contents[i], hash, toVector(vectors[i]!)],
      );
    }
  }
}

function startHooks(srv: DevServer) {
  const hooks = createServer((req, res) => {
    void (async () => {
      // Loopback Host and the X-E2E-Hook header only (VS-15): no browser page can reach this hook.
      const prospect = hookTenant(req, TENANTS, '/prospect');
      if (prospect !== null) {
        // A private prospect demo (random-looking id and view token) cloned from the tenant, so the sample dashboard can be opened.
        const base = await getTenant(srv.db, prospect);
        if (!base) return void res.writeHead(404).end();
        const pid = `p-e2e-${randomBytes(3).toString('hex')}`;
        const viewToken = randomBytes(16).toString('hex');
        await seedTenants(srv.db, [{ ...base, id: pid, viewToken, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }]);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ path: `/p/${pid}/dashboard?t=${viewToken}` }));
        return;
      }
      const id = hookTenant(req, TENANTS);
      if (id === null) {
        res.writeHead(404).end();
        return;
      }
      // updateGaps and updateTopics over the last hour, then the digest (which creates the private owner link).
      const tenant = await getTenant(srv.db, id);
      if (!tenant) return void res.writeHead(404).end();
      const since = new Date(Date.now() - 3_600_000);
      await updateGaps(srv.db, srv.embedder, id, since);
      await updateTopics(srv.db, srv.embedder, id, since);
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
  if (srv.fakeAi) {
    await seedSuggestions(srv);
    await seedNotSureDecoys(srv);
  }
  if (process.env.E2E_HOOKS === '1') startHooks(srv);
  console.log(`\nDemo ready${srv.fakeAi ? ' (fake AI)' : ''}`);
}

main().catch((e) => {
  console.error(e instanceof MissingEnvError ? e.message : e instanceof Error ? e.name : 'error');
  process.exit(1);
});
