// Render docs/guide/technical-guide.html to docs/technical-guide.pdf with headless Chromium.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
// CommonJS resolution also finds a globally installed Playwright (not a project dependency).
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(path.join(here, 'technical-guide.html')).href, { waitUntil: 'load' });
await page.pdf({
  path: path.join(here, '..', 'technical-guide.pdf'),
  format: 'A4',
  printBackground: true,
  displayHeaderFooter: true,
  headerTemplate: '<div></div>',
  footerTemplate:
    '<div style="font-size:8px;width:100%;padding:0 16mm;color:#5b6676;display:flex;justify-content:space-between;font-family:Arial"><span>Secure Support Bot · Technical guide</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
  margin: { top: '16mm', bottom: '18mm', left: '16mm', right: '16mm' },
});
await browser.close();
console.log('wrote docs/technical-guide.pdf');
