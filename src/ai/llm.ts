import Anthropic from '@anthropic-ai/sdk';
import { UpstreamError } from './errors.js';

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'document'; source: { type: 'base64'; media_type: 'application/pdf'; data: string } };

export interface LlmRequest {
  model: string;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string | ContentBlock[] }[];
  maxTokens: number;
  /** Thinking depth; defaults to 'low'. */
  effort?: 'low' | 'medium' | 'high';
}
export interface LlmResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
}
export interface Llm {
  complete(req: LlmRequest): Promise<LlmResponse>;
}

/** The slice of the SDK client we use; tests inject a stub. */
export type MessagesClient = { messages: { create(params: any): Promise<any> } };

function mapError(err: unknown): unknown {
  if (!(err instanceof Anthropic.APIError || err instanceof Anthropic.APIConnectionError)) return err;
  // Fixed messages only: never echo request bodies or keys.
  const raw = err instanceof Error ? err.message : '';
  const status = err instanceof Anthropic.APIError ? err.status : undefined;
  if (/credit|spend limit|billing/i.test(raw)) return new UpstreamError('LLM provider billing or spend limit reached', 402, false);
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new UpstreamError('LLM request timed out', 503, true);
  if (err instanceof Anthropic.APIConnectionError) return new UpstreamError('LLM connection error', 503, true);
  if (status === 401) return new UpstreamError('LLM provider rejected credentials', 401, false);
  if (status !== undefined && (status === 429 || status === 529 || status >= 500))
    return new UpstreamError(`LLM provider error (${status})`, status, true);
  return new UpstreamError(`LLM request failed (${status ?? 'unknown'})`, status ?? 500, false);
}

export function createAnthropicLlm(apiKey: string, client?: MessagesClient): Llm {
  if (!apiKey) throw new Error('createAnthropicLlm: apiKey is required');
  const c: MessagesClient = client ?? new Anthropic({ apiKey, timeout: 20_000, maxRetries: 1 });
  return {
    async complete(req) {
      let res: any;
      try {
        res = await c.messages.create({
          model: req.model,
          max_tokens: req.maxTokens,
          system: req.system,
          messages: req.messages,
          output_config: { effort: req.effort ?? 'low' },
        });
      } catch (err) {
        throw mapError(err);
      }
      const text =
        res.stop_reason === 'refusal'
          ? ''
          : (res.content as { type: string; text?: string }[])
              .filter((b) => b.type === 'text')
              .map((b) => b.text ?? '')
              .join('');
      return { text, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens };
    },
  };
}

export function createFakeLlm(script: (req: LlmRequest) => string): Llm & { calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  return {
    calls,
    async complete(req) {
      calls.push(req);
      const text = script(req);
      const inLen = req.system.length + req.messages.reduce((s, m) => s + (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).length, 0);
      return { text, inputTokens: Math.ceil(inLen / 4), outputTokens: Math.ceil(text.length / 4) };
    },
  };
}
