import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { Db } from './client.js';

const INT8_OID = 20;

/**
 * Per-client type parsers: int8 (bigint, count(*)) becomes a JS number, as PGlite returns it, so code
 * behaves the same on both. numeric stays a string on both. Pass as `types` to every `pg.Client`;
 * the global `pg.types` is never changed.
 */
export const pgTypes: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
    oid === INT8_OID && format !== 'binary' ? (v: string) => Number(v) : pg.types.getTypeParser(oid, format as 'text')) as pg.CustomTypesConfig['getTypeParser'],
};

export type PgDbOptions = {
  /** Factory for a fresh, unconnected client (give it `types: pgTypes`). Default: `new pg.Client({ connectionString: url, types: pgTypes })`. */
  connect?: () => pg.Client;
};

/**
 * Failures where the statement certainly never ran: the client was already closed or broken before
 * the write ("not queryable"), or the server was shutting the session down (57P01).
 */
const UNSENT = /not queryable|not connected/i;
/** The connection dropped after the write may have been sent: only safe to repeat a read-only statement. */
const LOST_AFTER_SEND = /connection terminated/i;

function isUnsent(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  if (!e) return false;
  if (e.code === '57P01') return true;
  return typeof e.message === 'string' && UNSENT.test(e.message);
}

function isLostAfterSend(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  if (!e) return false;
  if (e.code === 'ECONNRESET') return true;
  return typeof e.message === 'string' && LOST_AFTER_SEND.test(e.message);
}

/** A plain read: `select ...`, or `with ...` that contains no data-modifying statement. */
export function isReadOnly(sql: string): boolean {
  const s = sql.trim().toLowerCase();
  if (/^select\b/.test(s)) return true;
  return /^with\b/.test(s) && !/\b(insert|update|delete|merge)\b/.test(s);
}

/** Every form of the connection string and its password that could show up in a message. */
function secretsOf(url: string): string[] {
  const out = new Set<string>([url]);
  try {
    const u = new URL(url);
    if (u.password) {
      out.add(u.password);
      try {
        out.add(decodeURIComponent(u.password));
      } catch {
        /* keep the raw form */
      }
    }
  } catch {
    /* not a URL: the whole string is still scrubbed */
  }
  return [...out].filter((s) => s.length > 0).sort((a, b) => b.length - a.length);
}

/**
 * Rebuild an error so its message and stack never contain the URL or password.
 * Keeps `name` and `code` (callers match on codes such as 23505); drops everything else.
 */
function scrub(err: unknown, secrets: string[]): Error {
  const src = err instanceof Error ? err : new Error(String(err));
  const clean = (s: string) => secrets.reduce((acc, sec) => acc.split(sec).join('[redacted]'), s);
  const out = new Error(clean(src.message));
  out.name = src.name;
  const code = (src as { code?: unknown }).code;
  if (typeof code === 'string') (out as Error & { code: string }).code = code;
  out.stack = `${out.name}: ${out.message}`;
  return out;
}

function txChange(sql: string): 'open' | 'close' | null {
  const s = sql.trim().replace(/;\s*$/, '').toLowerCase();
  if (/^(begin|start\s+transaction)\b/.test(s)) return 'open';
  if (/^(commit|rollback|end|abort)\b/.test(s) && !/^rollback\s+to\b/.test(s)) return 'close';
  return null;
}

/**
 * Open a Postgres (e.g. Neon) database on one connection. Retries a statement once on a fresh
 * connection only when it certainly did not run (client already broken or closed, or 57P01 admin
 * shutdown), or when it is a read-only statement and the connection dropped (ECONNRESET,
 * connection terminated). Never retries inside an open transaction. Errors never include the URL or its password.
 * Does not apply the schema: call `applySchema` (or `npm run migrate`).
 */
export async function openPgDb(url: string, opts: PgDbOptions = {}): Promise<Db> {
  const secrets = secretsOf(url);
  const make = opts.connect ?? (() => new pg.Client({ connectionString: url, types: pgTypes }));
  let client: pg.Client | null = null;
  let connecting: Promise<pg.Client> | null = null;
  let broken = false;
  let inTx = false;
  let closed = false;

  async function fresh(): Promise<pg.Client> {
    const old = client;
    client = null;
    if (old) await old.end().catch(() => {});
    const c = make();
    // An idle connection dropped by the server emits 'error'; without a listener that crashes the process.
    c.on('error', () => {
      if (client === c) broken = true;
    });
    try {
      await c.connect();
    } catch (err) {
      await c.end().catch(() => {});
      throw err;
    }
    client = c;
    broken = false;
    return c;
  }

  /** One connect at a time: concurrent callers share the same in-flight attempt. */
  function reconnect(): Promise<pg.Client> {
    if (!connecting) connecting = fresh().finally(() => (connecting = null));
    return connecting;
  }

  function current(): Promise<pg.Client> {
    if (connecting) return connecting;
    if (client && !(broken && !inTx)) return Promise.resolve(client);
    return reconnect();
  }

  async function run(sql: string, params?: unknown[]): Promise<{ rows: any[] }> {
    if (closed) throw new Error('database is closed');
    const change = txChange(sql);
    try {
      const c = await current();
      let res: { rows: any[] };
      try {
        res = await c.query(sql, params as any[]);
      } catch (err) {
        // Retry once, only when the statement certainly did not run (or is a read), never inside a transaction.
        const retry = !inTx && (isUnsent(err) || (isLostAfterSend(err) && isReadOnly(sql)));
        if (!retry) throw err;
        const next = client === c && !connecting ? await reconnect() : await current();
        res = await next.query(sql, params as any[]);
      }
      if (change === 'open') inTx = true;
      if (change === 'close') inTx = false;
      return { rows: res.rows ?? [] };
    } catch (err) {
      if (isUnsent(err) || isLostAfterSend(err)) {
        // The transaction (if any) died with the connection; the next statement starts on a fresh one.
        broken = true;
        inTx = false;
      } else if (change === 'close') {
        inTx = false;
      }
      throw scrub(err, secrets);
    }
  }

  try {
    await reconnect();
  } catch (err) {
    throw scrub(err, secrets);
  }

  return {
    async query<T = any>(sql: string, params?: unknown[]) {
      return (await run(sql, params)) as { rows: T[] };
    },
    async exec(sql: string) {
      await run(sql);
    },
    async close() {
      closed = true;
      const c = client;
      client = null;
      if (c) await c.end().catch(() => {});
    },
  };
}

/** Apply `schema.sql` (idempotent). The file sits beside this module, and beside index.mjs in the Lambda bundle. */
export async function applySchema(db: Db, sql?: string): Promise<void> {
  const schema = sql ?? readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.exec('create extension if not exists vector schema public');
  await db.exec(schema);
}
