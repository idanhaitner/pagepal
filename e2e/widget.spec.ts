import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const REAL_AI = process.env.DEMO_FAKE_AI !== '1';
const SHOTS = 'report/screenshots';

// The widget uses a closed shadow root. Tests force it open (test-only; production code is unchanged).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const orig = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      return orig.call(this, { ...init, mode: 'open' });
    };
  });
});

async function shot(page: Page, name: string) {
  if (!REAL_AI) return; // fake-mode screenshots are never kept
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const sites = [
  // Uncovered questions are on-topic but not answered by the site: the real bot declines off-topic ones with
  // plain text (no email form), so an off-topic question would not exercise the not_sure path. In fake mode
  // scripts/e2e-server.ts seeds a not-sure decoy chunk for each `uncovered` question (keep them in sync).
  { id: 'bike-hire', answerable: 'What ID do I need for the deposit?', uncovered: 'Is there a locker for my backpack?' },
  { id: 'pagestack', answerable: 'What are the API rate limits?', uncovered: 'Can I embed a Miro board in a page?' },
];

for (const { id, answerable, uncovered } of sites) {
  test(`${id}: answers with a source link, then offers the email form`, async ({ page }) => {
    await page.goto(`/sites/${id}/`);
    await page.locator('button.launcher').click();
    const input = page.locator('#ssb-q');
    await expect(input).toBeVisible();

    await input.fill(answerable);
    await input.press('Enter');
    const bot = page.locator('.m.bot').first();
    await expect(bot).toBeVisible({ timeout: 30_000 });
    const link = bot.locator(`a[href*="/sites/${id}/"]`).first();
    await expect(link).toBeVisible();
    await expect(bot.locator('form.ho')).toHaveCount(0);
    await shot(page, `${id}-answer`);

    await input.fill(uncovered);
    await input.press('Enter');
    const second = page.locator('.m.bot').nth(1);
    await expect(second.locator('form.ho input[type="email"]')).toBeVisible({ timeout: 30_000 });
    await shot(page, `${id}-not-sure`);
  });
}
