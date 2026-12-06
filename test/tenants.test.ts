import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { openDb } from '../src/db/client.js';
import { features } from '../src/tenants/types.js';
import { getTenant, parseTenant, seedTenants } from '../src/tenants/store.js';
import type { Tenant } from '../src/tenants/types.js';

const base = (over: Partial<Tenant> = {}): Tenant => ({
  id: 't1',
  name: 'Test Co',
  tier: 'local',
  allowedOrigins: ['http://localhost:8787'],
  allowedLinkDomains: ['localhost'],
  sources: { urls: ['http://localhost:8787/'] },
  rateLimit: { max: 20, windowSec: 600 },
  dailySpendCapUsd: 1,
  handoff: { email: 'a@example.com' },
  premium: false,
  gapFixer: false,
  language: 'en',
  languages: false,
  answerModel: 'haiku',
  imageIngest: false,
  ...over,
});

test('features by tier', () => {
  expect(features('local')).toEqual({ docsIngest: false, slackHandoff: false, digest: true, evalReport: false, attackReport: false });
  expect(features('saas').slackHandoff).toBe(true);
  expect(features('saas').digest).toBe(true);
  expect(Object.values(features('saas')).every(Boolean)).toBe(true);
});

test('getTenant returns null for unknown id', async () => {
  const db = await openDb();
  expect(await getTenant(db, 'nope')).toBeNull();
  await db.close();
});

test('seeded tenant round-trips equal, and upsert replaces', async () => {
  const db = await openDb();
  const t = base({ expiresAt: '2999-01-01T00:00:00.000Z' });
  await seedTenants(db, [t]);
  expect(await getTenant(db, 't1')).toEqual(t);
  await seedTenants(db, [{ ...t, name: 'Renamed' }]);
  expect((await getTenant(db, 't1'))?.name).toBe('Renamed');
  const { rows } = await db.query(`select 1 from tenants`);
  expect(rows).toHaveLength(1);
  await db.close();
});

test('getTenant returns null when expired, honouring now', async () => {
  const db = await openDb();
  await seedTenants(db, [base({ id: 'old', expiresAt: '2020-01-01T00:00:00.000Z' }), base({ id: 'fut', expiresAt: '2999-01-01T00:00:00.000Z' })]);
  expect(await getTenant(db, 'old')).toBeNull();
  expect(await getTenant(db, 'fut')).not.toBeNull();
  expect(await getTenant(db, 'fut', new Date('3000-01-01T00:00:00Z'))).toBeNull();
  await db.close();
});

test('parseTenant rejects missing and invalid fields', () => {
  expect(() => parseTenant({})).toThrow();
  expect(() => parseTenant(null)).toThrow();
  expect(() => parseTenant(base())).not.toThrow();
  const bad: Record<string, unknown>[] = [
    { id: '' },
    { tier: 'enterprise' },
    { allowedOrigins: 'http://x' },
    { allowedOrigins: [1] },
    { allowedLinkDomains: undefined },
    { rateLimit: { max: 0, windowSec: 600 } },
    { rateLimit: { max: 20, windowSec: -1 } },
    { rateLimit: { max: 20 } },
    { dailySpendCapUsd: 0 },
    { dailySpendCapUsd: '1' },
    { sources: undefined },
    { sources: { urls: [3] } },
    { handoff: undefined },
    { handoff: { email: 5 } },
    { expiresAt: 'not a date' },
    { expiresAt: 5 },
  ];
  for (const o of bad) expect(() => parseTenant({ ...base(), ...o }), JSON.stringify(o)).toThrow();
});

test('config/tenants.json parses and has bike-hire (local), pagestack (saas) and kirihama (local, Japanese site)', () => {
  const raw = JSON.parse(readFileSync(new URL('../config/tenants.json', import.meta.url), 'utf8'));
  const ts = (raw as unknown[]).map(parseTenant);
  expect(ts.map((t) => [t.id, t.tier])).toEqual([['bike-hire', 'local'], ['pagestack', 'saas'], ['kirihama', 'local']]);
  const k = ts.find((t) => t.id === 'kirihama')!;
  expect([k.language, k.languages, k.premium, k.imageIngest]).toEqual(['ja', true, true, true]);
});

test('local tier has digest', () => {
  expect(features('local').digest).toBe(true);
});

test('parseTenant gapFixer defaults false and must be boolean', () => {
  const { gapFixer: _g, ...rest } = base();
  expect(parseTenant(rest).gapFixer).toBe(false);
  expect(parseTenant({ ...rest, gapFixer: true }).gapFixer).toBe(true);
  for (const bad of ['yes', 1]) expect(() => parseTenant({ ...rest, gapFixer: bad })).toThrow(/gapFixer/);
});

test('parseTenant language defaults en and must be two lowercase letters', () => {
  const { language: _l, ...rest } = base();
  expect(parseTenant(rest).language).toBe('en');
  expect(parseTenant({ ...rest, language: 'he' }).language).toBe('he');
  for (const bad of ['english', 'EN', 'e', 1]) expect(() => parseTenant({ ...rest, language: bad })).toThrow(/language/);
});
