import type { Db } from '../db/client.js';
import type { Tenant } from '../tenants/types.js';
import { maskPath, maskPersonal } from './mask.js';
import { MAX_RANGE_DAYS, type Range } from './range.js';

/** Percentages here and in `usage` are unrounded (0-100); the view rounds them for display. */
export type UsagePrevious = {
  /** Null when conversation counting started after the previous window began (no misleading "up from 0"). */
  conversations: number | null;
  questions: number;
  answeredPct: number | null;
  emailRequests: number;
};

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
    /** The same figures for the previous window of equal length, or null when there is nothing fair to compare (see buildDashboardModel). */
    previous: UsagePrevious | null;
  };
  topics: { label: string; count: number; wordings: string[] }[];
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
 * Window = [now - range days, now]. `usage.previous` covers [now - 2*range days, now - range days) and is null when that
 * window would reach past the 90-day floor (range 90) or held no messages at all. Rows older than 90 days are never read.
 * Open gaps are those last asked in the window (their `count` is the gap's stored count); answers are all of the tenant's current owner answers, newest first.
 */
export async function buildDashboardModel(db: Db, tenant: Tenant, range: Range, now: Date = new Date()): Promise<DashboardModel> {
  const t = tenant.id;
  const since = new Date(now.getTime() - range * DAY_MS);
  const prevSince = new Date(since.getTime() - range * DAY_MS);
  const floor = new Date(now.getTime() - MAX_RANGE_DAYS * DAY_MS);
  // The previous window is compared only when it fits inside the 90-day floor; otherwise `previous` is null and nothing older is read.
  const hasPrev = prevSince >= floor;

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

  let previous: UsagePrevious | null = null;
  if (hasPrev) {
    const pb = await db.query<{ questions: number; answered: number; conversations: number }>(
      `select count(*)::int as questions, count(*) filter (where answered)::int as answered,
              count(distinct conversation_id)::int as conversations
         from messages where tenant_id = $1 and created_at >= $2 and created_at < $3`,
      [t, prevSince, since],
    );
    const p = pb.rows[0]!;
    // No messages at all in the previous window: show no comparison rather than "+100%".
    if (p.questions > 0) {
      const ph = await db.query<{ n: number }>(
        'select count(*)::int as n from handoffs where tenant_id = $1 and created_at >= $2 and created_at < $3',
        [t, prevSince, since],
      );
      previous = {
        // Conversations are compared only when counting covered the whole previous window.
        conversations: countingSince && countingSince <= prevSince ? p.conversations : null,
        questions: p.questions,
        answeredPct: (p.answered / p.questions) * 100,
        emailRequests: ph.rows[0]?.n ?? 0,
      };
    }
  }

  const tops = await db.query<{ label: string; wordings: unknown; n: number }>(
    `select tp.label, tp.wordings, count(*)::int as n
       from messages m join topics tp on tp.id = m.topic_id and tp.tenant_id = m.tenant_id
      where m.tenant_id = $1 and m.created_at >= $2 and m.created_at <= $3
      group by tp.id order by n desc, tp.label asc limit ${TOP_TOPICS}`,
    [t, since, now],
  );

  let missing: DashboardModel['missing'] = null;
  if (tenant.gapFixer) {
    const open = await db.query<{ id: number; label: string; wordings: unknown; count: number; last_seen: Date }>(
      `select id, label, wordings, count, last_seen from gaps
        where tenant_id = $1 and status = 'open' and last_seen >= $2 and last_seen <= $3
        order by count desc, last_seen desc, id asc limit ${MAX_LIST}`,
      [t, since, now],
    );
    // All current owner answers whatever the range: they are the owner's own content (still served by the bot), not
    // visitor activity, so they must stay editable and deletable. The 90-day bound applies to visitor data only.
    const ans = await db.query<{ id: number; question: string; answer: string; updated_at: Date }>(
      `select id, question, answer, updated_at from owner_answers
        where tenant_id = $1
        order by updated_at desc, id desc limit ${MAX_LIST}`,
      [t],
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
      answeredPct: questions > 0 ? (answered / questions) * 100 : null,
      emailRequests: handoffs.rows[0]?.n ?? 0,
      topPages: pages.rows.map((r) => maskPath(r.page_path)),
      languages: langs.rows.map((r) => ({ lang: r.reply_lang, pct: (r.n / langTotal) * 100 })),
      previous,
    },
    topics: tops.rows.map((r) => ({ label: maskPersonal(r.label), count: r.n, wordings: strings(r.wordings).map(maskPersonal) })),
    missing,
    sample: false,
  };
}

/** Fixed, clearly fictional numbers for the sample dashboard (prospect demos). Touches no database. */
export function sampleDashboardModel(tenant: Tenant, suggestions: string[], now: Date = new Date()): DashboardModel {
  const counts = [31, 24, 17, 9, 6];
  const topics = suggestions.slice(0, counts.length).map((label, i) => ({ label, count: counts[i]!, wordings: [label] }));
  return {
    tenantName: tenant.name,
    accent: DEFAULT_ACCENT,
    range: 30,
    countingSince: null,
    usage: {
      conversations: 412, questions: 1038, answeredPct: 91.3, emailRequests: 14,
      topPages: ['/prices', '/hours', '/bikes'],
      languages: [{ lang: 'en', pct: 78.2 }, { lang: 'es', pct: 15.1 }, { lang: 'de', pct: 6.7 }],
      previous: { conversations: 371, questions: 902, answeredPct: 87.2, emailRequests: 16 },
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
