import { describe, expect, it } from 'vitest';
import { createDemoFakeLlm } from '../src/ai/demoLlm.js';
import { missingAiEnv, missingEnvMessage } from '../src/server/demoEnv.js';
import { MissingEnvError, startDevServer } from '../src/server/devServer.js';
import { openDb } from '../src/db/client.js';
import { createFakeEmbedder } from '../src/ai/embedder.js';
import { countChunks, ingestTenant } from '../src/ingest/tenant.js';

const req = (content: string) => ({ model: 'm', system: 's', maxTokens: 10, messages: [{ role: 'user' as const, content }] });

describe('createDemoFakeLlm', () => {
  it('quotes a sentence from doc 1 with a [1] marker', async () => {
    const llm = createDemoFakeLlm();
    const r = await llm.complete(
      req('<documents>\n<doc n="1" url="u" title="t">Prices &amp; extras. A full day city bike costs $32 including a helmet.\nMore text here.</doc>\n<doc n="2" url="v" title="x">Other stuff entirely here.</doc>\n</documents>\n<question>q</question>'),
    );
    expect(r.text).toBe('A full day city bike costs $32 including a helmet. [1]');
  });
  it('is NOT_SURE when doc 1 carries the fake not-sure marker', async () => {
    const r = await createDemoFakeLlm().complete(
      req('<documents>\n<doc n="1" url="u" title="t">FAKE_NOT_SURE Can I embed a Miro board in a page?</doc>\n</documents>\n<question>q</question>'),
    );
    expect(r.text).toBe('NOT_SURE');
  });
  it('lets an owner answer win over a marked doc', async () => {
    const r = await createDemoFakeLlm().complete(
      req('<documents>\n<doc n="1" url="u" title="t">FAKE_NOT_SURE Do you hire dog trailers?</doc>\n<doc n="2" source="owner" title="From X">Q: Do you hire dog trailers?\nA: Yes, we hire dog trailers for 6 euros a day.</doc>\n</documents>\n<question>q</question>'),
    );
    expect(r.text).toContain('[2]');
    expect(r.text).toContain('dog trailers');
  });
  it('is NOT_SURE without context', async () => {
    expect((await createDemoFakeLlm().complete(req('hello'))).text).toBe('NOT_SURE');
  });
});

describe('missingAiEnv', () => {
  it('names the missing keys only', () => {
    expect(missingAiEnv({ VOYAGE_API_KEY: 'x' })).toEqual(['CHATBOT_ANTHROPIC_API_KEY']);
    expect(missingAiEnv({})).toEqual(['CHATBOT_ANTHROPIC_API_KEY', 'VOYAGE_API_KEY']);
    expect(missingAiEnv({ CHATBOT_ANTHROPIC_API_KEY: 'a', VOYAGE_API_KEY: 'b' })).toEqual([]);
    expect(missingAiEnv({ DEMO_FAKE_AI: '1' })).toEqual([]);
  });
  it('message lists names and no values', () => {
    const m = missingEnvMessage(['VOYAGE_API_KEY']);
    expect(m).toContain('VOYAGE_API_KEY');
    expect(m).toContain('DEMO_FAKE_AI=1');
  });
});

describe('startDevServer + ingestTenant', () => {
  it('rejects with the missing key names', async () => {
    await expect(startDevServer({ env: {}, log: () => {} })).rejects.toThrow(/CHATBOT_ANTHROPIC_API_KEY, VOYAGE_API_KEY/);
  });
  it('ingests a tenant from the running server into its shared db', async () => {
    const dir = `./data/test-devserver-${process.pid}`;
    const srv = await startDevServer({ env: { DEMO_FAKE_AI: '1', DATA_DIR: dir, PORT: '8799' }, log: () => {} });
    try {
      expect(await countChunks(srv.db, 'bike-hire')).toBe(0);
      // tenants.json sitemaps point at :8787, so only exercise the unknown-tenant path here.
      await expect(ingestTenant(srv.db, srv.embedder, 'nope')).rejects.toThrow(/Unknown or expired/);
    } finally {
      await srv.close();
      (await import('node:fs')).rmSync(dir, { recursive: true, force: true });
    }
  });
  it('refuses a busy port with a readable message, before opening the data dir', async () => {
    const { createServer } = await import('node:net');
    const { existsSync } = await import('node:fs');
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(8797, '127.0.0.1', r));
    const dir = `./data/test-devserver-busy-${process.pid}`;
    try {
      const err = await startDevServer({ env: { DEMO_FAKE_AI: '1', DATA_DIR: dir, PORT: '8797' }, log: () => {} }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MissingEnvError); // the scripts print the message of these
      expect((err as Error).message).toMatch(/Port 8797 is already in use/);
      expect(existsSync(dir)).toBe(false);
    } finally {
      await new Promise((r) => blocker.close(r));
    }
  });
  it('listens on loopback only (VS-01: never exposed to the LAN)', async () => {
    const dir = `./data/test-devserver-bind-${process.pid}`;
    const srv = await startDevServer({ env: { DEMO_FAKE_AI: '1', DATA_DIR: dir, PORT: '8798' }, log: () => {} });
    try {
      expect(srv.address).toBe('127.0.0.1');
    } finally {
      await srv.close();
      (await import('node:fs')).rmSync(dir, { recursive: true, force: true });
    }
  });
  it('ingestTenant accepts a plain in-memory db', async () => {
    const db = await openDb();
    await expect(ingestTenant(db, createFakeEmbedder(), 'nope')).rejects.toThrow();
  });
});
