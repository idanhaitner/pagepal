import type { Db } from '../db/client.js';

export interface Notifier {
  send(channel: 'email' | 'slack', tenantId: string, payload: Record<string, unknown>): Promise<void>;
}

/** Gate B notifier: records each message in the outbox table. Payloads are data, stored as jsonb via a bound parameter. */
export function createOutboxNotifier(db: Db): Notifier {
  return {
    async send(channel, tenantId, payload) {
      await db.query('insert into outbox(channel, tenant_id, payload) values ($1, $2, $3::jsonb)', [
        channel,
        tenantId,
        JSON.stringify(payload),
      ]);
    },
  };
}
