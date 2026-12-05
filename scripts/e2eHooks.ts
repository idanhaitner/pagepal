// Guard for the test-only e2e hook server (scripts/e2e-server.ts), kept apart so it can be unit tested (VS-15).
// The hook returns a private owner link, so only the Playwright test process may call it:
// - Host must be the loopback address itself, which defeats DNS rebinding (a rebound page sends its own hostname);
// - a custom header is required, which a browser page cannot add cross-site without a CORS preflight the hook never grants.
import type { IncomingHttpHeaders } from 'node:http';

export const HOOK_PORT = 8788;
export const HOOK_HEADER = 'x-e2e-hook';

/** The tenant id of an allowed hook request, or null. */
export function hookTenant(
  req: { method?: string; url?: string; headers: IncomingHttpHeaders },
  tenants: readonly string[],
  path = '/gaps',
): string | null {
  if (req.method !== 'POST' || req.headers.host !== `127.0.0.1:${HOOK_PORT}` || req.headers[HOOK_HEADER] !== '1') return null;
  const u = new URL(req.url ?? '/', 'http://127.0.0.1');
  const id = u.searchParams.get('tenant') ?? '';
  return u.pathname === path && tenants.includes(id) ? id : null;
}
