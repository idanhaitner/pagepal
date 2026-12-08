// Generates demo-sites/kirihama/seasonal-board.png: a photo-style picture of the printed winter specials card for the
// Kirihama-tei demo, lying on the restaurant's limestone table, shown on photo-menu.html. (The file keeps its old name:
// the evals and tests point at it; until 2026-12-08 it was a chalkboard.) Its dishes and prices appear nowhere else on the site, so only image ingest
// (Claude vision) can answer questions about them. Screenshot by headless Chromium, like make-menu-pdf.ts.
// Usage: npm run make:menu-image   (CHROME_PATH optional, as for e2e)
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const specials: [string, string, string][] = [
  ['ぶり大根定食', '1,450円', '霧浜港のぶりと大根をしょうゆで煮込みました。ご飯・みそ汁・小鉢付き。'],
  ['柚子みそ田楽', '680円', '大根とこんにゃくに、柚子みそを塗って焼きました。'],
  ['甘酒（温）', '380円', '米こうじの甘酒です。アルコールは入っていません。'],
];

// The table is a crop of the site's own (AI-generated) hero photo; the card is drawn here in the site's type and colours.
const table = `data:image/webp;base64,${readFileSync('demo-sites/shared/kirihama/kaisendon.webp').toString('base64')}`;
const mark = `<svg viewBox="0 0 40 40" fill="none" stroke="#b8461f" stroke-width="1.6" stroke-linecap="round"><circle cx="20" cy="20" r="18.2"/><path d="M8 15.5c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0 4 1.6 6 0"/><path d="M6.5 21c2.2-1.7 4.3-1.7 6.5 0s4.3 1.7 6.5 0 4.3-1.7 6.5 0 4.3 1.7 6.5 0"/><path d="M8 26.5c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0 4 1.6 6 0"/></svg>`;

const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>季節のおすすめ</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; width: 600px; height: 800px; overflow: hidden; background: #ece4d8 url("${table}") 4% 72% / 330% auto no-repeat; }
body::after { content: ""; position: absolute; inset: 0; background: radial-gradient(90% 70% at 50% 45%, transparent 55%, rgba(60, 45, 30, .18)); }
.card { position: absolute; left: 62px; top: 58px; width: 476px; height: 676px; transform: rotate(-1.6deg);
  padding: 46px 44px 34px; color: #1c2622;
  background: linear-gradient(160deg, #fdfbf7 0%, #f8f4ec 60%, #f3eee5 100%);
  box-shadow: 0 1px 1px rgba(60,45,30,.12), 0 18px 24px -14px rgba(60,45,30,.45), 0 42px 70px -30px rgba(60,45,30,.5); }
.card::before { content: ""; position: absolute; inset: 14px; border: 1px solid rgba(184,70,31,.55); outline: 1px solid rgba(184,70,31,.25); outline-offset: 4px; pointer-events: none; }
.fibre { position: absolute; inset: 0; opacity: .5; pointer-events: none; }
.head { display: flex; align-items: center; justify-content: center; gap: 10px; font-family: "Hiragino Mincho ProN", serif; font-weight: 600; font-size: 15px; letter-spacing: .3em; color: #545b55; }
.head svg { width: 26px; height: 26px; }
h1 { font-family: "Hiragino Mincho ProN", "Yu Mincho", serif; font-weight: 600; font-size: 36px; letter-spacing: .22em; text-align: center; margin: 22px 0 6px; }
.sub { font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", sans-serif; text-align: center; margin: 0 0 34px; font-size: 13px; letter-spacing: .08em; color: #545b55; }
.dot { width: 5px; height: 5px; border-radius: 50%; background: #b8461f; margin: 0 auto 30px; }
.dish { margin: 0 0 28px; }
.row { display: flex; align-items: baseline; gap: 10px; font-family: "Hiragino Mincho ProN", "Yu Mincho", serif; font-weight: 600; font-size: 22px; letter-spacing: .06em; }
.lead { flex: 1; border-bottom: 1.5px dotted #b5a993; transform: translateY(-6px); }
.price { color: #b8461f; }
.desc { font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", sans-serif; font-size: 13.5px; line-height: 1.8; margin: 6px 0 0; color: #4c534d; letter-spacing: .03em; }
.foot { position: absolute; left: 0; right: 0; bottom: 34px; font-family: "Hiragino Sans", sans-serif; font-size: 11px; text-align: center; color: #7a7f78; letter-spacing: .06em; }
</style></head><body>
<div class="card">
<svg class="fibre" viewBox="0 0 476 676" preserveAspectRatio="none"><filter id="f"><feTurbulence type="fractalNoise" baseFrequency=".9 .25" numOctaves="2" seed="5"/>
<feColorMatrix values="0 0 0 0 .55  0 0 0 0 .45  0 0 0 0 .32  0 0 0 .09 0"/></filter><rect width="476" height="676" filter="url(#f)"/></svg>
<div class="head">${mark}霧浜亭</div>
<h1>季節のおすすめ</h1>
<p class="sub">冬のお品書き（12月〜2月）・価格は税込</p>
<div class="dot"></div>
${specials.map(([n, p, d]) => `<div class="dish"><div class="row"><span>${n}</span><span class="lead"></span><span class="price">${p}</span></div><p class="desc">${d}</p></div>`).join('\n')}
<p class="foot">霧浜亭はデモ用の架空の店舗です。</p>
</div></body></html>`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
try {
  // deviceScaleFactor 2: a sharp 1200x1600 picture, well over the 300 px and 20 KB image-ingest minimums.
  const page = await browser.newPage({ viewport: { width: 600, height: 800 }, deviceScaleFactor: 2 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.screenshot({ path: 'demo-sites/kirihama/seasonal-board.png' });
  console.log('wrote demo-sites/kirihama/seasonal-board.png');
} finally {
  await browser.close();
}
