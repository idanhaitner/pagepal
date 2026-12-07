import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** A fetch that serves demo-sites/ at http://localhost:8787/sites/, like the dev server. 404 for anything else. */
export const demoFetch: typeof fetch = async (input) => {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (u.origin !== 'http://localhost:8787' || !u.pathname.startsWith('/sites/')) return new Response('nope', { status: 404 });
  let p = join('demo-sites', decodeURIComponent(u.pathname.slice('/sites/'.length)));
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!existsSync(p)) return new Response('nope', { status: 404 });
  return new Response(readFileSync(p), { status: 200 });
};
