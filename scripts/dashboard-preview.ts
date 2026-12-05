/**
 * Design preview for the owner dashboard (Task 32): renders fixed, clearly fictional models and screenshots them
 * at desktop (1280) and phone (iPhone 13), light and dark, into report/screenshots/dashboard-*.png.
 * No database, no network, no AI. Run: npx tsx scripts/dashboard-preview.ts
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, devices } from 'playwright';
import { sampleDashboardModel, type DashboardModel } from '../src/insights/stats.js';
import { renderDashboard, type DashboardViewOptions } from '../src/server/dashboardView.js';
import type { Tenant } from '../src/tenants/types.js';

const NOW = new Date('2026-12-05T10:00:00Z');
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);
const topic = (label: string, count: number, wordings: string[] = [label]) => ({ label, count, wordings });

const busy: DashboardModel = {
  tenantName: 'Tidewell Bike Rentals',
  accent: '#1b5fd1',
  range: 30,
  countingSince: ago(64),
  usage: {
    conversations: 412, questions: 1038, answeredPct: 91.3, emailRequests: 14,
    topPages: ['/prices', '/hours', '/bikes'],
    languages: [{ lang: 'en', pct: 78.2 }, { lang: 'es', pct: 15.1 }, { lang: 'de', pct: 6.7 }],
    previous: { conversations: 368, questions: 1059, answeredPct: 87.0, emailRequests: 14 },
  },
  topics: [
    topic('What are your opening hours?', 31, ['What are your opening hours?', 'open on sunday?', 'what time do you close']),
    topic('How much is a city bike for a day?', 24),
    topic('Do you have electric bikes?', 17, ['Do you have electric bikes?', 'e-bike rental?']),
    topic('Can I return the bike at the harbour?', 12),
    topic('Is there parking?', 9),
    topic('Do you rent child seats?', 7),
    topic('Is a helmet included?', 6),
    topic('Can I book for a group of 10?', 4),
  ],
  missing: {
    open: [
      { gapId: 41, label: 'Can I bring my dog?', count: 7, wordingCount: 3, lastSeen: ago(2), wordings: ['dog in trailer?', 'pets allowed?', 'can my dog come'] },
      { gapId: 38, label: 'Do you deliver bikes to hotels?', count: 4, wordingCount: 2, lastSeen: ago(5), wordings: ['Do you deliver bikes to hotels?', 'delivery to the Seaview hotel?'] },
      { gapId: 35, label: 'Is there a student discount?', count: 2, wordingCount: 1, lastSeen: ago(11), wordings: ['Is there a student discount?'] },
    ],
    answered: [
      { answerId: 9, question: 'Do you rent tandems?', answer: 'Yes, we have two tandems. Book a day ahead so we can have one ready for you.', updatedAt: ago(1) },
      { answerId: 7, question: 'Can I pay by card?', answer: 'Yes, all major cards and contactless.', updatedAt: ago(9) },
    ],
  },
  sample: false,
};

const empty: DashboardModel = {
  tenantName: 'Quillmesh',
  accent: '#1b5fd1',
  range: 30,
  countingSince: null,
  usage: { conversations: null, questions: 0, answeredPct: null, emailRequests: 0, topPages: [], languages: [], previous: null },
  topics: [],
  missing: { open: [], answered: [] },
  sample: false,
};

const long = 'Hi, we are a team of six and want to move our whole docs workspace over from our old wiki next month, can your importer keep the nested page tree, the comments and the page history, or do we lose the history?';
const gapFixer: DashboardModel = {
  tenantName: 'Quillmesh',
  accent: '#0f7b6c',
  range: 7,
  countingSince: ago(3),
  usage: {
    conversations: 38, questions: 61, answeredPct: 73.77, emailRequests: 3,
    topPages: ['/docs/getting-started/importing-from-another-wiki-with-attachments', '/pricing', '/docs/api'],
    languages: [{ lang: 'en', pct: 88.52 }, { lang: 'fr', pct: 8.2 }, { lang: 'nl', pct: 3.28 }],
    // Counting began 3 days ago, so conversations have no fair comparison; email under 10 shows an absolute difference.
    previous: { conversations: null, questions: 47, answeredPct: 78.72, emailRequests: 5 },
  },
  topics: [
    topic('How do I invite my team?', 9),
    topic('Does Quillmesh have an API?', 6),
    topic('Can I export everything as Markdown?', 4),
  ],
  missing: {
    open: [
      { gapId: 102, label: long, count: 12, wordingCount: 5, lastSeen: ago(0), wordings: [
        'can the importer keep page history when moving from our old wiki, including every revision and the author of each one?',
        'please email me at j***@***.com about migrating 4,000 pages',
        'migration keeps comments??',
      ] },
      { gapId: 99, label: 'Is there a self-hosted version for teams that cannot use the cloud for compliance reasons?', count: 5, wordingCount: 2, lastSeen: ago(1), wordings: ['on-prem option?'] },
      { gapId: 97, label: 'SSO?', count: 1, wordingCount: 1, lastSeen: ago(6), wordings: ['SSO?'] },
    ],
    answered: [
      { answerId: 21, question: 'Do you offer a discount for non-profits?', answer: 'Yes. Registered non-profits get 50% off any plan.\nWrite to us from your organisation email and we will set it up the same day.', updatedAt: ago(2) },
    ],
  },
  sample: false,
};

const demoTenant: Tenant = {
  id: 'tidewell-demo', name: 'Tidewell Bike Rentals', tier: 'local', allowedOrigins: [], allowedLinkDomains: [], sources: {},
  rateLimit: { max: 20, windowSec: 600 }, dailySpendCapUsd: 1, handoff: {}, gapFixer: true,
};
const sample = sampleDashboardModel(demoTenant, [
  'What are your opening hours?', 'How much is a city bike?', 'Do you have electric bikes?', 'Is there parking?', 'Do you rent child seats?',
], NOW);

const models: Array<{ key: string; model: DashboardModel; opts: DashboardViewOptions }> = [
  { key: 'busy', model: busy, opts: { tenantId: 'tidewell-bikes', now: NOW, expires: new Date(NOW.getTime() + 30 * DAY) } },
  { key: 'empty', model: empty, opts: { tenantId: 'quillmesh', now: NOW } },
  { key: 'gapfixer', model: gapFixer, opts: { tenantId: 'quillmesh', now: NOW } },
  { key: 'sample', model: sample, opts: { tenantId: demoTenant.id, now: NOW, readOnly: true } },
];

const outDir = join(process.cwd(), 'report', 'screenshots');
mkdirSync(outDir, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'dashboard-preview-'));
const browser = await chromium.launch();
try {
  for (const { key, model, opts } of models) {
    const file = join(tmp, `${key}.html`);
    writeFileSync(file, renderDashboard(model, opts));
    for (const [device, ctxOpts] of [
      ['desktop', { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }],
      ['phone', { ...devices['iPhone 13'], deviceScaleFactor: 2 }],
    ] as const) {
      for (const scheme of ['light', 'dark'] as const) {
        const ctx = await browser.newContext({ ...ctxOpts, colorScheme: scheme });
        const page = await ctx.newPage();
        await page.goto(pathToFileURL(file).href);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (overflow > 0) console.warn(`WARN ${key} ${device} ${scheme}: horizontal overflow ${overflow}px`);
        const out = join(outDir, `dashboard-${key}-${device}-${scheme}.png`);
        await page.screenshot({ path: out, fullPage: true });
        console.log(out);
        await ctx.close();
      }
    }
  }
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
