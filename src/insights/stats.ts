import type { Db } from '../db/client.js';
import type { Tenant } from '../tenants/types.js';
import { maskPersonal } from './mask.js';
import { MAX_RANGE_DAYS, type Range } from './range.js';

export type DashboardModel = {
  tenantName: string;
  accent: string;
  range: 7 | 30 | 90;
  countingSince: Date | null;
  usage: {
    conversations: number | null;
    questions: number;
    answeredPct: number | null;
    emailRequests: number;
    topPages: string[];
    languages: { lang: string; pct: number }[];
  };
  topics: { label: string; count: number; previous: number | null; isNew: boolean; wordings: string[] }[];
  missing: {
    open: { gapId: number; label: string; count: number; wordingCount: number; lastSeen: Date; wordings: string[] }[];
    answered: { answerId: number; question: string; answer: string; updatedAt: Date }[];
  } | null;
  sample: boolean;
};

/** The widget's default accent (widget/src/config.ts DEFAULT_ACCENT); tenants do not store one. */
export const DEFAULT_ACCENT = '#1b5fd1';
const DAY_MS = 86_400_000;
const TOP_TOPICS = 10;
const TOP_PAGES = 3;
const MAX_LIST = 50;
const WORDING_EXAMPLES = 3;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/**
 * Everything the owner dashboard shows, read from the db for one tenant. No AI call.
 * Window = [now - range days, now]; `previous` = [now - 2*range days, now - range days), or null when that would reach past 90 days. Rows older than 90 days are never read.
 * Topic `isNew`: the topic row was created inside the window.
 * Open gaps are those last asked in the window (their `count` is the gap's stored count); answers are those updated in the window.
 */
