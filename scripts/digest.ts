import { mkdirSync, readFileSync } from 'node:fs';
import { openDb } from '../src/db/client.js';
import { buildDigest } from '../src/digest/digest.js';
import { createOutboxNotifier } from '../src/notify/notifier.js';
import { getTenant, parseTenant, seedTenants } from '../src/tenants/store.js';
import { features } from '../src/tenants/types.js';

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function main() {
  const tenantId = process.argv[2];
  if (!tenantId) die('Usage: npm run digest -- <tenantId> [days=7]');
  const days = process.argv[3] === undefined ? 7 : Number(process.argv[3]);
  if (!Number.isFinite(days) || days <= 0) die('days must be a positive number');

  mkdirSync('./data', { recursive: true });
  const db = await openDb('./data/pg');
  try {
    const raw = JSON.parse(readFileSync(new URL('../config/tenants.json', import.meta.url), 'utf8')) as unknown;
    await seedTenants(db, (Array.isArray(raw) ? raw : (raw as { tenants: unknown[] }).tenants).map(parseTenant));
    const tenant = await getTenant(db, tenantId);
    if (!tenant) die(`Unknown or expired tenant: ${tenantId}`);
    if (!features(tenant.tier).digest) {
      console.log(`Digests are saas-only; ${tenant.id} is on the ${tenant.tier} tier. Nothing sent.`);
      return;
    }
    const since = new Date(Date.now() - days * 86_400_000);
    const { markdown, unanswered } = await buildDigest(db, tenant.id, since);
    await createOutboxNotifier(db).send('email', tenant.id, { kind: 'digest', to: tenant.handoff.email ?? null, markdown });
    console.log(`digest ${tenant.id}: ${unanswered.length} unanswered question(s) queued to outbox`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
