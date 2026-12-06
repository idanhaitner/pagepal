// Screenshots of the live demo sites (Task 44). Needs network access to the live hosts; costs a few Haiku calls.
// Usage: tsx scripts/live-screenshots.ts [--site-base URL]
import { chromium, type Page } from 'playwright';
import { mkdirSync } from 'node:fs';

const site = (() => {
  const i = process.argv.indexOf('--site-base');
  return (i > 0 ? process.argv[i + 1] : 'https://chatbot-demo.idanhaitner.dev').replace(/\/$/, '');
})();
const OUT = 'report/screenshots';

// The widget uses a closed shadow root; the screenshot browser forces it open (test-only, production code unchanged).
async function open(page: Page) {
  await page.addInitScript(() => {
    const orig = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      return orig.call(this, { ...init, mode: 'open' });
    };
  });
}

async function ask(page: Page, text: string, expectForm = false) {
  const before = await page.locator('.m.bot').count();
  const input = page.locator('#ssb-q');
  if (!(await input.isVisible())) await page.locator('button.launcher').click();
  await input.fill(text);
  await input.press('Enter');
  if (expectForm) await page.locator('form.ho').last().waitFor({ timeout: 40_000 });
  else await page.waitForFunction(() => true).then(() => page.locator('.m.bot').nth(before).waitFor({ timeout: 40_000 }));
  await page.waitForTimeout(1500);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
  const browser = await chromium.launch({ proxy, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  const views = [
    { tag: 'desktop', opts: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 } },
    { tag: 'phone', opts: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true } },
  ];
  const sites = [
    { id: 'bike-hire', answerQ: 'How much does it cost to hire a city bike for a day?', unsureQ: 'Do you rent out electric scooters in Paris?' },
    { id: 'pagestack', answerQ: 'What are the API rate limits for each plan?', unsureQ: 'Can Pagestack publish to my Mars colony intranet?' },
  ];
  for (const v of views) {
    for (const s of sites) {
      const ctx = await browser.newContext({ ...v.opts, locale: 'en-US' });
      const page = await ctx.newPage();
      await open(page);
      await page.goto(`${site}/sites/${s.id}/`, { waitUntil: 'networkidle' });
      await ask(page, s.answerQ);
            await page.screenshot({ path: `${OUT}/live-${s.id}-answer-${v.tag}.png` });
      await ask(page, s.unsureQ, true);
            await page.screenshot({ path: `${OUT}/live-${s.id}-not-sure-${v.tag}.png` });
      await ctx.close();
    }
  }
  // second language (Spanish interface and answer) on the bike-hire site, desktop and phone
  for (const v of views) {
    const ctx = await browser.newContext({ ...v.opts, locale: 'es-ES' });
    const page = await ctx.newPage();
      await open(page);
    await page.goto(`${site}/sites/bike-hire/`, { waitUntil: 'networkidle' });
    await ask(page, '¿Cuánto cuesta alquilar una bicicleta de ciudad por un día?');
        await page.screenshot({ path: `${OUT}/live-bike-hire-es-${v.tag}.png` });
    await ctx.close();
  }
  await browser.close();
}
main().catch((e) => { console.error(e instanceof Error ? e.name : 'failed'); process.exitCode = 1; });
