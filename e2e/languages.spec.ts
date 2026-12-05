import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { STRINGS, type Lang } from '../widget/src/i18n.js';

// Fake AI (no real calls): the browser locale picks the widget language; no data-lang on the demo pages.
const REAL_AI = process.env.DEMO_FAKE_AI !== '1';
const SHOTS = 'report/screenshots';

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

const LOCALES: { locale: string; lang: Lang }[] = [
  { locale: 'es-ES', lang: 'es' },
  { locale: 'fr-FR', lang: 'fr' },
  { locale: 'de-DE', lang: 'de' },
  { locale: 'ar-SA', lang: 'ar' },
];
const ANSWERABLE = 'What are the API rate limits?';
const UNCOVERED = 'Can I embed a Miro board in a page?';

// On-topic-looking but not in the site's pages. Real AI: the model says not-sure. Fake AI: scripts/e2e-server.ts seeds a
// decoy chunk for each of these exact questions (a lexical fake embedder scores off-site questions below the gate, which
// is correctly off-topic with no email form), so the not-sure + email flow still runs.
const NATIVE_UNCOVERED: Record<string, string> = {
  es: '¿Puedo insertar un tablero de Miro en una página?',
  fr: 'Puis-je intégrer un tableau Miro dans une page ?',
  de: 'Kann ich ein Miro-Board in eine Seite einbetten?',
  ar: 'هل يمكنني تضمين لوحة Miro في صفحة؟',
};

for (const { locale, lang } of LOCALES) {
  test.describe(`browser locale ${locale}`, () => {
    test.use({ locale });
    const t = STRINGS[lang];

    test(`${locale}: widget speaks ${lang}, dir is right, answers and not-sure are localized`, async ({ page }) => {
      await page.goto('/sites/pagestack/');
      const launcher = page.locator('button.launcher');
      await expect(launcher).toHaveAttribute('aria-label', t.open);
      await expect(launcher).toHaveText(t.launcher);
      await launcher.click();

      await expect(page.locator('.panel')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      const input = page.locator('#ssb-q');
      await expect(input).toBeVisible();
      await expect(input).toHaveAttribute('placeholder', t.placeholder);
      await expect(page.locator('.hdr .st')).toHaveText(t.status);
      await expect(page.locator('.m.hi p').first()).toHaveText(t.hello);
      await expect(page.locator('button.x')).toHaveAttribute('aria-label', t.close);
      await expect(page.locator('button.send')).toHaveAttribute('aria-label', t.send);
      await expect(page.locator('.chips')).toHaveAttribute('aria-label', t.suggested);

      // The rendered direction, not just the attribute.
      const direction = await page.locator('.panel').evaluate((e) => getComputedStyle(e).direction);
      expect(direction).toBe(lang === 'ar' ? 'rtl' : 'ltr');

      await input.fill(ANSWERABLE);
      await input.press('Enter');
      const bot = page.locator('.m.bot').first();
      await expect(bot).toBeVisible({ timeout: 30_000 });
      await expect(bot).toHaveAttribute('dir', /^(ltr|rtl)$/);
      await expect(bot.locator('a[href*="/sites/pagestack/"]').first()).toBeVisible();
      await expect(bot.locator('form.ho')).toHaveCount(0);
      await expect(page.locator('.m.user').first()).toHaveText(ANSWERABLE);

      await input.fill(UNCOVERED);
      await input.press('Enter');
      const second = page.locator('.m.bot').nth(1);
      await expect(second.locator('form.ho input[type="email"]')).toBeVisible({ timeout: 30_000 });
      await expect(second).toContainText(t.notSure);
      await expect(second.locator('form.ho label')).toHaveText(t.email);
      await expect(second.locator('form.ho button')).toHaveText(t.emailBtn);
      await expect(second).toHaveAttribute('dir', /^(ltr|rtl)$/);
      await shot(page, `lang-${lang}`);
    });

    test(`${locale}: an off-site question in ${lang} gets the localized not-sure reply and email form`, async ({ page }) => {
      await page.goto('/sites/pagestack/');
      await page.locator('button.launcher').click();
      const input = page.locator('#ssb-q');
      const q = NATIVE_UNCOVERED[lang];
      await input.fill(q);
      await input.press('Enter');
      const bot = page.locator('.m.bot').first();
      await expect(bot.locator('form.ho input[type="email"]')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('.m.user').first()).toHaveText(q);
      await expect(bot).toContainText(t.notSure);
      await expect(bot.locator('form.ho button')).toHaveText(t.emailBtn);
      await expect(bot).toHaveAttribute('dir', /^(ltr|rtl)$/);
      if (lang === 'ar') {
        // An Arabic bubble lays out right-to-left by its own text (dir=auto), not just by attribute.
        expect(await bot.locator('p').first().evaluate((e) => getComputedStyle(e).direction)).toBe('rtl');
        expect(await page.locator('.m.user p').first().evaluate((e) => getComputedStyle(e).direction)).toBe('rtl');
      }
    });

    test(`${locale}: the conversation survives a reload in the same language`, async ({ page }) => {
      await page.goto('/sites/pagestack/');
      await page.locator('button.launcher').click();
      const input = page.locator('#ssb-q');
      await input.fill(UNCOVERED);
      await input.press('Enter');
      await expect(page.locator('.m.bot').first().locator('form.ho')).toBeVisible({ timeout: 30_000 });

      await page.reload();
      await expect(page.locator('.panel')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      const restored = page.locator('.m.bot').first();
      await expect(restored).toContainText(t.notSure);
      await expect(page.locator('.m.user').first()).toHaveText(UNCOVERED);
      await expect(page.locator('#ssb-q')).toHaveAttribute('placeholder', t.placeholder);
    });
  });
}

test.describe('Hebrew browser locale (no longer supported)', () => {
  test.use({ locale: 'he-IL' });
  test('gets the English interface, left to right', async ({ page }) => {
    await page.goto('/sites/pagestack/');
    await expect(page.locator('button.launcher')).toHaveAttribute('aria-label', STRINGS.en.open);
    await page.locator('button.launcher').click();
    await expect(page.locator('.panel')).toHaveAttribute('dir', 'ltr');
  });
});

test.describe('unsupported browser locale', () => {
  test.use({ locale: 'ja-JP' });
  test('falls back to English, left to right', async ({ page }) => {
    await page.goto('/sites/pagestack/');
    await expect(page.locator('button.launcher')).toHaveAttribute('aria-label', STRINGS.en.open);
    await page.locator('button.launcher').click();
    await expect(page.locator('.panel')).toHaveAttribute('dir', 'ltr');
  });
});
