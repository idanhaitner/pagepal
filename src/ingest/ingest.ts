import { createHash } from 'node:crypto';
import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import { chunkText } from './chunk.js';
import type { Doc } from './crawl.js';

export type IngestResult = { added: number; removed: number; unchanged: number };

export const toVector = (v: number[]): string => `[${v.join(',')}]`;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Sync a tenant's chunks to `docs` (the full current doc set). Only new hashes are embedded;
 * every stored chunk whose hash is not in the new set (changed or no-longer-discovered) is deleted,
 * unless `keepStale` is set (new chunks are still inserted, nothing is deleted, `removed` is 0).
 */
export async function ingestDocs(
  db: Db,
  embedder: Embedder,
  tenantId: string,
  docs: Doc[],
  opts: { keepStale?: boolean } = {},
): Promise<IngestResult> {
  const wanted = new Map<string, { url: string; title: string; content: string }>();
  for (const doc of docs) {
    for (const content of chunkText(doc.text)) {
      const hash = sha256(doc.url + content);
      if (!wanted.has(hash)) wanted.set(hash, { url: doc.url, title: doc.title, content });
    }
  }

  const existing = await db.query<{ content_hash: string }>('select content_hash from chunks where tenant_id = $1', [tenantId]);
  const have = new Set(existing.rows.map((r) => r.content_hash));
  const fresh = [...wanted].filter(([h]) => !have.has(h));
  const unchanged = wanted.size - fresh.length;

  // Embed before opening the transaction so a provider failure leaves the db untouched.
  const vectors = fresh.length ? await embedder.embed(fresh.map(([, c]) => c.content), 'document') : [];
  if (vectors.length !== fresh.length) throw new Error('Embedder returned the wrong number of vectors');

  let removed = 0;
  await db.exec('begin');
  try {
    for (let i = 0; i < fresh.length; i++) {
      const [hash, c] = fresh[i]!;
      await db.query(
        `insert into chunks(tenant_id, url, title, content, content_hash, embedding)
         values ($1, $2, $3, $4, $5, $6::vector) on conflict (tenant_id, content_hash) do nothing`,
        [tenantId, c.url, c.title, c.content, hash, toVector(vectors[i]!)],
      );
    }
    if (!opts.keepStale) {
      const del = await db.query<{ id: number }>(
        'delete from chunks where tenant_id = $1 and not (content_hash = any($2::text[])) returning id',
        [tenantId, [...wanted.keys()]],
      );
      removed = del.rows.length;
    }
    await db.exec('commit');
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
  return { added: fresh.length, removed, unchanged };
}
