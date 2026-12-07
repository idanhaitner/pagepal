import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import { toVector } from '../ingest/ingest.js';
import { clean } from './text.js';

export const GAP_SIMILARITY = 0.75; // tuned on test/fixtures/gap-pairs.json (voyage-3.5-lite): lower edge of the allowed 0.75-0.88 range; data alone favours ~0.58
const MAX_ROWS = 500;
const MAX_WORDINGS = 5;

export type Gap = { id: number; label: string; wordings: string[]; count: number; lastSeen: Date };

type Row = { id: number; question: string; created_at: Date };
function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

const parseVec = (v: unknown): number[] => (typeof v === 'string' ? (JSON.parse(v) as number[]) : Array.isArray(v) ? (v as number[]) : []);

export type GroupCand = {
  id: number | null; // null until inserted
  isNew: boolean;
  label: string;
  labelVec: number[];
  wordings: string[];
  count: number;
  prevCount: number;
  bestRun: number; // highest in-run wording count that set the label
  lastSeen: Date;
  touched: boolean;
};
type Cand = GroupCand & { status: string };
export type WordingGroup = { w: string; n: number; vec: number[]; ids: number[]; last: Date };

export { cosine, parseVec };
export const MAX_SAMPLE_WORDINGS = MAX_WORDINGS;

/**
 * Greedy grouping shared by gaps and topics. `ordered` is most frequent first; each wording joins the most similar
 * candidate with cosine >= GAP_SIMILARITY, else starts a new one via `makeNew`. Returns candidate -> message ids.
 */
export function greedyGroup<C extends GroupCand>(ordered: WordingGroup[], cands: C[], makeNew: (g: WordingGroup) => C): Map<C, number[]> {
  const assign = new Map<C, number[]>();
  for (const g of ordered) {
    const { w, n, vec } = g;
    let best: C | null = null;
    let bestSim = -Infinity;
    for (const c of cands) {
      const s = cosine(vec, c.labelVec);
      if (s > bestSim) { bestSim = s; best = c; }
    }
    let c: C;
    if (best && bestSim >= GAP_SIMILARITY) {
      c = best;
      c.count += n;
      if (g.last > c.lastSeen) c.lastSeen = g.last;
      if (!c.wordings.includes(w) && c.wordings.length < MAX_WORDINGS) c.wordings.push(w);
      if (n > Math.max(c.prevCount, c.bestRun) && w !== c.label) {
        c.label = w;
        c.labelVec = vec;
        c.bestRun = n;
      }
    } else {
      c = makeNew(g);
      cands.push(c);
    }
    c.touched = true;
    assign.set(c, [...(assign.get(c) ?? []), ...g.ids]);
  }
  return assign;
}

export async function updateGaps(
  db: Db,
  embedder: Embedder,
  tenantId: string,
  since: Date,
): Promise<{ created: number; updated: number }> {
  const res = await db.query<Row>(
    `select id, question, created_at from messages
      where tenant_id = $1 and answered = false and not refused and gap_id is null and created_at >= $2
      order by created_at asc, id asc limit ${MAX_ROWS}`,
    [tenantId, since],
  );

  // Group rows by normalised wording.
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
  if (groups.size === 0) return { created: 0, updated: 0 };

  const wordings = [...groups.keys()];
  // Embed before the transaction so a provider failure (budget included) leaves the db untouched.
  const vecs = await embedder.embed(wordings, 'query');
  if (vecs.length !== wordings.length) throw new Error('Embedder returned the wrong number of vectors');
  const vecOf = new Map(wordings.map((w, i) => [w, vecs[i]!]));

  // Most frequent first (stable on ties).
  const ordered = wordings
    .map((w, i) => ({ w, i, n: groups.get(w)!.ids.length }))
    .sort((a, b) => b.n - a.n || a.i - b.i);

  await db.exec('begin');
  try {
    const existing = await db.query<{
      id: number; label: string; wordings: unknown; count: number; label_embedding: unknown; status: string; last_seen: Date;
    }>(
      `select id, label, wordings, count, label_embedding::text as label_embedding, status, last_seen
         from gaps where tenant_id = $1 and label_embedding is not null`,
      [tenantId],
    );
    const cands: Cand[] = existing.rows.map((g) => ({
      id: g.id,
      isNew: false,
      status: g.status,
      label: g.label,
      labelVec: parseVec(g.label_embedding),
      wordings: Array.isArray(g.wordings) ? (g.wordings as string[]) : [],
      count: g.count,
      prevCount: g.count,
      bestRun: 0,
      lastSeen: new Date(g.last_seen),
      touched: false,
    }));

    const assign = greedyGroup(
      ordered.map(({ w }) => ({ w, n: groups.get(w)!.ids.length, vec: vecOf.get(w)!, ids: groups.get(w)!.ids, last: groups.get(w)!.last })),
      cands,
      (g): Cand => ({
        id: null, isNew: true, status: 'open', label: g.w, labelVec: g.vec, wordings: [g.w], count: g.n,
        prevCount: 0, bestRun: g.n, lastSeen: g.last, touched: true,
      }),
    );

    let created = 0, updated = 0;
    for (const c of cands) {
      if (!c.touched) continue;
      if (c.isNew) {
        const ins = await db.query<{ id: number }>(
          `insert into gaps(tenant_id, label, wordings, count, label_embedding, first_seen, last_seen)
           values ($1, $2, $3::jsonb, $4, $5::vector, $6, $6) returning id`,
          [tenantId, c.label, JSON.stringify(c.wordings), c.count, toVector(c.labelVec), c.lastSeen],
        );
        c.id = ins.rows[0]!.id;
        created++;
      } else {
        await db.query(
          `update gaps set label = $2, wordings = $3::jsonb, count = $4, label_embedding = $5::vector, last_seen = $6
            where id = $1 and tenant_id = $7`,
          [c.id, c.label, JSON.stringify(c.wordings), c.count, toVector(c.labelVec), c.lastSeen, tenantId],
        );
        updated++;
      }
      await db.query('update messages set gap_id = $1 where tenant_id = $2 and id = any($3::int[])', [
        c.id, tenantId, assign.get(c)!,
      ]);
    }
    await db.exec('commit');
    return { created, updated };
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}

export async function openGaps(db: Db, tenantId: string, limit = 20): Promise<Gap[]> {
  const res = await db.query<{ id: number; label: string; wordings: unknown; count: number; last_seen: Date }>(
    `select id, label, wordings, count, last_seen from gaps
      where tenant_id = $1 and status = 'open'
      order by count desc, last_seen desc, id asc limit $2`,
    [tenantId, limit],
  );
  return res.rows.map((r) => ({
    id: r.id,
    label: r.label,
    wordings: Array.isArray(r.wordings) ? (r.wordings as string[]) : [],
    count: r.count,
    lastSeen: new Date(r.last_seen),
  }));
}
