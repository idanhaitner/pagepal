// Generates demo-sites/kirihama/menu.pdf: a text-based (not scanned) Japanese menu for the Kirihama-tei demo.
// pdf-lib's standard fonts have no Japanese glyphs, so the PDF is printed by headless Chromium, which embeds a
// subset of a system Japanese font with a ToUnicode map (unpdf extracts the text). Facts must match menu.html.
// Usage: npm run make:menu-pdf   (CHROME_PATH optional, as for e2e)
import { chromium } from '@playwright/test';

const dishes: [string, string, string][] = [
  ['焼き魚定食（本日の地魚）', '1,400円', '小麦'],
  ['鶏の唐揚げ定食', '1,200円', '小麦'],
  ['豚の角煮定食', '1,500円', '小麦'],
  ['海鮮丼', '1,800円', 'えび、小麦'],
  ['精進定食【ヴィーガン】', '1,300円', '小麦、ごま'],
  ['きつねうどん', '900円', '小麦'],
  ['天ぷらうどん', '1,300円', '小麦、卵、えび'],
  ['野菜うどん【ヴィーガン】', '1,000円', '小麦'],
  ['枝豆', '400円', 'なし'],
  ['冷奴', '450円', 'なし'],
  ['野菜天ぷら盛り合わせ【ベジタリアン】', '950円', '小麦、卵'],
  ['だし巻き卵', '600円', '卵、小麦'],
  ['揚げ出し豆腐', '650円', '小麦'],
  ['抹茶アイス【ベジタリアン】', '450円', '乳'],
  ['わらび餅【ヴィーガン】', '500円', 'なし'],
  ['牡蠣フライ定食（冬季限定）', '1,600円', '小麦、卵、乳'],
  ['ざるそば（夏季限定）', '1,000円', 'そば、小麦'],
];

const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>霧浜亭 お品書き</title>
<style>
body { font-family: "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif; font-size: 11pt; line-height: 1.7; color: #222; }
h1 { font-size: 20pt; letter-spacing: .2em; margin: 0 0 4pt; } h2 { font-size: 13pt; border-bottom: 1px solid #999; margin-top: 14pt; }
table { border-collapse: collapse; width: 100%; } td, th { border: 1px solid #aaa; padding: 3pt 6pt; text-align: left; }
</style></head><body>
<h1>霧浜亭 お品書き</h1>
<p>印刷用のお品書きです。価格はすべて税込です。霧浜町港通り3-7。定休日：毎週火曜日。</p>
<h2>表示について</h2>
<p>【ヴィーガン】動物性の食材を一切使用していません（だしは昆布と干し椎茸のみ）。【ベジタリアン】肉・魚介を使用していません。卵または乳製品を含みます。表示のない料理には、肉・魚介、またはかつお節などの魚のだしが含まれる場合があります。</p>
<h2>季節限定</h2>
<p>牡蠣フライ定食（冬季限定・12月〜2月）1,600円。霧浜産の牡蠣を使ったフライに、ご飯・みそ汁・小鉢が付きます。</p>
<p>ざるそば（夏季限定・6月〜8月）1,000円。そば粉を使った冷たいそばです。つゆはかつお節のだしです。</p>
<h2>お飲み物</h2>
<p>緑茶（無料）、ウーロン茶 300円、ラムネ 350円、生ビール 600円、霧浜の地酒（一合）800円、梅酒 550円。</p>
<p>ノンアルコールビール 450円。</p>
<h2>アレルゲン一覧表</h2>
<p>特定原材料（卵、乳、小麦、そば、落花生、えび、かに、くるみ）とごまのうち、各料理に使用しているもの。</p>
<table><thead><tr><th>料理</th><th>価格</th><th>使用しているアレルゲン</th></tr></thead><tbody>
${dishes.map(([n, p, a]) => `<tr><td>${n}</td><td>${p}</td><td>${a}</td></tr>`).join('\n')}
</tbody></table>
<p>一つの厨房で小麦、そば、卵、乳、えび、かに、落花生、ごまを扱っており、調理器具と揚げ油（えびの天ぷらと同じ油）も共用しています。「なし」の料理にも、アレルゲンが混入する可能性があります。アレルギーをお持ちのお客様は、ご注文の前に必ずスタッフにお申し付けください。</p>
<p>霧浜亭はデモ用の架空の店舗です。</p>
</body></html>`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
try {
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.pdf({ path: 'demo-sites/kirihama/menu.pdf', format: 'A4', margin: { top: '16mm', bottom: '16mm', left: '16mm', right: '16mm' } });
  console.log('wrote demo-sites/kirihama/menu.pdf');
} finally {
  await browser.close();
}
