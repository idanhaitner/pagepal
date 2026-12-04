import { createFakeLlm, type Llm, type LlmRequest } from './llm.js';

const unesc = (s: string): string => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/**
 * Deterministic offline LLM for DEMO_FAKE_AI=1: grounded in the first retrieved doc.
 * With context it replies with a short sentence from doc 1 plus a "[1]" citation; without it, NOT_SURE.
 */
export function createDemoFakeLlm(): Llm & { calls: LlmRequest[] } {
  return createFakeLlm((req) => {
    const last = req.messages[req.messages.length - 1]?.content ?? '';
    const m = /<doc n="1"[^>]*>([\s\S]*?)<\/doc>/.exec(last);
    if (!m) return 'NOT_SURE';
    const text = unesc(m[1]!).replace(/\s+/g, ' ').trim();
    const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.length >= 20);
    const sentence = (sentences[0] ?? text).slice(0, 200).trim();
    if (!sentence) return 'NOT_SURE';
    return `${sentence} [1]`;
  });
}
