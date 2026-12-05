import { describe, expect, it } from 'vitest';
import { renderDashboard } from '../src/server/dashboardView.js';
import type { DashboardModel } from '../src/insights/stats.js';

const NOW = new Date('2026-12-05T12:00:00Z');
const DAY = 86_400_000;
const ID = 'tidewell-bikes';

function busy(over: Partial<DashboardModel> = {}): DashboardModel {
  return {
    tenantName: 'Tidewell Bike Rentals',
    accent: '#1b5fd1',
    range: 30,
    countingSince: new Date(NOW.getTime() - 80 * DAY),
    usage: {
      conversations: 412, questions: 1038, answeredPct: 91, emailRequests: 14,
      topPages: ['/prices', '/hours', '/bikes'],
      languages: [{ lang: 'en', pct: 78 }, { lang: 'es', pct: 15 }, { lang: 'de', pct: 7 }],
      previous: { conversations: 368, questions: 1041, answeredPct: 87, emailRequests: 4 },
    },
    topics: [
      { label: 'What are your opening hours?', count: 31, wordings: ['What are your opening hours?', 'when do you open'] },
      { label: 'Is there parking?', count: 9, wordings: ['Is there parking?'] },
    ],
    missing: {
      open: [{ gapId: 12, label: 'Can I bring my dog?', count: 7, wordingCount: 3, lastSeen: new Date(NOW.getTime() - 2 * DAY), wordings: ['dog in trailer?', 'pets allowed?', 'can my dog come'] }],
      answered: [{ answerId: 5, question: 'Do you rent tandems?', answer: 'Yes, two tandems, book ahead.', updatedAt: new Date(NOW.getTime() - DAY) }],
    },
    sample: false,
    ...over,
  };
}

function empty(): DashboardModel {
  return {
    tenantName: 'Quillmesh', accent: '#1b5fd1', range: 30, countingSince: null,
    usage: { conversations: null, questions: 0, answeredPct: null, emailRequests: 0, topPages: [], languages: [], previous: null },
    topics: [], missing: { open: [], answered: [] }, sample: false,
  };
}

const render = (m: DashboardModel, o: { readOnly?: boolean } = {}) => renderDashboard(m, { tenantId: ID, now: NOW, ...o });
const text = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ');

