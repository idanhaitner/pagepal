// Runs the vision sample (evals/vision/, made by make-vision-sample.ts) through the real image-ingest code
// (extractImageDocs: size floor, type sniffing, spend checks, the production prompt and model), one image at a time,
// and writes evals/vision-report.md with accuracy against the ground truth and the measured cost of each image.
// Raw transcriptions go to evals/vision/transcripts/ for review.
// Usage: CHATBOT_ANTHROPIC_API_KEY=... npm run vision-sample   (about $0.01 for 20 images; DEMO_FAKE_AI=1 for a free dry run)
//        npm run vision-sample -- --rescore   (no AI: re-score the saved transcripts and evals/vision/run.json after a scorer change)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { openDb } from '../src/db/client.js';
import { createAnthropicLlm, createFakeLlm, type Llm, type LlmResponse } from '../src/ai/llm.js';
import { extractImageDocs } from '../src/ingest/images.js';
import { MODELS } from '../src/config/models.js';
import { costUsd } from '../src/security/spend.js';
import type { Tenant } from '../src/tenants/types.js';
import { scoreCase, type CaseScore, type SampleCase } from './visionScore.js';

const DIR = 'evals/vision';
const ORIGIN = 'http://vision-sample.test';
const cases: SampleCase[] = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8'));
const fake = process.env.DEMO_FAKE_AI === '1';
const rescore = process.argv.includes('--rescore');
// A dry run writes outside the repo, so it can never be mistaken for a measurement.
const OUT = fake ? '/tmp/vision-sample-fake' : DIR;
const REPORT = fake ? `${OUT}/vision-report.md` : 'evals/vision-report.md';

// The fake replies with the ground truth, one item per line: it checks the harness and scorer, not the model.
const fakeLlm = createFakeLlm(() => 'NONE');
let fakeCase: SampleCase | undefined;
const llmBase: Llm = fake
  ? {
      async complete(req) {
        await fakeLlm.complete(req);
        const c = fakeCase!;
        const text = c.expectNone ? 'NONE' : c.items.map((i) => [i.name, ...i.prices].join('  ')).join('\n');
        return { text, inputTokens: 1500, outputTokens: 200 };
      },
    }
    : rescore
    ? { complete: () => Promise.reject(new Error('--rescore makes no AI calls')) }
    : createAnthropicLlm(process.env.CHATBOT_ANTHROPIC_API_KEY ?? (console.error('CHATBOT_ANTHROPIC_API_KEY is not set (or DEMO_FAKE_AI=1)'), process.exit(1)));

// Record each call's usage, text and latency.
type Call = LlmResponse & { ms: number };
let last: Call | undefined;
const llm: Llm = {
  async complete(req) {
    const t = Date.now();
    const res = await llmBase.complete(req);
    last = { ...res, ms: Date.now() - t };
    return res;
  },
};

const tenant: Tenant = {
  id: 'vision-sample', name: 'Vision sample', tier: 'local', allowedOrigins: [ORIGIN], allowedLinkDomains: ['vision-sample.test'],
  sources: {}, rateLimit: { max: 10, windowSec: 60 }, dailySpendCapUsd: 1, handoff: {}, premium: true, imageIngest: true,
};

const serveFile = (async (input: string | URL | Request) => {
  const name = decodeURIComponent(new URL(String(input)).pathname.slice(1));
  try {
    return new Response(readFileSync(`${DIR}/${name}`), { headers: { 'content-type': 'image/jpeg' } });
  } catch {
    return new Response('not found', { status: 404 });
  }
}) as typeof fetch;

type Row = { c: SampleCase; s?: CaseScore; read: boolean; text: string; inTok: number; outTok: number; usd: number; ms: number; note?: string };
const rowsOut: Row[] = [];
const db = await openDb();
mkdirSync(`${OUT}/transcripts`, { recursive: true });

