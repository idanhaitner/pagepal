/** Dump the text the crawler extracts from every demo-site HTML page, so design-only changes can be proven text-neutral. */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fetchDoc } from '../src/ingest/crawl.js';

const out: string[] = [];
for (const site of ['bike-hire', 'pagestack']) {
  for (const f of readdirSync(`demo-sites/${site}`).filter((x) => x.endsWith('.html')).sort()) {
    const html = readFileSync(`demo-sites/${site}/${f}`);
    const fakeFetch = (async () => new Response(html, { headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
    const d = await fetchDoc(`http://localhost:8787/sites/${site}/${f}`, fakeFetch);
    out.push(`### ${site}/${f}\nTITLE: ${d.title}\n${d.text}\n`);
  }
}
writeFileSync(process.argv[2] ?? 'site-text.txt', out.join('\n'));
console.log(`wrote ${out.length} pages`);
