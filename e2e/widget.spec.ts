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
  { id: 'tidewell', answerable: 'What ID do I need for the deposit?' },
  { id: 'quillmesh', answerable: 'What are the API rate limits?' },
];
const uncovered = 'Do you sell quantum toasters?';

for (const { id, answerable } of sites) {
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
