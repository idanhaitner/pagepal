import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { applySchema, openPgDb, pgTypes } from '../src/db/pg.js';
import type { Db } from '../src/db/client.js';

/** A throwaway Postgres schema, so parallel test files never see each other's tables. */
export async function createTestSchema(url: string) {
  const name = `t_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: url });
  try {
    await admin.connect();
    await admin.query(`create schema ${name}`);
  } finally {
    await admin.end().catch(() => {});
  }
  return {
    name,
    /** Open a Db whose search_path is this schema (then public, where the vector extension lives). */
    open: (): Promise<Db> =>
      openPgDb(url, { connect: () => new pg.Client({ connectionString: url, options: `-c search_path=${name},public`, types: pgTypes }) }),
    /** Open and apply the schema, mirroring what openDb does for PGlite. */
    async openWithSchema(): Promise<Db> {
      const db = await this.open();
      await applySchema(db);
      return db;
    },
    async drop() {
      const c = new pg.Client({ connectionString: url });
      try {
        await c.connect();
        await c.query(`drop schema if exists ${name} cascade`);
      } finally {
        await c.end().catch(() => {});
      }
    },
  };
}
