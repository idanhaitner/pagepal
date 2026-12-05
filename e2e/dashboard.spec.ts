import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

// Owner dashboard (B3) end to end: link -> sign-in button -> dashboard at the clean URL, session cookie, live topics and
// missing-information data, answering a gap, sign out everywhere, and the prospect sample. Fake mode in CI;
// screenshots are only kept in real-AI runs.
const REAL_AI = process.env.DEMO_FAKE_AI !== '1';
const SHOTS = 'report/screenshots';
const HOOKS = 'http://127.0.0.1:8788'; // scripts/e2e-server.ts (test-only)
const H = { 'X-E2E-Hook': '1' };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const orig = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      return orig.call(this, { ...init, mode: 'open' });
    };
  });
});

async function shot(page: Page, name: string, fullPage = true) {
  if (!REAL_AI) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
}

async function ask(page: Page, question: string): Promise<void> {
  await page.evaluate(() => { sessionStorage.clear(); localStorage.clear(); });
  await page.goto('/sites/bike-hire/');
  await page.locator('button.launcher').click();
  await page.locator('#ssb-q').fill(question);
  await page.locator('#ssb-q').press('Enter');
  await expect(page.locator('.m.bot').first()).toBeVisible({ timeout: 30_000 });
}

test('owner dashboard: sign in, live data, answer a gap, sign out everywhere', async ({ page, request, browser }) => {
  const answered = 'How much is an e-bike for a day?';
  const gap = 'Is there a phone charging point in the shop?';
  await page.goto('/sites/bike-hire/');
  await ask(page, answered);
  await expect(page.locator('.m.bot').first().locator('form.ho')).toHaveCount(0);
  await ask(page, gap);
  await expect(page.locator('.m.bot').first().locator('form.ho input[type="email"]')).toBeVisible({ timeout: 30_000 });

  // Topics + gaps job and the owner link, through the test-only hook (never a public route).
  const res = await request.post(`${HOOKS}/gaps?tenant=bike-hire`, { headers: H });
  expect(res.ok()).toBe(true);
  const { link } = (await res.json()) as { link: string | null };
  expect(link).toMatch(/\/o\/bike-hire\?t=[0-9a-f]{64}$/);

  // Own context: the owner browser has nothing to do with the visitor's.
  const ctx = await browser.newContext({ baseURL: 'http://localhost:8787' });
  const owner = await ctx.newPage();
  await owner.goto(link!);
  await expect(owner.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await owner.getByRole('button', { name: 'Sign in' }).click();
  await expect(owner).toHaveURL('http://localhost:8787/o/bike-hire'); // clean URL, no token
  await expect(owner.locator('h1')).toContainText('Port Alder Bike Hire');

  // Reload: the session cookie keeps the owner in.
  await owner.reload();
  await expect(owner.locator('h1')).toContainText('Port Alder Bike Hire');
  expect(owner.url()).not.toContain('t=');

  // Live data: the answered question is a topic ("Question | Asked"), the not-sure one a gap.
  const topics = owner.locator('#s-topics').locator('xpath=ancestor::section');
  await expect(topics.locator('li.topic', { hasText: answered })).toBeVisible();
  await expect(topics.locator('.t-cols')).toContainText('Asked');
  await expect(owner.locator('.kpis')).toContainText('Questions');
  const card = owner.locator('li.gap', { hasText: gap }).first();
  await expect(card).toBeVisible();
  await shot(owner, 'dashboard-e2e-desktop');

  // Answer the gap; it moves to Answered and the widget answers "From <business>".
  if (!(await card.locator('textarea').isVisible())) await card.locator('summary', { hasText: 'Answer' }).click();
  await card.locator('textarea').fill('Yes, a charging point sits by the counter, free to use while you wait.');
  await card.getByRole('button', { name: 'Save answer' }).click();
  await expect(owner.locator('li.ans', { hasText: gap })).toContainText('charging point');
  await expect(owner.locator('li.gap', { hasText: gap })).toHaveCount(0);

  await ask(page, gap);
  const bot = page.locator('.m.bot').first();
  await expect(bot.locator('form.ho')).toHaveCount(0);
  await expect(bot).toContainText('From Port Alder Bike Hire');

  // Phone viewport.
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.reload();
  await expect(owner.locator('h1')).toBeVisible();
  expect(await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(owner, 'dashboard-e2e-phone');

  // Sign out everywhere: the session ends and the old link is dead.
  await owner.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(owner).toHaveURL(/\/o\/bike-hire\/signed-out$/);
  expect((await owner.goto('/o/bike-hire'))!.status()).toBe(404);
  expect((await owner.goto(link!))!.status()).toBe(404);
  await ctx.close();
});

test('prospect sample dashboard shows the Sample data badge and is read-only', async ({ page, request }) => {
  const res = await request.post(`${HOOKS}/prospect?tenant=bike-hire`, { headers: H });
  expect(res.ok()).toBe(true);
  const { path } = (await res.json()) as { path: string };
  const r = await page.goto(path);
  expect(r!.status()).toBe(200);
  await expect(page.locator('.badge')).toHaveText('Sample data');
  await expect(page.getByRole('button', { name: 'Sign out everywhere' })).toBeDisabled();
  expect(await page.context().cookies()).toEqual([]); // the sample never creates a session
  await shot(page, 'dashboard-e2e-sample');
});
