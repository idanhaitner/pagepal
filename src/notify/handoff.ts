import type { Db } from '../db/client.js';
import { features, type Tenant } from '../tenants/types.js';
import type { Notifier } from './notifier.js';

const RETENTION_MS = 30 * 86_400_000;

/** Store the handoff (kept 30 days), then notify. Slack payloads carry only the env var NAME, never the webhook URL; likewise `toEnv` names the env var holding the owner address, resolved only by the live notifier. */
export async function handleHandoff(
  deps: { db: Db; notifier: Notifier },
  tenant: Tenant,
  email: string,
  question: string,
  now: Date = new Date(),
): Promise<void> {
  await deps.db.query('insert into handoffs(tenant_id, email, question, created_at, delete_after) values ($1, $2, $3, $4, $5)', [
    tenant.id,
    email,
    question,
    now.toISOString(),
    new Date(now.getTime() + RETENTION_MS).toISOString(),
  ]);
  await deps.notifier.send('email', tenant.id, {
    kind: 'handoff',
    to: tenant.handoff.email ?? null,
    ...(tenant.handoff.emailEnv ? { toEnv: tenant.handoff.emailEnv } : {}),
    visitorEmail: email,
    question,
  });
  if (features(tenant.tier).slackHandoff && tenant.handoff.slackWebhookEnv) {
    await deps.notifier.send('slack', tenant.id, { kind: 'handoff', webhookEnv: tenant.handoff.slackWebhookEnv, question });
  }
}
