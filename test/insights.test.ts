import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { parseRange } from '../src/insights/range.js';
import { maskPath, maskPersonal } from '../src/insights/mask.js';
import { buildDashboardModel, sampleDashboardModel } from '../src/insights/stats.js';
import type { Tenant } from '../src/tenants/types.js';

const NOW = new Date('2026-12-05T12:00:00Z');
const DAY = 86_400_000;
const ago = (d: number, extraMs = 0) => new Date(NOW.getTime() - d * DAY - extraMs);
const tenant = (id: string, over: Partial<Tenant> = {}): Tenant => ({
  id, name: 'Shop ' + id, tier: 'local', allowedOrigins: [], allowedLinkDomains: [], sources: {},
  rateLimit: { max: 10, windowSec: 60 }, dailySpendCapUsd: 1, handoff: {}, gapFixer: true, ...over,
});

let db: Db;
beforeEach(async () => { db = await openDb(); });

async function topic(t: string, label: string, createdAt: Date, wordings: string[] = [label]): Promise<number> {
  const r = await db.query<{ id: number }>('insert into topics(tenant_id,label,wordings,created_at) values ($1,$2,$3::jsonb,$4) returning id', [t, label, JSON.stringify(wordings), createdAt]);
  return r.rows[0]!.id;
}
async function msg(t: string, at: Date, o: { answered?: boolean; conv?: string | null; page?: string | null; lang?: string | null; topic?: number | null; q?: string } = {}) {
  await db.query(
    'insert into messages(tenant_id,created_at,question,answer,answered,conversation_id,page_path,reply_lang,topic_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [t, at, o.q ?? 'q', 'a', o.answered ?? true, o.conv ?? null, o.page ?? null, o.lang ?? null, o.topic ?? null],
  );
}

describe('parseRange', () => {
  it('parseRange clamps', () => {
    expect(parseRange('7')).toBe(7);
    expect(parseRange(30)).toBe(30);
    expect(parseRange('90')).toBe(90);
    for (const bad of ['365', 'abc', '-7', undefined, null, '', '30.5', '7abc', 0, NaN, ['7'], {}]) expect(parseRange(bad)).toBe(30);
  });
});

describe('maskPersonal', () => {
  it('masks emails', () => {
    expect(maskPersonal('mail anna@example.com or bob.smith@mail.co.uk please')).toBe('mail a***@***.com or b***@***.uk please');
  });
  it('masks phone numbers', () => {
    expect(maskPersonal('call +44 20 7946 0123 now')).toBe('call +•••••••••123 now');
    expect(maskPersonal('(555) 123-4567')).toBe('•••••••567');
  });
  it('leaves dates, prices and short numbers alone', () => {
    for (const s of ['2026-12-05', '$1,500', 'open 9-17', 'room 12345', 'order 2026-12-05 for $1,500.00']) expect(maskPersonal(s)).toBe(s);
  });
});

