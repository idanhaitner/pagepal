// Render docs/guide/<name>.html to docs/<name>.pdf with headless Chromium.
// Usage: node docs/guide/render.mjs [name]   (default: technical-guide; e.g. product-handbook)
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const name = process.argv[2] ?? 'technical-guide';
// CommonJS resolution also finds a globally installed Playwright (not a project dependency).
const { chromium } = createRequire(import.meta.url)('playwright');
// CHROME_PATH: the cloud sandbox's preinstalled Chrome (same as playwright.config.ts).
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage();
await page.goto(pathToFileURL(path.join(here, `${name}.html`)).href, { waitUntil: 'load' });
const title = (await page.title()).replace(/^Secure Support Bot:\s*/, '');
const footer = `Secure Support Bot · ${title}`.replace(/[<>&]/g, '');
await page.pdf({
  path: path.join(here, '..', `${name}.pdf`),
  format: 'A4',
  printBackground: true,
  displayHeaderFooter: true,
  headerTemplate: '<div></div>',
  footerTemplate:
    `<div style="font-size:8px;width:100%;padding:0 16mm;color:#5b6676;display:flex;justify-content:space-between;font-family:Arial"><span>${footer}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
  margin: { top: '16mm', bottom: '18mm', left: '16mm', right: '16mm' },
});
await browser.close();
console.log(`wrote docs/${name}.pdf`);
