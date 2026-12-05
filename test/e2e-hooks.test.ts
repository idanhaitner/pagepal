import { describe, expect, it } from 'vitest';
import { HOOK_HEADER, HOOK_PORT, hookTenant } from '../scripts/e2eHooks.js';

// VS-15: the test-only hook server (scripts/e2e-server.ts) returns a private owner link. It must answer only the
// Playwright test process: not a page in a browser on the same machine (cross-site simple POST, DNS rebinding).
const TENANTS = ['bike-hire', 'pagestack'];
const ok = { method: 'POST', url: '/gaps?tenant=bike-hire', headers: { host: `127.0.0.1:${HOOK_PORT}`, [HOOK_HEADER]: '1' } };

describe('e2e hook guard (VS-15)', () => {
  it('accepts the test runner request', () => {
    expect(hookTenant(ok, TENANTS)).toBe('bike-hire');
  });
  it('rejects a cross-site simple POST (no custom header, so a browser cannot send it without a preflight)', () => {
    expect(hookTenant({ ...ok, headers: { host: `127.0.0.1:${HOOK_PORT}` } }, TENANTS)).toBeNull();
  });
  it('rejects a DNS-rebinding request (foreign Host header)', () => {
    expect(hookTenant({ ...ok, headers: { ...ok.headers, host: `evil.example:${HOOK_PORT}` } }, TENANTS)).toBeNull();
    expect(hookTenant({ ...ok, headers: { [HOOK_HEADER]: '1' } }, TENANTS)).toBeNull();
  });
  it('rejects other methods, paths and tenants', () => {
    expect(hookTenant({ ...ok, method: 'GET' }, TENANTS)).toBeNull();
    expect(hookTenant({ ...ok, url: '/other?tenant=bike-hire' }, TENANTS)).toBeNull();
    expect(hookTenant({ ...ok, url: '/gaps?tenant=acme' }, TENANTS)).toBeNull();
  });
});

describe('e2e hook guard: prospect path', () => {
  it('is a separate path with the same guard', () => {
    const req = { ...ok, url: '/prospect?tenant=bike-hire' };
    expect(hookTenant(req, TENANTS, '/prospect')).toBe('bike-hire');
    expect(hookTenant(req, TENANTS)).toBeNull();
    expect(hookTenant({ ...req, headers: { host: `127.0.0.1:${HOOK_PORT}` } }, TENANTS, '/prospect')).toBeNull();
  });
});
