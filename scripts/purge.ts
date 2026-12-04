import { mkdirSync } from 'node:fs';
import { openDb } from '../src/db/client.js';
import { purgeExpired } from '../src/notify/purge.js';

async function main() {
  mkdirSync('./data', { recursive: true });
  const db = await openDb('./data/pg');
  try {
    const r = await purgeExpired(db);
    console.log(`purge: handoffs ${r.handoffs}, rate_limits ${r.rateLimits}, outbox ${r.outbox}, tenants ${r.tenants}, owner_links ${r.ownerLinks}, gaps ${r.gaps}, owner_answers ${r.ownerAnswers}, page_suggestions ${r.pageSuggestions}`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
