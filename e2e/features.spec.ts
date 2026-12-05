import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { STRINGS } from '../widget/src/i18n.js';

// Round 1 features end to end: per-page chips, Spanish and Arabic widgets, the owner (gap fixer) flow.
// Fake mode in CI; screenshots (and the digest sample) are only kept in real-AI runs.
const REAL_AI = process.env.DEMO_FAKE_AI !== '1';
const SHOTS = 'report/screenshots';
const HOOKS = 'http://127.0.0.1:8788'; // scripts/e2e-server.ts (test-only)

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const orig = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      return orig.call(this, { ...init, mode: 'open' });
    };
  });
});

async function shot(page: Page, name: string) {
  if (!REAL_AI) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const chipsOn = async (page: Page, path: string): Promise<string[]> => {
  await page.goto(path);
  const launcher = page.locator('button.launcher');
  if ((await launcher.getAttribute('aria-expanded')) !== 'true') await launcher.click();
  const chips = page.locator('.chips button');
  await expect(chips.first()).toBeVisible();
  // The page's own questions arrive from /v1/suggest after the first open.
  await expect.poll(async () => (await chips.allTextContents()).join('|'), { timeout: 15_000 }).not.toBe('');
  await page.waitForTimeout(1500);
  return (await chips.allTextContents()).map((s) => s.trim());
};

const PAGES: { id: string; a: string; b: string; staticChip: string }[] = [
  { id: 'bike-hire', a: '/sites/bike-hire/prices.html', b: '/sites/bike-hire/deposits-id.html', staticChip: 'Do you run guided tours?' },
  { id: 'pagestack', a: '/sites/pagestack/plans.html', b: '/sites/pagestack/api-limits.html', staticChip: 'How do I export my workspace?' },
];

for (const { id, a, b, staticChip } of PAGES) {
  test(`${id}: suggested chips differ between two pages`, async ({ page }) => {
    const chipsA = await chipsOn(page, a);
    await page.evaluate(() => sessionStorage.clear());
    await page.evaluate(() => localStorage.clear());
    const chipsB = await chipsOn(page, b);
    expect(chipsA.length).toBeGreaterThan(0);
    expect(chipsB.length).toBeGreaterThan(0);
    expect(chipsA).not.toEqual(chipsB);
    expect(chipsA).not.toContain(staticChip); // the per-page chips replaced the site-wide ones
    if (id === 'bike-hire') {
      await shot(page, 'chips-page-b');
      await chipsOn(page, a);
      await shot(page, 'chips-page-a');
    }
  });
}

test.describe('Spanish browser', () => {
  test.use({ locale: 'es-ES' });
  test('widget shows Spanish interface text', async ({ page }) => {
    await page.goto('/sites/pagestack/');
    const t = STRINGS.es;
    await expect(page.locator('button.launcher')).toHaveAttribute('aria-label', t.open);
    await page.locator('button.launcher').click();
    await expect(page.locator('#ssb-q')).toHaveAttribute('placeholder', t.placeholder);
    await expect(page.locator('.m.hi p').first()).toHaveText(t.hello);
    await expect(page.locator('.panel')).toHaveAttribute('dir', 'ltr');
    await shot(page, 'widget-es');
  });
});

test.describe('Arabic browser', () => {
  test.use({ locale: 'ar-SA' });
  test('widget lays out right to left', async ({ page }) => {
    await page.goto('/sites/pagestack/');
    const t = STRINGS.ar;
    await page.locator('button.launcher').click();
    await expect(page.locator('.panel')).toHaveAttribute('dir', 'rtl');
    expect(await page.locator('.panel').evaluate((e) => getComputedStyle(e).direction)).toBe('rtl');
    await expect(page.locator('#ssb-q')).toHaveAttribute('placeholder', t.placeholder);
    await shot(page, 'widget-ar');
  });
});

test('owner flow: not-sure, owner answers via the private link, the bot then answers "From <business>"', async ({ page, request }) => {
  const tenantName = 'Port Alder Bike Hire';
  const question = 'Do you hire out dog trailers for bikes?';
  await page.goto('/sites/bike-hire/');
  await page.locator('button.launcher').click();
  const input = page.locator('#ssb-q');
  await input.fill(question);
  await input.press('Enter');
  const first = page.locator('.m.bot').first();
  await expect(first.locator('form.ho input[type="email"]')).toBeVisible({ timeout: 30_000 });

  // updateGaps + owner link through the test-only hook (never a public route).
  const res = await request.post(`${HOOKS}/gaps?tenant=bike-hire`, { headers: { 'X-E2E-Hook': '1' } });
  expect(res.ok()).toBe(true);
  const { link, text } = (await res.json()) as { link: string | null; text: string };
  expect(link).toMatch(/\/o\/bike-hire\?t=[0-9a-f]{64}$/);
  if (REAL_AI) {
    mkdirSync('report', { recursive: true });
    writeFileSync('report/digest-sample.txt', text.replace(/\?t=[0-9a-f]{64}/g, '?t=<private-token>'));
  }

  const owner = await page.context().newPage();
  await owner.goto(link!);
  await owner.getByRole('button', { name: 'Sign in' }).click(); // the link only shows a button; signing in is a POST
  await expect(owner).toHaveURL(/\/o\/bike-hire$/);
  const card = owner.locator('li.gap', { hasText: question }).first();
  await expect(card).toBeVisible();
  if (!(await card.locator('textarea').isVisible())) await card.locator('summary', { hasText: 'Answer' }).click();
  await owner.screenshot({ path: REAL_AI ? `${SHOTS}/owner-page.png` : test.info().outputPath('owner-page.png'), fullPage: true });
  await card.locator('textarea').fill('Yes, we hire out dog trailers for 6 euros a day. Please tell us the size of your dog when you book so we can pick the right one.');
  await card.getByRole('button', { name: 'Save answer' }).click();
  await expect(owner.locator('li.ans', { hasText: question })).toContainText('dog trailers');
  await owner.close();

  // Ask again in a fresh widget session: now answered, with the owner source.
  await page.evaluate(() => { sessionStorage.clear(); localStorage.clear(); });
  await page.goto('/sites/bike-hire/');
  await page.locator('button.launcher').click();
  await page.locator('#ssb-q').fill(question);
  await page.locator('#ssb-q').press('Enter');
  const bot = page.locator('.m.bot').first();
  await expect(bot).toBeVisible({ timeout: 30_000 });
  await expect(bot.locator('form.ho')).toHaveCount(0);
  await expect(bot).toContainText(`From ${tenantName}`);
});
