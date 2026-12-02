import type { Db } from '../db/client.js';

const MAX_ROWS = 50;

/** Unanswered (not_sure) questions since `since`, grouped by lowercased trimmed text; first-seen casing is kept for display. */
export async function buildDigest(
  db: Db,
  tenantId: string,
  since: Date,
): Promise<{ markdown: string; unanswered: { question: string; count: number }[] }> {
  const { rows } = await db.query<{ question: string; count: number }>(
    `select (array_agg(trim(question) order by created_at, id))[1] as question, count(*)::int as count
       from messages
      where tenant_id = $1 and answered = false and created_at >= $2::timestamptz
      group by lower(trim(question))
      order by count desc, lower(trim(question)) asc`,
    [tenantId, since.toISOString()],
  );
  const unanswered = rows.map((r) => ({ question: r.question, count: r.count }));
  const head = `# Unanswered questions since ${since.toISOString().slice(0, 10)}`;
  if (unanswered.length === 0) return { markdown: `${head}\n\nThere were no unanswered questions in this period.\n`, unanswered };
  const lines = unanswered.slice(0, MAX_ROWS).map((r) => `- (${r.count}) ${r.question.replace(/[\r\n\u2028\u2029\u0085]+/g, ' ')}`);
  const more = unanswered.length > MAX_ROWS ? `\n\n${unanswered.length - MAX_ROWS} more not shown.` : '';
  return { markdown: `${head}\n\n${lines.join('\n')}${more}\n`, unanswered };
}
