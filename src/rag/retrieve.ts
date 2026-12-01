import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import { toVector } from '../ingest/ingest.js';

export type RetrievedChunk = { url: string; title: string; content: string; score: number };

/** Top-k chunks for one tenant by cosine similarity (1 - distance), best first. */
export async function retrieve(db: Db, embedder: Embedder, tenantId: string, question: string, k = 5): Promise<RetrievedChunk[]> {
  const [vec] = await embedder.embed([question], 'query');
  if (!vec) throw new Error('Embedder returned no vector');
  const lit = toVector(vec);
  const { rows } = await db.query<{ url: string; title: string; content: string; score: number | string }>(
    `select url, title, content, 1 - (embedding <=> $1::vector) as score
       from chunks where tenant_id = $2
      order by embedding <=> $1::vector limit $3`,
    [lit, tenantId, k],
  );
  return rows.map((r) => ({ url: r.url, title: r.title, content: r.content, score: Number(r.score) }));
}
