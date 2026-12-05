import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import { toVector } from '../ingest/ingest.js';
import { clean } from '../gaps/text.js';
import { greedyGroup, parseVec, type GroupCand } from '../gaps/cluster.js';

export const TOPIC_BATCH = 500;
const MAX_ROWS = TOPIC_BATCH;

/**
 * Group answered visitor questions (owner-answered included; not_sure ones are gaps, not topics) into topics.
 * Only rows with topic_id null are read and embedded, so a second run embeds nothing for already-assigned rows.
 */
export async function updateTopics(
  db: Db,
  embedder: Embedder,
  tenantId: string,
  since: Date,
): Promise<{ created: number; assigned: number }> {
  const res = await db.query<{ id: number; question: string; created_at: Date }>(
    `select id, question, created_at from messages
      where tenant_id = $1 and answered = true and topic_id is null and created_at >= $2
      order by created_at asc, id asc limit ${MAX_ROWS}`,
    [tenantId, since],
  );
  const groups = new Map<string, { ids: number[]; last: Date }>();
  for (const r of res.rows) {
    const w = clean(r.question);
    if (!w) continue;
    const g = groups.get(w) ?? { ids: [], last: new Date(0) };
    g.ids.push(r.id);
    const t = new Date(r.created_at);
    if (t > g.last) g.last = t;
    groups.set(w, g);
  }
  if (groups.size === 0) return { created: 0, assigned: 0 };

  const wordings = [...groups.keys()];
  // One batched, budgeted embed before the transaction: a provider failure leaves the db untouched.
  const vecs = await embedder.embed(wordings, 'query');
  if (vecs.length !== wordings.length) throw new Error('Embedder returned the wrong number of vectors');
  const ordered = wordings
    .map((w, i) => ({ w, n: groups.get(w)!.ids.length, vec: vecs[i]!, ids: groups.get(w)!.ids, last: groups.get(w)!.last, i }))
    .sort((a, b) => b.n - a.n || a.i - b.i);

  await db.exec('begin');
  try {
    const existing = await db.query<{ id: number; label: string; wordings: unknown; label_embedding: unknown; last_seen: Date | null; label_n: number }>(
      `select t.id, t.label, t.wordings, t.label_embedding::text as label_embedding, t.last_seen,
              (select count(*)::int from messages m where m.tenant_id = t.tenant_id and m.topic_id = t.id and m.question = t.label) as label_n
         from topics t where t.tenant_id = $1 and t.label_embedding is not null`,
      [tenantId],
    );
    const cands: GroupCand[] = existing.rows.map((t) => ({
      id: t.id, isNew: false, label: t.label, labelVec: parseVec(t.label_embedding),
      wordings: Array.isArray(t.wordings) ? (t.wordings as string[]) : [],
      count: 0, prevCount: Math.max(1, t.label_n), bestRun: 0, lastSeen: new Date(t.last_seen ?? 0), touched: false,
    }));
    const assign = greedyGroup(ordered, cands, (g): GroupCand => ({
      id: null, isNew: true, label: g.w, labelVec: g.vec, wordings: [g.w], count: g.n,
      prevCount: 0, bestRun: g.n, lastSeen: g.last, touched: true,
    }));

    let created = 0, assigned = 0;
    for (const c of cands) {
      if (!c.touched) continue;
      if (c.isNew) {
        const ins = await db.query<{ id: number }>(
          `insert into topics(tenant_id, label, wordings, label_embedding, last_seen)
           values ($1, $2, $3::jsonb, $4::vector, $5) returning id`,
          [tenantId, c.label, JSON.stringify(c.wordings), toVector(c.labelVec), c.lastSeen],
        );
        c.id = ins.rows[0]!.id;
        created++;
      } else {
        await db.query(
          `update topics set label = $2, wordings = $3::jsonb, label_embedding = $4::vector, last_seen = $5
            where id = $1 and tenant_id = $6`,
          [c.id, c.label, JSON.stringify(c.wordings), toVector(c.labelVec), c.lastSeen, tenantId],
        );
      }
      const ids = assign.get(c)!;
      await db.query('update messages set topic_id = $1 where tenant_id = $2 and id = any($3::int[])', [c.id, tenantId, ids]);
      assigned += ids.length;
    }
    await db.exec('commit');
    return { created, assigned };
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}