describe('renderDashboard', () => {
  it('is a full HTML document with no script and no external assets', () => {
    const html = render(busy());
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(html).not.toMatch(/(src|href)="(https?:)?\/\//i);
    expect(html).not.toMatch(/@import|url\(/i);
  });

  it('escapes every model string', () => {
    const x = '<script>alert(1)</script>';
    const html = render(busy({
      tenantName: `Bad ${x}`,
      usage: { ...busy().usage, topPages: [`/p${x}`], languages: [{ lang: `x${x}`, pct: 10 }] },
      topics: [{ label: `T ${x}`, count: 3, wordings: [`W ${x}`] }],
      missing: {
        open: [{ gapId: 1, label: `G ${x}`, count: 2, wordingCount: 1, lastSeen: NOW, wordings: [`GW ${x}`] }],
        answered: [{ answerId: 2, question: `Q ${x}`, answer: `A ${x}`, updatedAt: NOW }],
      },
    }));
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    for (const s of ['Bad ', 'T ', 'W ', 'G ', 'GW ', 'Q ', 'A ']) expect(html).toContain(`${s}&lt;script&gt;`);
  });

  it('accepts only a hex accent in CSS', () => {
    const bad = render(busy({ accent: 'red;}</style><script>x</script>' }));
    expect(bad).not.toContain('</style><script>');
    expect(bad).toContain('--accent:#1b5fd1');
    expect(render(busy({ accent: '#0a7d4f' }))).toContain('--accent:#0a7d4f');
  });

  it('shows a visible Sample data badge only for sample models', () => {
    expect(text(render(busy({ sample: true })))).toContain('Sample data');
    expect(text(render(busy()))).not.toContain('Sample data');
  });

  it('empty states read well: counting notes, no questions yet, never NaN or undefined', () => {
    const html = render(empty());
    const t = text(html);
    expect(t).toMatch(/no questions yet/i);
    expect(t).toMatch(/counting/i);
    for (const bad of ['NaN', 'undefined', 'null', 'Infinity']) expect(t).not.toContain(bad);
  });

  it('shows "counting since <date>" when counting started inside the range', () => {
    const m = busy({ countingSince: new Date('2026-11-28T09:00:00Z') });
    expect(text(render(m))).toMatch(/counting since 28 Nov 2026/i);
    expect(text(render(busy()))).not.toMatch(/counting since/i);
  });

  it('never prints NaN for odd numbers', () => {
    const m = busy({ usage: { ...busy().usage, answeredPct: Number.NaN, conversations: Number.NaN } });
    expect(text(render(m))).not.toMatch(/NaN|undefined/);
  });

  it('topics show only Question and Asked: no change column, chips or New badge', () => {
    const html = render(busy());
    const t = text(html);
    expect(html).not.toMatch(/class="chip|class="h-c"|class="pill"/);
    expect(t).toMatch(/Question\s+Asked/);
    expect(t).not.toMatch(/\bChange\b|\bNew\b/);
  });

  it('usage numbers show a plain change line against the previous period', () => {
    const html = render(busy());
    // 412 vs 368 = +12.0%; 1,038 vs 1,041 = -0.3%; 91% vs 87% relative = +4.6%; 14 vs 4 (previous under 10) = +10.
    expect(html).toMatch(/<span class="delta up">[\s\S]*?>12\.0% <span class="vs">vs previous 30 days<\/span>/);
    expect(html).toMatch(/<span class="delta down">[\s\S]*?>0\.3% <span class="vs">/);
    expect(html).toMatch(/<span class="delta up">[\s\S]*?>4\.6% <span class="vs">/);
    expect(html).toMatch(/<span class="delta up">[\s\S]*?>10 <span class="vs">/);
    expect(html).not.toContain('pts');
    const same = render(busy({ usage: { ...busy().usage, previous: { conversations: 412, questions: 1038, answeredPct: 91, emailRequests: 14 } } }));
    expect((same.match(/<span class="delta same">Same as previous 30 days<\/span>/g) ?? []).length).toBe(4);
  });

  it('shows no change line when there is no previous period, or a field is null', () => {
    expect(render(busy({ range: 90, usage: { ...busy().usage, previous: null } }))).not.toContain('class="delta');
    const html = render(busy({ usage: { ...busy().usage, previous: { conversations: null, questions: 1000, answeredPct: null, emailRequests: 14 } } }));
    expect((html.match(/class="delta /g) ?? []).length).toBe(2);
    expect(render(empty())).not.toContain('class="delta');
  });

  it('shows every percentage to one decimal, Answered change relative, and "Same" when it rounds to 0.0%', () => {
    const m = busy({ usage: { ...busy().usage, answeredPct: 91.3043, languages: [{ lang: 'en', pct: 78.24 }, { lang: 'es', pct: 15.06 }, { lang: 'de', pct: 6.7 }],
      previous: { conversations: 412, questions: 100000, answeredPct: 87, emailRequests: 0 } } });
    const html = render(m);
    expect(html).toContain('>91.3%</span>');
    for (const p of ['78.2%', '15.1%', '6.7%']) expect(html).toContain(`>${p}</span>`);
    expect(html).toMatch(/<span class="delta up">[\s\S]*?>4\.9% <span class="vs">/); // (91.3 - 87.0) / 87.0
    expect(html).toMatch(/<span class="delta down">[\s\S]*?>99\.0% <span class="vs">/); // 1,038 vs 100,000
    expect(html).toMatch(/<span class="delta up">[\s\S]*?>14 <span class="vs">/); // email 14 vs 0: absolute
    expect(html).toContain('<span class="delta same">Same as previous 30 days</span>'); // conversations 412 vs 412
    const tiny = render(busy({ usage: { ...busy().usage, questions: 10001, previous: { conversations: 412, questions: 10000, answeredPct: 0, emailRequests: 14 } } }));
    expect((tiny.match(/class="delta same"/g) ?? []).length).toBe(3); // +0.01% shows as Same; answered from 0 has no line
  });

  it('never puts a × after a count', () => {
    expect(render(busy())).not.toContain('×');
  });

  it('words an open gap count as its stored total', () => {
    expect(text(render(busy()))).toMatch(/asked 7 times\s+in total/i);
  });

  it('uses the first full character for the monogram and words a zero handoff count', () => {
    const html = render({ ...empty(), tenantName: '\u{1F6B2} Bikes' });
    expect(html).toContain('<span class="mark" aria-hidden="true">\u{1F6B2}</span>');
    expect(text(html)).toMatch(/No one handed over yet/);
    expect(text(html)).not.toMatch(/Visitors handed to you/);
  });

  it('hides the missing-information section when missing is null', () => {
    const html = render(busy({ missing: null }));
    expect(text(html)).not.toMatch(/Missing information/);
    expect(html).not.toContain(`/o/${ID}/answer`);
    expect(text(render(busy()))).toMatch(/Missing information/);
  });

  it('range links are plain query links with the current one marked', () => {
    const html = render(busy({ range: 7 }));
    for (const r of [7, 30, 90]) expect(html).toMatch(new RegExp(`<a [^>]*href="\\?range=${r}"`));
    expect(html).toMatch(/<a [^>]*href="\?range=7"[^>]*aria-current="page"/);
    expect(html).not.toMatch(/<a [^>]*href="\?range=30"[^>]*aria-current/);
  });

  it('forms post to the owner routes with the B2 field names', () => {
    const html = render(busy());
    for (const a of ['answer', 'dismiss', 'edit', 'delete', 'signout-all']) {
      expect(html).toContain(`<form method="post" action="/o/${ID}/${a}"`);
    }
    expect(html).toMatch(/name="gap_id" value="12"/);
    expect(html).toMatch(/name="answer_id" value="5"/);
    expect(html).toMatch(/<textarea[^>]*name="answer"/);
    expect(html).not.toMatch(/name="t"/);
  });

  it('read-only mode disables every control', () => {
    const html = render(busy({ sample: true }), { readOnly: true });
    const controls = html.match(/<(button|textarea)\b[^>]*>/g) ?? [];
    expect(controls.length).toBeGreaterThan(0);
    for (const c of controls) expect(c).toContain('disabled');
    const live = render(busy());
    expect(live).not.toMatch(/<(button|textarea)\b[^>]*disabled/);
  });
});
