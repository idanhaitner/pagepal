import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GetParametersByPathCommand } from '@aws-sdk/client-ssm';
import { loadSecrets, resetSecretsCache, SecretsError } from '../src/config/secrets.js';
import { loadTenantsFile, parseTenant } from '../src/tenants/store.js';

const PREFIX = '/ssb/';
const REQUIRED = ['CHATBOT_ANTHROPIC_API_KEY', 'VOYAGE_API_KEY', 'DATABASE_URL', 'VISITOR_HASH_SECRET', 'DEMO_OWNER_EMAIL'];

type Page = { Parameters: { Name: string; Value: string }[]; NextToken?: string };

function fakeSsm(pages: Page[] | (() => never)) {
  const calls: GetParametersByPathCommand[] = [];
  const send = async (cmd: GetParametersByPathCommand) => {
    calls.push(cmd);
    if (typeof pages === 'function') pages();
    const token = cmd.input.NextToken;
    const i = token === undefined ? 0 : Number(token.slice(1));
    return (pages as Page[])[i];
  };
  return { ssm: { send } as never, calls };
}

const p = (name: string, value: string) => ({ Name: `${PREFIX}${name}`, Value: value });

beforeEach(() => resetSecretsCache());

describe('loadSecrets', () => {
  it('maps params under the prefix to env names and follows NextToken', async () => {
    const { ssm, calls } = fakeSsm([
      { Parameters: [p('CHATBOT_ANTHROPIC_API_KEY', 'sk-a'), p('VOYAGE_API_KEY', 'pa-v')], NextToken: 't1' },
      { Parameters: [p('DATABASE_URL', 'postgres://u:pw@h/db'), p('VISITOR_HASH_SECRET', 'vh')], NextToken: 't2' },
      { Parameters: [p('DEMO_OWNER_EMAIL', 'o@x.test'), p('SLACK_WEBHOOK_PAGESTACK', 'https://hooks.slack.test/x')] },
    ]);
    const s = await loadSecrets({ ssm, prefix: '/ssb', required: REQUIRED });
    expect(s).toEqual({
      CHATBOT_ANTHROPIC_API_KEY: 'sk-a',
      VOYAGE_API_KEY: 'pa-v',
      DATABASE_URL: 'postgres://u:pw@h/db',
      VISITOR_HASH_SECRET: 'vh',
      DEMO_OWNER_EMAIL: 'o@x.test',
      SLACK_WEBHOOK_PAGESTACK: 'https://hooks.slack.test/x',
    });
    expect(calls).toHaveLength(3);
    expect(calls[0]).toBeInstanceOf(GetParametersByPathCommand);
    expect(calls[0]!.input).toMatchObject({ Path: '/ssb', WithDecryption: true, Recursive: false });
    expect(calls[0]!.input.NextToken).toBeUndefined();
    expect(calls[1]!.input.NextToken).toBe('t1');
    expect(calls[2]!.input.NextToken).toBe('t2');
  });

  it('throws SecretsError naming only the missing names, never a value', async () => {
    const { ssm } = fakeSsm([{ Parameters: [p('CHATBOT_ANTHROPIC_API_KEY', 'sk-secret-value'), p('DATABASE_URL', 'postgres://u:pw@h/db'), p('VISITOR_HASH_SECRET', 'vh-secret')] }]);
    const err = await loadSecrets({ ssm, prefix: PREFIX, required: REQUIRED }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SecretsError);
    const msg = (err as Error).message;
    expect(msg).toContain('VOYAGE_API_KEY');
    expect(msg).toContain('DEMO_OWNER_EMAIL');
    expect(msg).not.toContain('CHATBOT_ANTHROPIC_API_KEY');
    for (const v of ['sk-secret-value', 'postgres://', 'pw@h', 'vh-secret']) expect(msg).not.toContain(v);
  });

  it('treats an empty value as missing', async () => {
    const { ssm } = fakeSsm([{ Parameters: [p('VOYAGE_API_KEY', '')] }]);
    await expect(loadSecrets({ ssm, prefix: PREFIX, required: ['VOYAGE_API_KEY'] })).rejects.toThrow(/VOYAGE_API_KEY/);
  });

  it('wraps an SSM failure in a SecretsError without the cause text', async () => {
    const { ssm } = fakeSsm(() => {
      throw new Error('AccessDenied arn:aws:ssm:eu-west-1:123456789012:parameter/ssb/DATABASE_URL');
    });
    const err = await loadSecrets({ ssm, prefix: PREFIX, required: ['VOYAGE_API_KEY', 'DATABASE_URL'] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SecretsError);
    expect((err as Error).message).not.toMatch(/arn:|123456789012|AccessDenied/);
    expect((err as Error).message).toContain('VOYAGE_API_KEY');
  });

  it('returns the cache on a second call without calling ssm.send', async () => {
    const first = fakeSsm([{ Parameters: [p('VOYAGE_API_KEY', 'v1')] }]);
    expect(await loadSecrets({ ssm: first.ssm, prefix: PREFIX, required: ['VOYAGE_API_KEY'] })).toEqual({ VOYAGE_API_KEY: 'v1' });
    const second = fakeSsm([{ Parameters: [p('VOYAGE_API_KEY', 'v2')] }]);
    expect(await loadSecrets({ ssm: second.ssm, prefix: PREFIX, required: ['VOYAGE_API_KEY'] })).toEqual({ VOYAGE_API_KEY: 'v1' });
    expect(second.calls).toHaveLength(0);
  });

  it('retries the load on the next call after a failure', async () => {
    const bad = fakeSsm([{ Parameters: [] }]);
    await expect(loadSecrets({ ssm: bad.ssm, prefix: PREFIX, required: ['VOYAGE_API_KEY'] })).rejects.toBeInstanceOf(SecretsError);
    const good = fakeSsm([{ Parameters: [p('VOYAGE_API_KEY', 'v')] }]);
    expect(await loadSecrets({ ssm: good.ssm, prefix: PREFIX, required: ['VOYAGE_API_KEY'] })).toEqual({ VOYAGE_API_KEY: 'v' });
    expect(good.calls).toHaveLength(1);
  });
});

describe('config/tenants.prod.json', () => {
  const raw = JSON.parse(readFileSync('config/tenants.prod.json', 'utf8')) as unknown[];
  const tenants = raw.map(parseTenant);

  it('parses and holds bike-hire, pagestack and kirihama', () => {
    expect(tenants.map((t) => t.id)).toEqual(['bike-hire', 'pagestack', 'kirihama']);
    expect(loadTenantsFile('config/tenants.prod.json')).toEqual(tenants);
  });

  it('points every tenant at the prod demo host', () => {
    for (const t of tenants) {
      expect(t.allowedOrigins).toEqual(['https://chatbot-demo.idanhaitner.dev']);
      expect(t.allowedLinkDomains).toContain('chatbot-demo.idanhaitner.dev');
      expect(t.allowedLinkDomains).not.toContain('localhost');
      expect(t.sources.sitemapUrl).toBe(`https://chatbot-demo.idanhaitner.dev/sites/${t.id}/sitemap.xml`);
      expect(t.handoff.emailEnv).toBe('DEMO_OWNER_EMAIL');
      expect(t.handoff.email).toBeUndefined();
    }
    expect(JSON.stringify(raw)).not.toMatch(/@[a-z0-9.-]*\.example/i);
    expect(tenants.find((t) => t.id === 'pagestack')!.handoff.slackWebhookEnv).toBe('SLACK_WEBHOOK_PAGESTACK');
    expect(tenants.find((t) => t.id === 'pagestack')!.allowedLinkDomains).toContain('pagestack.example');
  });

  it('differs from config/tenants.json only in origins, link domains, sitemap and handoff', () => {
    const dev = (JSON.parse(readFileSync('config/tenants.json', 'utf8')) as Record<string, unknown>[]).map((t) => {
      const { allowedOrigins: _o, allowedLinkDomains: _l, sources: _s, handoff: _h, ...rest } = t;
      return rest;
    });
    const prod = (raw as Record<string, unknown>[]).map((t) => {
      const { allowedOrigins: _o, allowedLinkDomains: _l, sources: _s, handoff: _h, ...rest } = t;
      return rest;
    });
    expect(prod).toEqual(dev);
  });
});

describe('loadTenantsFile', () => {
  it('reads TENANTS_FILE, defaulting to config/tenants.json', () => {
    const prev = process.env.TENANTS_FILE;
    try {
      delete process.env.TENANTS_FILE;
      expect(loadTenantsFile().map((t) => t.allowedOrigins[0])).toEqual(['http://localhost:8787', 'http://localhost:8787', 'http://localhost:8787']);
      process.env.TENANTS_FILE = 'config/tenants.prod.json';
      expect(loadTenantsFile().map((t) => t.allowedOrigins[0])).toEqual(['https://chatbot-demo.idanhaitner.dev', 'https://chatbot-demo.idanhaitner.dev', 'https://chatbot-demo.idanhaitner.dev']);
    } finally {
      if (prev === undefined) delete process.env.TENANTS_FILE;
      else process.env.TENANTS_FILE = prev;
    }
  });
});