describe('buildDashboardModel', () => {
  it('empty tenant stats', async () => {
    const m = await buildDashboardModel(db, tenant('t1'), 30, NOW);
    expect(m.sample).toBe(false);
    expect(m.tenantName).toBe('Shop t1');
    expect(m.countingSince).toBeNull();
    expect(m.usage).toEqual({ conversations: null, questions: 0, answeredPct: null, emailRequests: 0, topPages: [], languages: [], previous: null });
    expect(m.topics).toEqual([]);
    expect(m.missing).toEqual({ open: [], answered: [] });
    expect(JSON.stringify(m)).not.toMatch(/NaN/);
  });

  it('range boundaries: exactly N days old is in, older is out', async () => {
    await msg('t1', ago(30), { q: 'in' });
    await msg('t1', ago(30, 1), { q: 'out' });
    const m = await buildDashboardModel(db, tenant('t1'), 30, NOW);
    expect(m.usage.questions).toBe(1);
    expect((await buildDashboardModel(db, tenant('t1'), 7, NOW)).usage.questions).toBe(0);
    expect((await buildDashboardModel(db, tenant('t1'), 90, NOW)).usage.questions).toBe(2);
  });

  it('never reads rows older than 90 days', async () => {
    await msg('t1', ago(91), { conv: 'old', lang: 'en', page: '/old' });
    const m = await buildDashboardModel(db, tenant('t1'), 90, NOW);
    expect(m.usage.questions).toBe(0);
    expect(m.countingSince).toBeNull();
  });

  it('usage: answeredPct rounds, conversations/pages/languages use new-field rows only', async () => {
    await msg('t1', ago(1), { answered: true });  // legacy row, no new fields
    await msg('t1', ago(2), { answered: true, conv: 'c1', page: '/prices', lang: 'en' });
    await msg('t1', ago(3), { answered: false, conv: 'c1', page: '/prices', lang: 'en' });
    await msg('t1', ago(4), { answered: true, conv: 'c2', page: '/hours', lang: 'es' });
    await msg('t1', ago(5), { answered: true, conv: 'c3', page: '/bikes', lang: 'en' });
    await msg('t1', ago(6), { answered: true, conv: 'c3', page: '/faq', lang: 'en' });
    await db.query("insert into handoffs(tenant_id,email,question,created_at) values ('t1','a@b.co','q',$1),('t1','a@b.co','q',$2)", [ago(2), ago(40)]);
    const m = await buildDashboardModel(db, tenant('t1'), 30, NOW);
    expect(m.usage.questions).toBe(6);
    expect(m.usage.answeredPct).toBeCloseTo(83.333, 3); // 5/6, unrounded: the view rounds
    expect(m.usage.conversations).toBe(3);
    expect(m.usage.emailRequests).toBe(1);
    expect(m.usage.topPages).toEqual(['/prices', '/bikes', '/faq']);
    expect(m.usage.languages).toEqual([{ lang: 'en', pct: 80 }, { lang: 'es', pct: 20 }]);
    expect(m.countingSince?.toISOString()).toBe(ago(6).toISOString());
  });

  it('topics: counts in the window only, top 10, label', async () => {
    const a = await topic('t1', 'Opening hours?', ago(60), ['Opening hours?', 'when open <b>']);
    const b = await topic('t1', 'Parking?', ago(5));
    for (let i = 0; i < 3; i++) await msg('t1', ago(1 + i), { topic: a });
    for (let i = 0; i < 2; i++) await msg('t1', ago(31 + i), { topic: a });   // previous window
    await msg('t1', ago(2), { topic: b });
    await msg('t1', ago(61), { topic: b });  // beyond previous window
    const m = await buildDashboardModel(db, tenant('t1'), 30, NOW);
    expect(m.topics.map((t) => [t.label, t.count])).toEqual([['Opening hours?', 3], ['Parking?', 1]]);
    expect(Object.keys(m.topics[0]!).sort()).toEqual(['count', 'label', 'wordings']);
    expect(m.topics[0]!.wordings).toEqual(['Opening hours?', 'when open <b>']);

    for (let i = 0; i < 12; i++) { const id = await topic('t1', 'extra ' + i, ago(3)); await msg('t1', ago(1), { topic: id }); }
    expect((await buildDashboardModel(db, tenant('t1'), 30, NOW)).topics).toHaveLength(10);
  });

  it('90-day floor: nothing older is read, usage.previous is null at 90', async () => {
    const a = await topic('t1', 'Hours', ago(95));
    await msg('t1', ago(100), { topic: a, conv: 'c0' });
    await msg('t1', ago(80), { topic: a, conv: 'c1' });
    await msg('t1', ago(2), { topic: a, conv: 'c2' });
    const m90 = await buildDashboardModel(db, tenant('t1'), 90, NOW);
    expect(m90.topics.map((t) => t.count)).toEqual([2]);
    expect(m90.usage.questions).toBe(2);
    expect(m90.usage.previous).toBeNull();
  });

  it('usage.previous: the previous window of equal length', async () => {
    await msg('t1', ago(70), { conv: 'c0' });                        // counting starts before both 30-day windows
    for (let i = 0; i < 4; i++) await msg('t1', ago(1 + i), { conv: 'a' + i, answered: i < 3 });
    for (let i = 0; i < 2; i++) await msg('t1', ago(31 + i), { conv: 'b' + i, answered: i === 0 });
    await msg('t1', ago(30, -1), { conv: 'now-edge' });             // exactly 30 days old minus 1 ms: current window
    await msg('t1', ago(60), { conv: 'b-edge' });                    // exactly 60 days old: start of previous window, included
    await msg('t1', ago(60, 1), { conv: 'too-old' });                // before the previous window
    await db.query("insert into handoffs(tenant_id,email,question,created_at) values ('t1','a@b.co','q',$1),('t1','a@b.co','q',$2),('t1','a@b.co','q',$3)", [ago(2), ago(40), ago(45)]);
    const m = await buildDashboardModel(db, tenant('t1'), 30, NOW);
    expect(m.usage.questions).toBe(5);
    expect(m.usage.previous).toMatchObject({ conversations: 3, questions: 3, emailRequests: 2 });
    expect(m.usage.previous!.answeredPct).toBeCloseTo(66.667, 3);
  });

  it('usage.previous: null without any previous message; conversations null when counting began later', async () => {
    await msg('t1', ago(1), { conv: 'a' });
    expect((await buildDashboardModel(db, tenant('t1'), 30, NOW)).usage.previous).toBeNull();
    await msg('t1', ago(40));                                       // legacy row (no conversation id) in the previous window
    const m = await buildDashboardModel(db, tenant('t1'), 30, NOW);
    expect(m.countingSince?.toISOString()).toBe(ago(1).toISOString());
    expect(m.usage.previous).toEqual({ conversations: null, questions: 1, answeredPct: 100, emailRequests: 0 });
    await msg('t1', ago(9), { conv: 'b' });                         // in the 7-day previous window, but counting began after that window started
    const m7 = await buildDashboardModel(db, tenant('t1'), 7, NOW);
    expect(m7.usage.previous).toEqual({ conversations: null, questions: 1, answeredPct: 100, emailRequests: 0 });
    await msg('t1', ago(20), { conv: 'c' });                        // counting now starts before the 7-day previous window
    expect((await buildDashboardModel(db, tenant('t1'), 7, NOW)).usage.previous?.conversations).toBe(1);
  });

  it('no query reads further back than 90 days', async () => {
    // Seed both windows so the previous-period queries run too.
    await msg('t1', ago(70), { conv: 'c0' });
    await msg('t1', ago(10), { conv: 'c1' });
    await msg('t1', ago(1), { conv: 'c2' });
    const seen: unknown[][] = [];
    // The bound applies to visitor data (messages, handoffs, gaps, topics). owner_answers is excluded on purpose: the
    // owner's own answers are always listed whatever their age, so they stay editable (it takes no date anyway).
    const spy = { ...db, query: (sql: string, params?: unknown[]) => { if (!/from owner_answers/.test(sql)) seen.push(params ?? []); return (db.query as any)(sql, params); } } as unknown as Db;
    const floor = NOW.getTime() - 90 * DAY;
    for (const r of [7, 30, 90] as const) {
      seen.length = 0;
      await buildDashboardModel(spy, tenant('t1'), r, NOW);
      const dates = seen.flat().filter((p): p is Date => p instanceof Date);
      expect(dates.length).toBeGreaterThan(0);
      for (const d of dates) expect(d.getTime()).toBeGreaterThanOrEqual(floor);
    }
  });

  it('wordings are masked', async () => {
    const id = await topic('t1', 'write to anna@example.com', ago(1), ['call +44 20 7946 0123']);
    await msg('t1', ago(1), { topic: id });
    await db.query("insert into gaps(tenant_id,label,wordings,count,last_seen) values ('t1','mail bob@x.org',$1::jsonb,2,$2)", [JSON.stringify(['(555) 123-4567']), ago(1)]);
    await db.query("insert into owner_answers(tenant_id,question,answer,updated_at) values ('t1','ask carl@y.com','ok',$1)", [ago(1)]);
    const m = await buildDashboardModel(db, tenant('t1'), 30, NOW);
    expect(m.topics[0]!.label).toBe('write to a***@***.com');
    expect(m.topics[0]!.wordings).toEqual(['call +•••••••••123']);
    expect(m.missing!.open[0]!.label).toBe('mail b***@***.org');
    expect(m.missing!.open[0]!.wordings).toEqual(['•••••••567']);
    expect(m.missing!.answered[0]!.question).toBe('ask c***@***.com');
  });

  it('missing: open and answered, null when gapFixer is off', async () => {
    await db.query("insert into gaps(tenant_id,label,wordings,count,last_seen,status) values ('t1','Dogs?',$1::jsonb,7,$2,'open'),('t1','Old',$1::jsonb,3,$3,'open'),('t1','Done',$1::jsonb,9,$2,'answered'),('t1','No',$1::jsonb,9,$2,'dismissed')",
      [JSON.stringify(['a', 'b', 'c', 'd']), ago(2), ago(40)]);
    await db.query("insert into owner_answers(tenant_id,question,answer,updated_at) values ('t1','Done','Yes',$1),('t1','Ancient','x',$2)", [ago(3), ago(50)]);
    const m = await buildDashboardModel(db, tenant('t1'), 30, NOW);
    expect(m.missing!.open).toHaveLength(1);
    expect(m.missing!.open[0]).toMatchObject({ label: 'Dogs?', count: 7, wordingCount: 4, wordings: ['a', 'b', 'c'] });
    expect(m.missing!.open[0]!.lastSeen.toISOString()).toBe(ago(2).toISOString());
    // Every current owner answer is listed whatever the range (newest first): the owner must be able to edit or delete it.
    expect(m.missing!.answered.map((a) => [a.question, a.answer])).toEqual([['Done', 'Yes'], ['Ancient', 'x']]);
    const off = await buildDashboardModel(db, tenant('t1', { gapFixer: false }), 30, NOW);
    expect(off.missing).toBeNull();
  });

  it('tenant isolation for every field', async () => {
    const tp = await topic('t2', 'Other topic', ago(1));
    await msg('t2', ago(1), { conv: 'x', page: '/x', lang: 'de', topic: tp });
    await db.query("insert into handoffs(tenant_id,email,question,created_at) values ('t2','a@b.co','q',$1)", [ago(1)]);
    await db.query("insert into gaps(tenant_id,label,count,last_seen) values ('t2','G',1,$1)", [ago(1)]);
    await db.query("insert into owner_answers(tenant_id,question,answer) values ('t2','Q','A')");
    const m = await buildDashboardModel(db, tenant('t1'), 30, NOW);
    expect(m.usage).toEqual({ conversations: null, questions: 0, answeredPct: null, emailRequests: 0, topPages: [], languages: [], previous: null });
    expect(m.countingSince).toBeNull();
    expect(m.topics).toEqual([]);
    expect(m.missing).toEqual({ open: [], answered: [] });
  });

  it('usage.previous is tenant-isolated', async () => {
    await msg('t1', ago(1), { conv: 'a' });
    await msg('t2', ago(40), { conv: 'x' });
    await msg('t2', ago(41), { conv: 'y' });
    await db.query("insert into handoffs(tenant_id,email,question,created_at) values ('t2','a@b.co','q',$1)", [ago(40)]);
    expect((await buildDashboardModel(db, tenant('t1'), 30, NOW)).usage.previous).toBeNull();
    await msg('t1', ago(65), { conv: 'b' });                        // t1's own previous-window row; counting covers it
    expect((await buildDashboardModel(db, tenant('t1'), 30, NOW)).usage.previous).toBeNull();      // 65 days is before the previous window
    await msg('t1', ago(45), { conv: 'c' });
    expect((await buildDashboardModel(db, tenant('t1'), 30, NOW)).usage.previous).toEqual({ conversations: 1, questions: 1, answeredPct: 100, emailRequests: 0 });
  });

  it('answered lists every owner answer whatever its age or the range, tenant-isolated', async () => {
    await db.query("insert into owner_answers(tenant_id,question,answer,updated_at) values ('t1','Old one','A',$1),('t2','Theirs','B',$2)", [ago(120), ago(1)]);
    for (const r of [7, 90] as const) {
      const m = await buildDashboardModel(db, tenant('t1'), r, NOW);
      expect(m.missing!.answered.map((a) => a.question)).toEqual(['Old one']);
    }
  });

  it('a message pointing at another tenant topic does not leak it', async () => {
    const tp = await topic('t2', 'Secret', ago(1));
    await msg('t1', ago(1), { topic: tp });
    expect((await buildDashboardModel(db, tenant('t1'), 30, NOW)).topics).toEqual([]);
  });
});

