import { applySchema, openPgDb } from '../src/db/pg.js';

/** Apply src/db/schema.sql to the Postgres database in DATABASE_URL (idempotent). */
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const db = await openPgDb(url);
  try {
    await applySchema(db);
    console.log('schema applied');
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  // openPgDb already strips the URL and password from its errors; print the message only.
  console.error(`migrate failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
