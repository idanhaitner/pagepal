import Anthropic from '@anthropic-ai/sdk';
import { expect, test } from 'vitest';
import { createAnthropicLlm, createFakeLlm } from '../src/ai/llm.js';
import { UpstreamError } from '../src/ai/errors.js';

const req = { model: 'claude-haiku-5-5', system: 'sys', messages: [{ role: 'user' as const, content: 'hi' }], maxTokens: 100 };
const failing = (e: unknown) => ({ messages: { create: async () => { throw e; } } });
const apiErr = (status: number, msg: string) => Anthropic.APIError.generate(status, { type: 'error', error: { type: 'api_error', message: msg } }, msg, new Headers());

test('fake llm returns script text, counts tokens, records calls', async () => {
  const llm = createFakeLlm(() => 'abcde');
  const r = await llm.complete(req);
  expect(r).toEqual({ text: 'abcde', inputTokens: 2, outputTokens: 2 });
  expect(llm.calls).toHaveLength(1);
});

test('anthropic llm: request shape and text-only extraction', async () => {
  let sent: any;
  const llm = createAnthropicLlm('k', { messages: { create: async (p: any) => { sent = p; return { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'a' }, { type: 'text', text: 'b' }], usage: { input_tokens: 3, output_tokens: 4 } }; } } });
  expect(await llm.complete(req)).toEqual({ text: 'ab', inputTokens: 3, outputTokens: 4 });
  expect(sent).toEqual({ model: 'claude-haiku-5-5', max_tokens: 100, system: 'sys', messages: req.messages, output_config: { effort: 'low' } });
});

test('anthropic llm: forwards image content blocks unchanged', async () => {
  let sent: any;
  const llm = createAnthropicLlm('k', { messages: { create: async (p: any) => { sent = p; return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'a' }], usage: { input_tokens: 1, output_tokens: 1 } }; } } });
  const content = [
    { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg', data: 'AAAA' } },
    { type: 'text' as const, text: 'transcribe' },
  ];
  await llm.complete({ ...req, messages: [{ role: 'user', content }] });
  expect(sent.messages).toEqual([{ role: 'user', content }]);
});

test('fake llm counts block content by its JSON length', async () => {
  const llm = createFakeLlm(() => '');
  const content = [{ type: 'text' as const, text: 'x' }];
  const r = await llm.complete({ ...req, system: '', messages: [{ role: 'user', content }] });
  expect(r.inputTokens).toBe(Math.ceil(JSON.stringify(content).length / 4));
});

test('anthropic llm: passes a requested effort', async () => {
  let sent: any;
  const llm = createAnthropicLlm('k', { messages: { create: async (p: any) => { sent = p; return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'a' }], usage: { input_tokens: 1, output_tokens: 1 } }; } } });
  await llm.complete({ ...req, effort: 'medium' });
  expect(sent.output_config).toEqual({ effort: 'medium' });
});

test('anthropic llm: refusal gives empty text', async () => {
  const llm = createAnthropicLlm('k', { messages: { create: async () => ({ stop_reason: 'refusal', content: [{ type: 'text', text: 'no' }], usage: { input_tokens: 1, output_tokens: 1 } }) } });
  expect((await llm.complete(req)).text).toBe('');
});

test('anthropic llm: empty key throws', () => {
  expect(() => createAnthropicLlm('')).toThrow();
});

test('529 maps to retryable UpstreamError', async () => {
  const e = await createAnthropicLlm('k', failing(apiErr(529, 'overloaded'))).complete(req).catch((x) => x);
  expect(e).toBeInstanceOf(UpstreamError);
  expect(e).toMatchObject({ status: 529, retryable: true });
});

test('401 maps to non-retryable; billing maps to 402; timeout retryable 503', async () => {
  const a = await createAnthropicLlm('k', failing(apiErr(401, 'bad key'))).complete(req).catch((x) => x);
  expect(a).toMatchObject({ status: 401, retryable: false });
  const b = await createAnthropicLlm('k', failing(apiErr(400, 'Your credit balance is too low'))).complete(req).catch((x) => x);
  expect(b).toMatchObject({ status: 402, retryable: false });
  const c = await createAnthropicLlm('k', failing(new Anthropic.APIConnectionTimeoutError())).complete(req).catch((x) => x);
  expect(c).toMatchObject({ status: 503, retryable: true });
  const d = await createAnthropicLlm('k', failing(apiErr(400, 'bad request'))).complete(req).catch((x) => x);
  expect(d).toMatchObject({ status: 400, retryable: false });
  const plain = new Error('boom');
  await expect(createAnthropicLlm('k', failing(plain)).complete(req)).rejects.toBe(plain);
});