describe('sampleDashboardModel', () => {
  it('is flagged sample, needs no db, uses suggestions', () => {
    const m = sampleDashboardModel(tenant('t1'), ['Is there parking?', 'Do you deliver?'], NOW);
    expect(m.sample).toBe(true);
    expect(m.range).toBe(30);
    expect(m.topics.map((t) => t.label)).toEqual(['Is there parking?', 'Do you deliver?']);
    expect(m.usage.questions).toBeGreaterThan(0);
    expect(m.countingSince).toBeNull();
  });
  it('missing is null when gapFixer is off', () => {
    expect(sampleDashboardModel(tenant('t1', { gapFixer: false }), ['x'], NOW).missing).toBeNull();
    expect(sampleDashboardModel(tenant('t1'), ['x'], NOW).missing).not.toBeNull();
  });
});

describe('maskPath and busiest pages (VS-20)', () => {
  it('masks encoded emails and opaque tokens, keeps normal paths', () => {
    expect(maskPath('/u/jane%40example.com')).toBe('/u/j***@***.com');
    expect(maskPath('/reset/9f8e7d6c5b4a39281706f5e4d3c2b1a0')).toBe('/reset/…');
    expect(maskPath('/s/Abcdefghijklmnopqrstuvwx_Y-1')).toBe('/s/…');
    expect(maskPath('/bad%zz/e-bike-2')).toBe('/bad%zz/e-bike-2');
    for (const ok of ['/prices', '/bikes/e-bike-2', '/', '/our-mountain-bike-rental-prices']) expect(maskPath(ok)).toBe(ok);
  });
  it('the dashboard shows masked paths', async () => {
    await msg('t1', ago(1), { conv: 'c1', page: '/u/jane%40example.com', lang: 'en' });
    await msg('t1', ago(2), { conv: 'c2', page: '/reset/9f8e7d6c5b4a39281706f5e4d3c2b1a0', lang: 'en' });
    const m = await buildDashboardModel(db, tenant('t1'), 30, NOW);
    expect(m.usage.topPages.sort()).toEqual(['/reset/…', '/u/j***@***.com']);
  });
});
