import { createFakeLlm, type Llm, type LlmRequest } from './llm.js';

const unesc = (s: string): string => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** A retrieved doc carrying this marker is "on topic but not answered": the fake LLM replies NOT_SURE (e2e seeds such docs). */
export const FAKE_NOT_SURE_MARKER = 'FAKE_NOT_SURE';

/**
 * Deterministic offline LLM for DEMO_FAKE_AI=1: grounded in the first retrieved doc.
 * With context it replies with a short sentence from doc 1 plus a "[1]" citation; without it (or when doc 1 is marked), NOT_SURE.
 */
export function createDemoFakeLlm(): Llm & { calls: LlmRequest[] } {
  return createFakeLlm((req) => {
    const content = req.messages[req.messages.length - 1]?.content ?? '';
    if (typeof content !== 'string') return 'NOT_SURE';
    const last = content;
    let m = /<doc n="(1)"[^>]*>([\s\S]*?)<\/doc>/.exec(last);
    if (!m) return 'NOT_SURE';
    if (m[2]!.includes(FAKE_NOT_SURE_MARKER)) {
      // A marked doc means "not answered by the site"; an owner answer (source="owner") added later wins.
      m = /<doc n="(\d+)" source="owner"[^>]*>([\s\S]*?)<\/doc>/.exec(last);
      if (!m) return 'NOT_SURE';
    }
    const text = unesc(m[2]!).replace(/\s+/g, ' ').trim();
    const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.length >= 20);
    const sentence = (sentences[0] ?? text).slice(0, 200).trim();
    if (!sentence) return 'NOT_SURE';
    return `${sentence} [${m[1]}]`;
  });
}
