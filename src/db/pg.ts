import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { Db } from './client.js';

export type PgDbOptions = {
  /** Factory for a fresh, unconnected client. Default: `new pg.Client({ connectionString: url })`. */
  connect?: () => pg.Client;
};

/** Error codes that mean the connection itself is gone, so a fresh connection may succeed. */
const RECONNECT_CODES = new Set(['ECONNRESET', '57P01']);
const NOT_CONNECTED = /not queryable|not connected|connection terminated|client has encountered a connection error/i;

function isConnectionLost(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  if (!e) return false;
  if (typeof e.code === 'string' && RECONNECT_CODES.has(e.code)) return true;
  return typeof e.message === 'string' && NOT_CONNECTED.test(e.message);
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
 * connection when the old one was lost (ECONNRESET, 57P01 admin shutdown, or not connected),
 * but never inside an open transaction. Errors never include the URL or its password.
 * Does not apply the schema: call `applySchema` (or `npm run migrate`).
 */
export async function openPgDb(url: string, opts: PgDbOptions = {}): Promise<Db> {
  const secrets = secretsOf(url);
  const make = opts.connect ?? (() => new pg.Client({ connectionString: url }));
  let client: pg.Client | null = null;
  let broken = false;
  let inTx = false;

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

  async function run(sql: string, params?: unknown[]): Promise<{ rows: any[] }> {
    const change = txChange(sql);
    try {
      if (!client || (broken && !inTx)) await fresh();
      let res: { rows: any[] };
      try {
        res = await client!.query(sql, params as any[]);
      } catch (err) {
        if (inTx || !isConnectionLost(err)) throw err;
        await fresh();
        res = await client!.query(sql, params as any[]);
      }
      if (change === 'open') inTx = true;
      if (change === 'close') inTx = false;
      return { rows: res.rows ?? [] };
    } catch (err) {
      if (isConnectionLost(err)) {
        // The transaction (if any) died with the connection; the next statement starts clean.
        broken = true;
        inTx = false;
      } else if (change === 'close') {
        inTx = false;
      }
      throw scrub(err, secrets);
    }
  }

  try {
    await fresh();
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
      const c = client;
      client = null;
      if (c) await c.end().catch(() => {});
    },
  };
}

/** Apply `schema.sql` (idempotent). The file sits beside this module, and beside index.mjs in the Lambda bundle. */
export async function applySchema(db: Db, sql?: string): Promise<void> {
  const schema = sql ?? readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.exec('create extension if not exists vector');
  await db.exec(schema);
}
