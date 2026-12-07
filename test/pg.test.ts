import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import pg from 'pg';
import { applySchema, openPgDb } from '../src/db/pg.js';
import type { Db } from '../src/db/client.js';
import { createTestSchema } from './pgTestDb.js';

const URL_ = process.env.TEST_DATABASE_URL ?? '';
const v = (x: number) => `[${Array.from({ length: 1024 }, (_, i) => (i === 0 ? x : i / 1024)).join(',')}]`;

type Call = { sql: string };

/** A minimal stand-in for pg.Client, so connection failures can be scripted. */
function fakeClient(behaviour: (sql: string, n: number) => unknown, log: Call[]) {
  let n = 0;
  const fake = {
    onError: undefined as undefined | ((e: Error) => void),
    async connect() {},
    async end() {},
    on(event: string, fn: (e: Error) => void) {
      if (event === 'error') fake.onError = fn;
      return fake;
    },
    async query(sql: string) {
      log.push({ sql });
      const out = behaviour(sql, n++);
      if (out instanceof Error) throw out;
      return { rows: out ?? [] };
    },
  };
  return fake as unknown as pg.Client;
}

const errCode = (code: string) => Object.assign(new Error(`boom ${code}`), { code });

describe.skipIf(!URL_)('Postgres adapter (TEST_DATABASE_URL)', () => {
  let schema: Awaited<ReturnType<typeof createTestSchema>>;
  let db: Db;

  beforeAll(async () => {
    schema = await createTestSchema(URL_);
    db = await schema.open();
  });
  afterAll(async () => {
    await db?.close();
    await schema?.drop();
  });

  test('applySchema twice succeeds', async () => {
    await applySchema(db);
    await applySchema(db);
    const { rows } = await db.query<{ n: string }>(
      `select count(*)::text as n from information_schema.tables where table_schema = current_schema()`,
    );
    expect(Number(rows[0].n)).toBe(16); // 16 tables since brand_logos (f6b51c3)
  });

  test('int8 and count(*) come back as numbers (PGlite parity); numeric stays a string', async () => {
    await applySchema(db);
    await db.query(`insert into provider_usage(provider, month, tokens, cost_usd) values ('voyage', '2026-01', 1234, 0.5)`);
    const { rows } = await db.query<{ n: unknown; tokens: unknown; cost: unknown; big: unknown }>(
      `select count(*) as n, max(tokens) as tokens, max(cost_usd) as cost, 9007199254740991::int8 as big from provider_usage`,
    );
    expect(rows[0]).toEqual({ n: 1, tokens: 1234, cost: expect.any(String), big: 9007199254740991 });
    // The default client factory parses int8 the same way, and the global pg.types is left alone.
    const plain = await openPgDb(URL_);
    try {
      const r = await plain.query<{ n: unknown }>('select count(*) as n from pg_namespace');
      expect(typeof r.rows[0].n).toBe('number');
    } finally {
      await plain.close();
    }
    expect(pg.types.getTypeParser(20, 'text')('5')).toBe('5');
  });

  test('a 1024-dim vector round-trips', async () => {
    await applySchema(db);
    const vec = v(0.5);
    await db.query(
      `insert into chunks(tenant_id,url,title,content,content_hash,embedding) values ('t','u','t','c','vec1',$1)`,
      [vec],
    );
    const { rows } = await db.query<{ e: string; d: number }>(
      `select embedding::text as e, vector_dims(embedding) as d from chunks where content_hash='vec1'`,
    );
    expect(rows[0].d).toBe(1024);
    const back = JSON.parse(rows[0].e) as number[];
    const want = JSON.parse(vec) as number[];
    expect(back).toHaveLength(1024);
    back.forEach((x, i) => expect(x).toBeCloseTo(want[i], 5));
  });

  test('begin + insert + rollback leaves no row', async () => {
    await applySchema(db);
    await db.exec('begin');
    await db.query(`insert into tenants(id) values ('rolled-back')`);
    await db.exec('rollback');
    const { rows } = await db.query(`select id from tenants where id='rolled-back'`);
    expect(rows).toHaveLength(0);
    // The connection is usable outside a transaction afterwards.
    await db.exec('begin');
    await db.query(`insert into tenants(id) values ('kept')`);
    await db.exec('commit');
    expect((await db.query(`select id from tenants where id='kept'`)).rows).toHaveLength(1);
  });

  test('ECONNRESET before send: one reconnect, the statement succeeds', async () => {
    const log: Call[] = [];
    let made = 0;
    const tdb = await openPgDb(URL_, {
      connect: () => {
        made++;
        return made === 1
          ? fakeClient(() => errCode('ECONNRESET'), log)
          : fakeClient(() => [{ ok: 1 }], log);
      },
    });
    const res = await tdb.query('select 1 as ok');
    expect(res.rows).toEqual([{ ok: 1 }]);
    expect(made).toBe(2);
    expect(log.map((c) => c.sql)).toEqual(['select 1 as ok', 'select 1 as ok']);
    await tdb.close();
  });

  test('ECONNRESET on an insert outside a transaction is rethrown, not retried (it may have run)', async () => {
    const log: Call[] = [];
    let made = 0;
    const tdb = await openPgDb(URL_, {
      connect: () => {
        made++;
        return fakeClient(
          (sql) => (sql.startsWith('with') ? new Error('Connection terminated unexpectedly') : errCode('ECONNRESET')),
          log,
        );
      },
    });
    await expect(tdb.query(`insert into tenants(id) values ('x')`)).rejects.toMatchObject({ code: 'ECONNRESET' });
    expect(made).toBe(1);
    expect(log).toHaveLength(1);
    // "Connection terminated" on a data-modifying CTE is not retried either.
    await expect(
      tdb.query(`with d as (delete from tenants returning id) select * from d`),
    ).rejects.toThrow(/Connection terminated/);
    expect(made).toBe(2); // the lost connection is replaced for the next statement, but the CTE ran only once
    expect(log).toHaveLength(2);
    await tdb.close();
  });

  test('a client that reports not queryable before the write is replaced and the write retried once', async () => {
    const log: Call[] = [];
    let made = 0;
    const tdb = await openPgDb(URL_, {
      connect: () => {
        made++;
        return made === 1
          ? fakeClient(() => new Error('Client was closed and is not queryable'), log)
          : fakeClient(() => [], log);
      },
    });
    await tdb.query(`insert into tenants(id) values ('y')`);
    expect(made).toBe(2);
    await tdb.close();
  });

  test("an 'error' event between statements sends the next statement to a new client", async () => {
    const clients: ReturnType<typeof fakeClient>[] = [];
    const seen: string[] = [];
    const tdb = await openPgDb(URL_, {
      connect: () => {
        const id = clients.length;
        const c = fakeClient((sql) => {
          seen.push(`${id}:${sql}`);
          return [];
        }, []);
        clients.push(c);
        return c;
      },
    });
    await tdb.query('select 1');
    (clients[0] as unknown as { onError: (e: Error) => void }).onError(new Error('idle drop'));
    await tdb.query(`insert into tenants(id) values ('z')`);
    expect(clients).toHaveLength(2);
    expect(seen).toEqual(['0:select 1', `1:insert into tenants(id) values ('z')`]);
    await tdb.close();
  });

  test('concurrent statements on a broken connection share one reconnect', async () => {
    const clients: ReturnType<typeof fakeClient>[] = [];
    const tdb = await openPgDb(URL_, {
      connect: () => {
        const c = fakeClient(() => [], []);
        clients.push(c);
        return c;
      },
    });
    (clients[0] as unknown as { onError: (e: Error) => void }).onError(new Error('idle drop'));
    await Promise.all([tdb.query('select 1'), tdb.query('select 2'), tdb.exec('select 3')]);
    expect(clients).toHaveLength(2);
    await tdb.close();
  });

  test('use after close throws instead of reconnecting', async () => {
    let made = 0;
    const tdb = await openPgDb(URL_, {
      connect: () => {
        made++;
        return fakeClient(() => [], []);
      },
    });
    await tdb.close();
    await expect(tdb.query('select 1')).rejects.toThrow(/closed/);
    expect(made).toBe(1);
  });

  test('admin shutdown (57P01) also reconnects once, but a second failure is thrown', async () => {
    let made = 0;
    const tdb = await openPgDb(URL_, {
      connect: () => {
        made++;
        return fakeClient(() => errCode('57P01'), []);
      },
    });
    await expect(tdb.query('select 1')).rejects.toMatchObject({ code: '57P01' });
    expect(made).toBe(2);
    await tdb.close();
  });

  test('a failure after begin is rethrown, not retried', async () => {
    const log: Call[] = [];
    let made = 0;
    const tdb = await openPgDb(URL_, {
      connect: () => {
        made++;
        return fakeClient((sql) => (sql.startsWith('insert') ? errCode('ECONNRESET') : []), log);
      },
    });
    await tdb.exec('begin');
    await expect(tdb.query(`insert into tenants(id) values ('x')`)).rejects.toMatchObject({ code: 'ECONNRESET' });
    expect(made).toBe(1);
    expect(log.map((c) => c.sql)).toEqual(['begin', `insert into tenants(id) values ('x')`]);
    await tdb.close();
  });

  test('a non-connection error is not retried', async () => {
    let made = 0;
    const tdb = await openPgDb(URL_, {
      connect: () => {
        made++;
        return fakeClient(() => errCode('42P01'), []);
      },
    });
    await expect(tdb.query('select * from nope')).rejects.toMatchObject({ code: '42P01' });
    expect(made).toBe(1);
    await tdb.close();
  });

  test('error messages never include the URL or its password', async () => {
    const secretUrl = 'postgres://app:s3cretPassw0rd@127.0.0.1:1/neondb?sslmode=disable';
    // Real connect failure (nothing listens on port 1).
    const e1 = await openPgDb(secretUrl).then(
      () => null,
      (e: Error) => e,
    );
    expect(e1).toBeInstanceOf(Error);
    // Errors that do quote the URL or password are scrubbed.
    const e2 = await openPgDb(secretUrl, {
      connect: () => {
        throw new Error(`could not connect to ${secretUrl} (password s3cretPassw0rd)`);
      },
    }).then(
      () => null,
      (e: Error) => e,
    );
    const tdb = await openPgDb(secretUrl, {
      connect: () => fakeClient(() => Object.assign(new Error(`bad ${secretUrl}`), { code: '08006' }), []),
    });
    const e3 = await tdb.query('select 1').then(
      () => null,
      (e: Error) => e,
    );
    const e4 = await tdb.exec('select 1').then(
      () => null,
      (e: Error) => e,
    );
    for (const e of [e1, e2, e3, e4]) {
      expect(e).toBeInstanceOf(Error);
      const text = `${e!.message} ${e!.stack ?? ''} ${JSON.stringify(e)}`;
      expect(text).not.toContain('s3cretPassw0rd');
      expect(text).not.toContain(secretUrl);
    }
    expect(e3).toMatchObject({ code: '08006' });
    await tdb.close();
  });
});
