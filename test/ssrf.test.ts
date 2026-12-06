import { describe, expect, it } from 'vitest';
import { assertPublicUrl, isBlockedAddress, guardedFetch, type Resolver } from '../src/security/ssrf.js';

const res = (...addrs: string[]): Resolver => async () => addrs;

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1', '127.9.9.9', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
    '0.0.0.0', '100.64.0.1', '100.127.255.255', '224.0.0.1', '239.1.1.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1',
    '64:ff9b::a9fe:a9fe', '64:ff9b::7f00:1', '2002:0a00:0001::1', '2002:7f00:1::', '192.0.0.8', '198.18.0.1', '198.19.255.255',
  ])('blocks %s', (a) => expect(isBlockedAddress(a)).toBe(true));
  it.each(['93.184.216.34', '8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808', '2002:0808:0808::1', '198.20.0.1', '192.0.1.1'])(
    'allows %s',
    (a) => expect(isBlockedAddress(a)).toBe(false),
  );
});

describe('assertPublicUrl', () => {
  it('accepts a public host', async () => {
    await expect(assertPublicUrl('https://shop.test/x', res('93.184.216.34'))).resolves.toBeUndefined();
  });
  it('rejects non-http schemes', async () => {
    await expect(assertPublicUrl('file:///etc/passwd', res('93.184.216.34'))).rejects.toThrow();
    await expect(assertPublicUrl('ftp://shop.test/', res('93.184.216.34'))).rejects.toThrow();
  });
  it('rejects if any resolved address is private', async () => {
    await expect(assertPublicUrl('https://shop.test/', res('93.184.216.34', '10.0.0.5'))).rejects.toThrow();
  });
  it('rejects localhost and IP literals without resolving', async () => {
    const boom: Resolver = async () => {
      throw new Error('resolver must not be used');
    };
    for (const u of ['http://localhost/', 'http://sub.localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest', 'http://[::ffff:10.0.0.1]/'])
      await expect(assertPublicUrl(u, boom)).rejects.toThrow();
  });
  it('rejects when resolution fails or returns nothing', async () => {
    await expect(assertPublicUrl('https://shop.test/', res())).rejects.toThrow();
    await expect(assertPublicUrl('https://shop.test/', async () => { throw new Error('x'); })).rejects.toThrow();
  });
});

describe('guardedFetch', () => {
  it('blocks before calling the inner fetch', async () => {
    let calls = 0;
    const inner = (async () => { calls++; return new Response('ok'); }) as typeof fetch;
    const g = guardedFetch(inner, res('192.168.0.9'));
    await expect(g('https://shop.test/')).rejects.toThrow();
    expect(calls).toBe(0);
    const ok = guardedFetch(inner, res('93.184.216.34'));
    expect(await (await ok('https://shop.test/')).text()).toBe('ok');
    expect(calls).toBe(1);
  });
});

describe('guardedFetch pins the vetted address (VS-04)', () => {
  it('passes a dispatcher whose lookup returns only the vetted address, and refuses unvetted hosts', async () => {
    let dispatcher: { [k: string]: unknown } | undefined;
    const inner = (async (_u: unknown, init?: { dispatcher?: unknown }) => {
      dispatcher = init?.dispatcher as typeof dispatcher;
      return new Response('ok');
    }) as unknown as typeof fetch;
    let answers = ['93.184.216.34'];
    const g = guardedFetch(inner, async () => answers);
    await g('https://pin.test/');
    expect(dispatcher).toBeDefined();
    // A rebinding DNS server now answers with a private address; the connection must still use the vetted one.
    answers = ['192.168.0.9'];
    const agent = dispatcher as unknown as { [k: symbol]: unknown };
    const opts = Object.getOwnPropertySymbols(agent).map((s) => agent[s]).find((v) => v && typeof v === 'object' && 'connect' in (v as object)) as
      | { connect?: { lookup?: (h: string, o: object, cb: (e: Error | null, a?: unknown, f?: number) => void) => void } }
      | undefined;
    const lookup = opts?.connect?.lookup;
    expect(lookup).toBeTypeOf('function');
    const got = await new Promise((resolve) => lookup!('pin.test', {}, (e, a) => resolve(e ? 'error' : a)));
    expect(got).toBe('93.184.216.34');
    const all = await new Promise((resolve) => lookup!('pin.test', { all: true }, (e, a) => resolve(e ? 'error' : a)));
    expect(all).toEqual([{ address: '93.184.216.34', family: 4 }]);
    const unknown = await new Promise((resolve) => lookup!('never-vetted.test', {}, (e) => resolve(e ? 'error' : 'ok')));
    expect(unknown).toBe('error');
  });
});
