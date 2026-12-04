import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import { toVector } from '../ingest/ingest.js';

export type RetrievedChunk = {
  kind: 'page' | 'owner';
  /** owner_answers id, set for owner rows only. */
  ownerId?: number;
  url: string;
  title: string;
  content: string;
  score: number;
};


/**
 * Top-k chunks for one tenant by cosine similarity (1 - distance), best first.
 * With `ownerAnswers` (the tenant's gapFixer flag) the tenant's owner answers compete in the same ranking.
 */
export async function retrieve(
  db: Db,
  embedder: Embedder,
  tenantId: string,
  question: string,
  k = 5,
  opts: { ownerAnswers?: boolean; tenantName?: string } = {},
): Promise<RetrievedChunk[]> {
  const [vec] = await embedder.embed([question], 'query');
  if (!vec) throw new Error('Embedder returned no vector');
  const lit = toVector(vec);
  const owner = opts.ownerAnswers === true;
  const { rows } = await db.query<{ kind: 'page' | 'owner'; oid: number | null; url: string; title: string; content: string; score: number | string }>(
    `select kind, oid, url, title, content, score from (
       select 'page' as kind, null::int as oid, url, title, content, embedding <=> $1::vector as dist, 1 - (embedding <=> $1::vector) as score
         from chunks where tenant_id = $2
       ${owner ? `union all
       select 'owner', id, '', $4::text, 'Q: ' || question || E'\nA: ' || answer, embedding <=> $1::vector, 1 - (embedding <=> $1::vector)
         from owner_answers where tenant_id = $2 and embedding is not null` : ''}
     ) u order by dist limit $3`,
    owner ? [lit, tenantId, k, opts.tenantName?.trim() ? `From ${opts.tenantName.trim()}` : 'From this business'] : [lit, tenantId, k],
  );
  return rows.map((r) => ({
    kind: r.kind,
    ...(r.kind === 'owner' ? { ownerId: Number(r.oid) } : {}),
    url: r.url,
    title: r.title,
    content: r.content,
    score: Number(r.score),
  }));
}
