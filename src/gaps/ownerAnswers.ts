import type { Db } from '../db/client.js';
import { toVector } from '../ingest/ingest.js';

export type OwnerAnswer = { id: number; gapId: number | null; question: string; answer: string; updatedAt: Date };

/** The label of one of this tenant's OPEN gaps, or null (other tenant, closed or unknown). */
export async function getOpenGapLabel(db: Db, tenantId: string, gapId: number): Promise<string | null> {
  const r = await db.query<{ label: string }>("select label from gaps where id = $1 and tenant_id = $2 and status = 'open'", [gapId, tenantId]);
  return r.rows[0]?.label ?? null;
}

/** The question and gap of one of this tenant's answers, or null. */
export async function getOwnerAnswer(db: Db, tenantId: string, answerId: number): Promise<{ question: string } | null> {
  const r = await db.query<{ question: string }>('select question from owner_answers where id = $1 and tenant_id = $2', [answerId, tenantId]);
  return r.rows[0] ?? null;
}

/** Insert the answer (question = gap label) and close the gap, in one statement. Null if the gap is not this tenant's open gap. */
export async function saveOwnerAnswer(db: Db, tenantId: string, gapId: number, answer: string, embedding: number[]): Promise<number | null> {
  const r = await db.query<{ id: number }>(
    `with g as (
       update gaps set status = 'answered', closed_at = now()
        where id = $1 and tenant_id = $2 and status = 'open' returning label)
     insert into owner_answers(tenant_id, gap_id, question, answer, embedding)
     select $2, $1, label, $3, $4::vector from g returning id`,
    [gapId, tenantId, answer, toVector(embedding)],
  );
  return r.rows[0]?.id ?? null;
}

/** Mark one of this tenant's open gaps as not relevant. */
export async function dismissGap(db: Db, tenantId: string, gapId: number): Promise<boolean> {
  const r = await db.query<{ id: number }>(
    "update gaps set status = 'dismissed', closed_at = now() where id = $1 and tenant_id = $2 and status = 'open' returning id",
    [gapId, tenantId],
  );
  return r.rows.length === 1;
}

/** Replace the text and embedding of one of this tenant's answers. */
export async function updateOwnerAnswer(db: Db, tenantId: string, answerId: number, answer: string, embedding: number[]): Promise<boolean> {
  const r = await db.query<{ id: number }>(
    'update owner_answers set answer = $3, embedding = $4::vector, updated_at = now() where id = $1 and tenant_id = $2 returning id',
    [answerId, tenantId, answer, toVector(embedding)],
  );
  return r.rows.length === 1;
}

/** Delete one of this tenant's answers and reopen its gap if that still exists. A purged gap is fine. */
export async function deleteOwnerAnswer(db: Db, tenantId: string, answerId: number): Promise<boolean> {
  const r = await db.query<{ n: number }>(
    `with d as (delete from owner_answers where id = $1 and tenant_id = $2 returning gap_id),
          r as (update gaps set status = 'open', closed_at = null
                 where tenant_id = $2 and id in (select gap_id from d) returning id)
     select (select count(*) from d)::int as n`,
    [answerId, tenantId],
  );
  return (r.rows[0]?.n ?? 0) === 1;
}

export async function listOwnerAnswers(db: Db, tenantId: string, limit = 200): Promise<OwnerAnswer[]> {
  const r = await db.query<{ id: number; gap_id: number | null; question: string; answer: string; updated_at: Date }>(
    'select id, gap_id, question, answer, updated_at from owner_answers where tenant_id = $1 order by updated_at desc, id desc limit $2',
    [tenantId, limit],
  );
  return r.rows.map((x) => ({ id: x.id, gapId: x.gap_id, question: x.question, answer: x.answer, updatedAt: new Date(x.updated_at) }));
}