export async function buildDashboardModel(db: Db, tenant: Tenant, range: Range, now: Date = new Date()): Promise<DashboardModel> {
  const t = tenant.id;
  const since = new Date(now.getTime() - range * DAY_MS);
  const prevSince = new Date(since.getTime() - range * DAY_MS);
  const floor = new Date(now.getTime() - MAX_RANGE_DAYS * DAY_MS);
  // The previous window is compared only when it fits inside the 90-day floor; otherwise `previous` is null and nothing older is read.
  const hasPrev = prevSince >= floor;
  const lower = hasPrev ? prevSince : since;

  const base = await db.query<{ questions: number; answered: number; conversations: number }>(
    `select count(*)::int as questions, count(*) filter (where answered)::int as answered,
            count(distinct conversation_id)::int as conversations
       from messages where tenant_id = $1 and created_at >= $2 and created_at <= $3`,
    [t, since, now],
  );
  const { questions, answered, conversations } = base.rows[0]!;

  const since0 = await db.query<{ first: Date | null }>(
    `select min(created_at) as first from messages
      where tenant_id = $1 and created_at >= $2 and created_at <= $3 and conversation_id is not null`,
    [t, floor, now],
  );
  const countingSince = since0.rows[0]?.first ? new Date(since0.rows[0].first) : null;

  const handoffs = await db.query<{ n: number }>(
    'select count(*)::int as n from handoffs where tenant_id = $1 and created_at >= $2 and created_at <= $3',
    [t, since, now],
  );

  const pages = await db.query<{ page_path: string }>(
    `select page_path from messages where tenant_id = $1 and created_at >= $2 and created_at <= $3 and page_path is not null
      group by page_path order by count(*) desc, page_path asc limit ${TOP_PAGES}`,
    [t, since, now],
  );
  const langs = await db.query<{ reply_lang: string; n: number }>(
    `select reply_lang, count(*)::int as n from messages
      where tenant_id = $1 and created_at >= $2 and created_at <= $3 and reply_lang is not null
      group by reply_lang order by n desc, reply_lang asc`,
    [t, since, now],
  );
  const langTotal = langs.rows.reduce((s, r) => s + r.n, 0);

  const tops = await db.query<{ label: string; wordings: unknown; created_at: Date; n: number; prev: number }>(
    `select tp.label, tp.wordings, tp.created_at,
            count(*) filter (where m.created_at >= $2 and m.created_at <= $4)::int as n,
            count(*) filter (where m.created_at >= $3 and m.created_at < $2)::int as prev
       from messages m join topics tp on tp.id = m.topic_id and tp.tenant_id = m.tenant_id
      where m.tenant_id = $1 and m.created_at >= $3 and m.created_at <= $4
      group by tp.id having count(*) filter (where m.created_at >= $2 and m.created_at <= $4) > 0
      order by n desc, tp.label asc limit ${TOP_TOPICS}`,
    [t, since, lower, now],
  );

  let missing: DashboardModel['missing'] = null;
  if (tenant.gapFixer) {
    const open = await db.query<{ id: number; label: string; wordings: unknown; count: number; last_seen: Date }>(
      `select id, label, wordings, count, last_seen from gaps
        where tenant_id = $1 and status = 'open' and last_seen >= $2 and last_seen <= $3
        order by count desc, last_seen desc, id asc limit ${MAX_LIST}`,
      [t, since, now],
    );
    const ans = await db.query<{ id: number; question: string; answer: string; updated_at: Date }>(
      `select id, question, answer, updated_at from owner_answers
        where tenant_id = $1 and updated_at >= $2 and updated_at <= $3
        order by updated_at desc, id desc limit ${MAX_LIST}`,
      [t, since, now],
    );
    missing = {
      open: open.rows.map((g) => {
        const w = strings(g.wordings);
        return {
          gapId: g.id, label: maskPersonal(g.label), count: g.count, wordingCount: w.length,
          lastSeen: new Date(g.last_seen), wordings: w.slice(0, WORDING_EXAMPLES).map(maskPersonal),
        };
      }),
      // The answer is the owner's own text, so only the visitor-derived question is masked.
      answered: ans.rows.map((a) => ({ answerId: a.id, question: maskPersonal(a.question), answer: a.answer, updatedAt: new Date(a.updated_at) })),
    };
  }

  return {
    tenantName: tenant.name,
    accent: DEFAULT_ACCENT,
    range,
    countingSince,
    usage: {
      conversations: countingSince ? conversations : null,
      questions,
      answeredPct: questions > 0 ? Math.round((answered / questions) * 100) : null,
      emailRequests: handoffs.rows[0]?.n ?? 0,
      topPages: pages.rows.map((r) => maskPersonal(r.page_path)),
      languages: langs.rows.map((r) => ({ lang: r.reply_lang, pct: Math.round((r.n / langTotal) * 100) })),
    },
    topics: tops.rows.map((r) => ({
      label: maskPersonal(r.label), count: r.n, previous: hasPrev ? r.prev : null,
      isNew: new Date(r.created_at) >= since, wordings: strings(r.wordings).map(maskPersonal),
    })),
    missing,
    sample: false,
  };
}

/** Fixed, clearly fictional numbers for the sample dashboard (prospect demos). Touches no database. */
export function sampleDashboardModel(tenant: Tenant, suggestions: string[], now: Date = new Date()): DashboardModel {
  const counts = [31, 24, 17, 9, 6];
  const prev = [22, 24, 0, 12, 0];
  const topics = suggestions.slice(0, counts.length).map((label, i) => ({
    label, count: counts[i]!, previous: prev[i]!, isNew: prev[i] === 0, wordings: [label],
  }));
  return {
    tenantName: tenant.name,
    accent: DEFAULT_ACCENT,
    range: 30,
    countingSince: null,
    usage: {
      conversations: 412, questions: 1038, answeredPct: 91, emailRequests: 14,
      topPages: ['/prices', '/hours', '/bikes'],
      languages: [{ lang: 'en', pct: 78 }, { lang: 'es', pct: 15 }, { lang: 'de', pct: 7 }],
    },
    topics,
    missing: !tenant.gapFixer ? null : {
      open: [{
        gapId: 0, label: 'Can I bring my dog?', count: 7, wordingCount: 3,
        lastSeen: new Date(now.getTime() - 2 * DAY_MS), wordings: ['dog in trailer?', 'pets allowed?', 'can my dog come'],
      }],
      answered: [],
    },
    sample: true,
  };
}
