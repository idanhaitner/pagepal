// Generates demo-sites/kirihama/seasonal-board.png: a picture of a chalkboard of winter specials for the Kirihama-tei
// demo, shown on photo-menu.html. Its dishes and prices appear nowhere else on the site, so only image ingest
// (Claude vision) can answer questions about them. Screenshot by headless Chromium, like make-menu-pdf.ts.
// Usage: npm run make:menu-image   (CHROME_PATH optional, as for e2e)
import { chromium } from '@playwright/test';

const specials: [string, string, string][] = [
  ['ぶり大根定食', '1,450円', '霧浜港のぶりと大根をしょうゆで煮込みました。ご飯・みそ汁・小鉢付き。'],
  ['柚子みそ田楽', '680円', '大根とこんにゃくに、柚子みそを塗って焼きました。'],
  ['甘酒（温）', '380円', '米こうじの甘酒です。アルコールは入っていません。'],
];

const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>季節のおすすめ</title>
<style>
body { margin: 0; background: #6b4a2b; font-family: "Hiragino Maru Gothic ProN", "Hiragino Sans", "Noto Sans JP", sans-serif; }
.board { margin: 24px; padding: 32px 36px; background: #24372c; color: #f4f1e6; border-radius: 6px; min-height: 640px;
  box-shadow: inset 0 0 40px rgba(0,0,0,.5); }
h1 { font-size: 40px; letter-spacing: .15em; margin: 0 0 4px; text-align: center; color: #f7d774; }
.sub { text-align: center; margin: 0 0 28px; font-size: 18px; }
.dish { margin: 0 0 26px; } .row { display: flex; justify-content: space-between; font-size: 28px; border-bottom: 2px dashed #8fa596; }
.desc { font-size: 17px; margin: 6px 0 0; color: #d9dccf; }
.foot { margin-top: 36px; font-size: 15px; text-align: center; color: #b9c2b4; }
</style></head><body><div class="board">
<h1>季節のおすすめ</h1>
<p class="sub">冬の黒板メニュー（12月〜2月）・価格は税込</p>
${specials.map(([n, p, d]) => `<div class="dish"><div class="row"><span>${n}</span><span>${p}</span></div><p class="desc">${d}</p></div>`).join('\n')}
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