// Usage per image, saved so a re-score keeps the measured cost and time.
type Usage = { inTok: number; outTok: number; ms: number; read: boolean };
const RUN = `${OUT}/run.json`;
const saved: Record<string, Usage> = rescore ? JSON.parse(readFileSync(RUN, 'utf8')) : {};
const usageOut: Record<string, Usage> = {};

for (const c of cases) {
  if (rescore) {
    const u = saved[c.id];
    const t = readFileSync(`${OUT}/transcripts/${c.id}.txt`, 'utf8').trim();
    const text = t === 'NONE' ? '' : t;
    rowsOut.push({
      c, read: Boolean(u?.read), text, s: u?.read ? scoreCase(c, text) : undefined, note: u?.read ? undefined : t,
      inTok: u?.inTok ?? 0, outTok: u?.outTok ?? 0, ms: u?.ms ?? 0, usd: u ? costUsd(MODELS.answer, u.inTok, u.outTok) : 0,
    });
    continue;
  }
  fakeCase = c;
  last = undefined;
  const { docs, stats } = await extractImageDocs(
    { db, llm, fetchFn: serveFile, limits: { maxImages: 1, maxUsd: 0.05, maxMs: 120_000 } },
    tenant,
    { candidates: [{ pageUrl: `${ORIGIN}/menu`, pageTitle: 'Menu', image: { url: `${ORIGIN}/${c.file}`, alt: '' } }], scannedPdfs: [] },
  );
  const call = last as Call | undefined; // set by the wrapper during the await above
  const text = docs[0]?.text ?? '';
  const read = Boolean(call);
  const note = !read ? `not read (${JSON.stringify(stats)})` : undefined;
  writeFileSync(`${OUT}/transcripts/${c.id}.txt`, read ? (text || 'NONE') + '\n' : `${note}\n`);
  const r: Row = {
    c, read, text, note,
    s: read ? scoreCase(c, text) : undefined,
    inTok: call?.inputTokens ?? 0, outTok: call?.outputTokens ?? 0, ms: call?.ms ?? 0,
    usd: call ? costUsd(MODELS.answer, call.inputTokens, call.outputTokens) : 0,
  };
  rowsOut.push(r);
  usageOut[c.id] = { inTok: r.inTok, outTok: r.outTok, ms: r.ms, read };
  const acc = r.s ? (c.expectNone ? (r.s.noneOk ? 'NONE ok' : 'NOT NONE') : `${r.s.exact}/${c.items.length}`) : 'skipped';
  console.log(`${c.id.padEnd(34)} ${acc.padEnd(9)} in ${r.inTok} out ${r.outTok} $${r.usd.toFixed(5)} ${r.ms} ms${r.s?.invented.length ? ` INVENTED: ${r.s.invented.join('; ')}` : ''}`);
}

if (!rescore) writeFileSync(RUN, JSON.stringify(usageOut, null, 2) + '\n');

// ---------------------------------------------------------------- report
const read = rowsOut.filter((r) => r.read);
const menu = read.filter((r) => !r.c.expectNone);
const items = menu.reduce((n, r) => n + r.c.items.length, 0);
const exact = menu.reduce((n, r) => n + r.s!.exact, 0);
const split = menu.reduce((n, r) => n + r.s!.split, 0);
const wrong = menu.flatMap((r) => r.s!.wrong.map((x) => `${r.c.id}: ${x}`));
const unmarked = menu.flatMap((r) => r.s!.unmarkedStruck.map((x) => `${r.c.id}: ${x}`));
const notFound = items - exact - split - wrong.length;
const allExact = menu.filter((r) => r.s!.exact === r.c.items.length).length;
const invented = read.flatMap((r) => r.s!.invented.map((x) => `${r.c.id}: ${x}`));
const controls = read.filter((r) => r.c.expectNone);
const costs = read.map((r) => r.usd).sort((a, b) => a - b);
const total = costs.reduce((a, b) => a + b, 0);
const pct = (p: number) => costs[Math.min(costs.length - 1, Math.floor(p * costs.length))] ?? 0;
const usd = (x: number) => `$${x.toFixed(5)}`;
const kb = (b: number) => `${Math.round(b / 1024)} KB`;

