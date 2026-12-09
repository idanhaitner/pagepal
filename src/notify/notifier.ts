import type { Db } from '../db/client.js';

export interface Notifier {
  send(channel: 'email' | 'slack', tenantId: string, payload: Record<string, unknown>): Promise<void>;
}

/** An owner-link token (`?t=` + 64 hex). owner_links keeps only its hash, so the audit copy must not keep it either. */
const OWNER_TOKEN = /([?&]t=)[0-9a-f]{64}(?![0-9a-f])/gi;

/** JSON.stringify replacer for outbox rows: masks owner-link tokens and drops NUL (Postgres jsonb rejects \u0000). */
export const outboxSafe = (_k: string, v: unknown): unknown =>
  typeof v === 'string' ? v.replace(/\0/g, '').replace(OWNER_TOKEN, '$1[redacted]') : v;

/** Gate B notifier: records each message in the outbox table. Payloads are data, stored as jsonb via a bound parameter. */
export function createOutboxNotifier(db: Db): Notifier {
  return {
    async send(channel, tenantId, payload) {
      await db.query('insert into outbox(channel, tenant_id, payload) values ($1, $2, $3::jsonb)', [
        channel,
        tenantId,
        JSON.stringify(payload, outboxSafe),
      ]);
    },
  };
}
