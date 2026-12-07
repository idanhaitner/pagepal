import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { createTestSchema } from './pgTestDb.js';

const v = (x: number) => `[${Array.from({ length: 1024 }, (_, i) => (i === 0 ? x : 0)).join(',')}]`;

/** A persistent database location that can be opened, closed and reopened, then removed. */
type Store = { open(): Promise<Db>; cleanup(): Promise<void> };

const adapters: { name: string; skip: boolean; store(): Promise<Store> }[] = [
  {
    name: 'PGlite',
    skip: false,
    async store() {
      const dir = mkdtempSync(join(tmpdir(), 'ssb-db-'));
      return { open: () => openDb(dir), cleanup: async () => rmSync(dir, { recursive: true, force: true }) };
    },
  },
  {
    // Same assertions on real Postgres, so schema.sql is proven there too (CI job `postgres`).
    name: 'Postgres',
    skip: !process.env.TEST_DATABASE_URL,
    async store() {
      const schema = await createTestSchema(process.env.TEST_DATABASE_URL!);
      return { open: () => schema.openWithSchema(), cleanup: () => schema.drop() };
    },
  },
];

for (const adapter of adapters) {
  describe.skipIf(adapter.skip)(`db (${adapter.name})`, () => {
    test('opening creates schema and supports cosine search', async () => {
      const store = await adapter.store();
      try {
        const db = await store.open();
        await db.query(
          `insert into chunks(tenant_id,url,title,content,content_hash,embedding) values ('t','u','t','c','h1',$1),('t','u','t','c','h2',$2)`,
          [v(1), v(-1)],
        );
        const { rows } = await db.query<{ content_hash: string }>(
          `select content_hash from chunks order by embedding <=> $1 limit 1`,
          [v(1)],
        );
        expect(rows[0].content_hash).toBe('h1');
        await db.close();
      } finally {
        await store.cleanup();
      }
    });

    test('reopening the same store is idempotent and keeps schema and data', async () => {
      const store = await adapter.store();
      try {
        const first = await store.open();
        await first.query(`insert into tenants(id) values ('acme')`);
        await first.close();

        const second = await store.open();
        const { rows } = await second.query<{ id: string }>(`select id from tenants`);
        expect(rows.map((r) => r.id)).toEqual(['acme']);
        const tables = await second.query<{ table_name: string }>(
          `select table_name from information_schema.tables where table_schema=current_schema() order by 1`,
        );
        expect(tables.rows.map((r) => r.table_name)).toEqual(
          ['brand_logos', 'chunks', 'gaps', 'handoffs', 'image_cache', 'messages', 'outbox', 'owner_answers', 'owner_links', 'owner_sessions', 'page_suggestions', 'provider_usage', 'rate_limits', 'tenants', 'topics', 'usage'],
        );
        await second.close();
      } finally {
        await store.cleanup();
      }
    });

    test('round 1 tables exist and messages.gap_id is present; reopening is idempotent', async () => {
      const store = await adapter.store();
      try {
        for (let i = 0; i < 2; i++) {
          const db = await store.open();
          const cols = await db.query<{ column_name: string }>(
            `select column_name from information_schema.columns where table_schema=current_schema() and table_name='messages' and column_name='gap_id'`,
          );
          expect(cols.rows).toHaveLength(1);
          await db.query(`insert into gaps(tenant_id,label) values ('t','l')`);
          await db.close();
        }
      } finally {
        await store.cleanup();
      }
    });
  });
}
