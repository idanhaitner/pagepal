import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { openDb } from '../src/db/client.js';

const v = (x: number) => `[${Array.from({ length: 1024 }, (_, i) => (i === 0 ? x : 0)).join(',')}]`;

test('openDb creates schema and supports cosine search', async () => {
  const db = await openDb();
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
});

test('openDb is idempotent on the same data dir and keeps schema and data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ssb-db-'));
  try {
    const first = await openDb(dir);
    await first.query(`insert into tenants(id) values ('acme')`);
    await first.close();

    const second = await openDb(dir);
    const { rows } = await second.query<{ id: string }>(`select id from tenants`);
    expect(rows.map((r) => r.id)).toEqual(['acme']);
    const tables = await second.query<{ table_name: string }>(
      `select table_name from information_schema.tables where table_schema='public' order by 1`,
    );
    expect(tables.rows.map((r) => r.table_name)).toEqual(
      ['chunks', 'gaps', 'handoffs', 'messages', 'outbox', 'owner_answers', 'owner_links', 'owner_sessions', 'page_suggestions', 'provider_usage', 'rate_limits', 'tenants', 'topics', 'usage'],
    );
    await second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('round 1 tables exist and messages.gap_id is present; reopening is idempotent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ssb-db-gap-'));
  try {
    for (let i = 0; i < 2; i++) {
      const db = await openDb(dir);
      const cols = await db.query<{ column_name: string }>(
        `select column_name from information_schema.columns where table_name='messages' and column_name='gap_id'`,
      );
      expect(cols.rows).toHaveLength(1);
      await db.query(`insert into gaps(tenant_id,label) values ('t','l')`);
      await db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
