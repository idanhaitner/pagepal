import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildLambda } from '../scripts/build-lambda.js';

const root = resolve(import.meta.dirname, '..');
const zip = resolve(root, 'dist-lambda/lambda.zip');
let extracted = '';

describe('Lambda bundle', () => {
  beforeAll(async () => {
    await buildLambda();
    extracted = mkdtempSync(join(tmpdir(), 'lambda-zip-'));
    execFileSync('unzip', ['-q', zip, '-d', extracted]);
  }, 60_000);
  afterAll(() => {
    if (extracted) rmSync(extracted, { recursive: true, force: true });
  });

  it('writes a zip under 10 MB', () => {
    expect(existsSync(zip)).toBe(true);
    expect(statSync(zip).size).toBeLessThan(10 * 1024 * 1024);
  });

  it('contains the runtime files and excludes notes and evals', () => {
    for (const f of ['index.mjs', 'schema.sql', 'config/tenants.prod.json', 'dist/widget.js']) {
      expect(existsSync(join(extracted, f)), f).toBe(true);
    }
    expect(existsSync(join(extracted, 'demo-sites'))).toBe(true);
    expect(existsSync(join(extracted, 'demo-sites/NOTES.md'))).toBe(false);
    expect(existsSync(join(extracted, 'evals'))).toBe(false);
  });

  it('keeps PGlite and secrets out of the bundle', () => {
    const js = readFileSync(join(extracted, 'index.mjs'), 'utf8');
    expect(js).not.toContain('@electric-sql/pglite');
    expect(js).not.toMatch(/sk-ant-|pa-[A-Za-z0-9]{20,}|postgres(ql)?:\/\/[^ ]*@/);
  });

  it('can be imported in Node and exports a handler function (not invoked)', async () => {
    const mod = await import(pathToFileURL(join(extracted, 'index.mjs')).href);
    expect(typeof mod.handler).toBe('function');
  });
});
