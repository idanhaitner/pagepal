import { extractBrand, brandAttributes } from '../src/ingest/brand.js';
import { safeGet } from '../src/ingest/crawl.js';
import { defaultResolver, guardedFetch } from '../src/security/ssrf.js';

const USAGE = `Usage: npm run brand -- <https://site> [--tenant <id>] [--api <https://bot-host>] [--local]
Reads the site's colour, fonts, button corners and square logo (static HTML and CSS only: no JavaScript is run,
no AI is called) and prints a suggested widget script tag to review. Nothing is stored.
--local allows http://localhost:8787 (the dev server's demo sites); every other address must be public.`;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const target = process.argv[2];
  if (!target || target.startsWith('-')) {
    console.log(USAGE);
    process.exit(target === '--help' || target === '-h' ? 0 : 1);
  }
  const local = process.argv.includes('--local') && new URL(target).origin === 'http://localhost:8787';
  // Every fetch is SSRF-guarded (private, loopback and link-local addresses refused), except the local demo server.
  const fetchFn = local ? fetch : guardedFetch(fetch, defaultResolver);
  const { body, finalUrl } = await safeGet(target, fetchFn);
  const { brand } = await extractBrand(Buffer.from(body).toString('utf8'), finalUrl, fetchFn);

  const pageOrigin = new URL(finalUrl).origin;
  const logoOk = brand.logoUrl && new URL(brand.logoUrl).origin === pageOrigin;
  const attrs: Record<string, string> = {
    'data-tenant': arg('--tenant') ?? '<tenant-id>',
    'data-api': arg('--api') ?? '<https://bot-host>',
    ...brandAttributes(brand, logoOk ? brand.logoUrl : undefined),
  };
  // A family the site loads itself: on the client's own pages "page" picks it up with their fallbacks.
  if (brand.font) attrs['data-font'] = 'page';
  const tag = `<script src="${attrs['data-api']}/widget.js" ${Object.entries(attrs)
    .map(([k, v]) => `${k}="${v.replace(/"/g, '&quot;')}"`)
    .join(' ')} defer></script>`;

  const row = (k: string, v: string | undefined, from?: string) => console.log(`  ${k.padEnd(13)} ${v ?? '(not found, default used)'}${v && from ? `  <- ${from}` : ''}`);
  console.log('\nWhat was found:');
  row('colour', brand.accent, brand.from.accent);
  row('font', brand.font, brand.from.font);
  row('heading font', brand.headingFont, brand.from.headingFont);
  row('corners', brand.corners, brand.from.corners);
  row('logo', brand.logoUrl, brand.from.logo);
  if (brand.logoUrl && !logoOk) console.log('  note: the logo is on another host. The widget only loads a logo from the page\'s own site, so host it there and add data-logo.');
  console.log('\nSuggested script tag (review it, then add data-title, data-suggest and data-position if you like):\n');
  console.log(tag);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : 'error');
  process.exit(1);
});
