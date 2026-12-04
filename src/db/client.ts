import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';

export type Db = {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
};

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

/** Open a PGlite database (in-memory when no dir is given) with pgvector and the schema applied. Idempotent. */
export async function openDb(dataDir?: string): Promise<Db> {
  const pg = new PGlite(dataDir ?? 'memory://', { extensions: { vector } });
  await pg.waitReady;
  await pg.exec('create extension if not exists vector;');
  await pg.exec(schema);
  return {
    async query<T = any>(sql: string, params?: unknown[]) {
      const res = await pg.query<T>(sql, params);
      return { rows: res.rows };
    },
    async exec(sql: string) {
      await pg.exec(sql);
    },
    close: () => pg.close(),
  };
}