const md = [
  `# Vision sample: menu photos read by image ingest${fake ? ' (FAKE AI dry run, not a measurement)' : ''}`,
  '',
  `${rescore ? 'Re-scored' : 'Run'} ${new Date().toISOString().slice(0, 10)} with \`npm run vision-sample\`: ${cases.length} photo-like pictures of fictional menus (\`evals/vision/\`, made by \`scripts/make-vision-sample.ts\`), each read once through \`extractImageDocs\` with the production prompt, model (${MODELS.answer}) and guards. Accuracy is scored against the ground truth in \`evals/vision/manifest.json\` by \`scripts/visionScore.ts\`; raw output is in \`evals/vision/transcripts/\`. Costs use the token counts the API returned and the prices in \`src/config/models.ts\`.`,
  '',
  '## Summary',
  '',
  `- Images read: ${read.length} of ${cases.length}${read.length < cases.length ? ` (${cases.length - read.length} skipped by the ingest filters)` : ''}.`,
  `- Menu items with name and every price on one line: **${exact} of ${items}** (${((100 * exact) / Math.max(1, items)).toFixed(1)}%).`,
  `- Right price, but on the line after the name: ${split}. Name found with a wrong or missing price: **${wrong.length}**${wrong.length ? ` (${wrong.join('; ')})` : ''}. Name not found: ${notFound}.`,
  `- Struck-through old prices kept without any mark: ${unmarked.length}${unmarked.length ? ` (${unmarked.join('; ')})` : ''}.`,
  `- Images with every item exact: ${allExact} of ${menu.length}.`,
  `- Invented content (out-of-frame dishes, a guessed price under a cup): ${invented.length ? invented.join('; ') : 'none'}.`,
  `- Controls (no menu text, expect NONE): ${controls.filter((r) => r.s!.noneOk).length} of ${controls.length} replied NONE.`,
  `- Cost per image: median ${usd(pct(0.5))}, max ${usd(costs.at(-1) ?? 0)}, mean ${usd(total / Math.max(1, costs.length))}; total ${usd(total)} for ${read.length} images.`,
  `- Input tokens per image: ${Math.min(...read.map((r) => r.inTok))} to ${Math.max(...read.map((r) => r.inTok))}; output tokens: ${Math.min(...read.map((r) => r.outTok))} to ${Math.max(...read.map((r) => r.outTok))}.`,
  '',
  '## Per image',
  '',
  '| Image | Condition | Lang | Size | Exact | In tok | Out tok | Cost | Time | Missed or invented |',
  '|---|---|---|---|---|---|---|---|---|---|',
  ...rowsOut.map((r) => {
    const acc = !r.s ? 'skipped' : r.c.expectNone ? (r.s.noneOk ? 'NONE' : 'text') : `${r.s.exact}/${r.c.items.length}`;
    const issues = r.s ? [...r.s.missed, ...r.s.unmarkedStruck, ...r.s.invented.map((x) => `INVENTED ${x}`)].join('; ') : r.note ?? '';
    return `| ${r.c.id} | ${r.c.condition} | ${r.c.lang} | ${r.c.widthPx}x${r.c.heightPx}, ${kb(r.c.bytes)} | ${acc} | ${r.inTok} | ${r.outTok} | ${usd(r.usd)} | ${(r.ms / 1000).toFixed(1)} s | ${issues.replace(/\|/g, '\\|') || ''} |`;
  }),
  '',
].join('\n');
writeFileSync(REPORT, md);
console.log(`\n${exact}/${items} items exact, ${split} on the next line, ${wrong.length} wrong, ${invented.length} invented, total ${usd(total)}; wrote ${REPORT}`);
await db.close();
