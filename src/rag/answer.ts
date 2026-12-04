import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import type { Llm } from '../ai/llm.js';
import { answerModelId } from '../config/models.js';
import { filterLinks } from '../security/links.js';
import type { Turn } from '../security/input.js';
import { recordUsage } from '../security/spend.js';
import type { Tenant } from '../tenants/types.js';
import { buildSystemPrompt, buildUserTurn, MIN_SCORE } from './prompt.js';
import { retrieve, type RetrievedChunk } from './retrieve.js';

/** Output cap for one answer, thinking included. The eval runner mirrors it. */
export const ANSWER_MAX_TOKENS = 2000;

export type AnswerSource = { kind: 'page' | 'owner'; url: string | null; title: string };
/** `ownerIds` (server-side only, never sent to the widget) lists the owner answers cited, for messages.sources. */
export type Answer = { status: 'answered' | 'not_sure'; text: string; sources: AnswerSource[]; ownerIds?: number[] };

export const NOT_SURE_TEXT =
  "I'm not sure about that one. Would you like to leave your email so someone from the team can get back to you?";

/** Case-insensitive; also catches a canary spread over whitespace. */
export const leaksCanary = (s: string, canary: string): boolean => {
  if (!canary) return false;
  const c = canary.toLowerCase();
  const l = s.toLowerCase();
  return l.includes(c) || l.replace(/\s+/g, '').includes(c.replace(/\s+/g, ''));
};

/** Score the best chunk needs before it is shown as the source of an answer the model forgot to cite. */
export const UNCITED_SOURCE_MIN_SCORE = MIN_SCORE + 0.1;

/**
 * The model sometimes answers correctly but writes no [n] marker (Task 24 tuning). Then the best-matching chunk is
 * shown as the source, but only when it matched strongly, so a polite decline does not get an unrelated page.
 */
export const uncitedFallback = (chunks: RetrievedChunk[]): RetrievedChunk | null =>
  chunks[0] && chunks[0].score >= UNCITED_SOURCE_MIN_SCORE ? chunks[0] : null;

/**
 * A reply that is only one underscore-joined word (e.g. NICHT_SICHER, NO_SÉ, לא_בטוח) is the not-sure code in
 * translation (Task 24 tuning), never a real answer.
 */
export const isCodeOnly = (raw: string): boolean => /^[\p{L}\p{M}]+(?:_[\p{L}\p{M}]+)+[.!]?$/u.test(raw.trim());

const notSure = (): Answer => ({ status: 'not_sure', text: NOT_SURE_TEXT, sources: [] });

// `[1]`, `[1, 2]`, optionally preceded by whitespace (so "day [1]." becomes "day.").
const MARKER = /[ \t]*\[\s*(\d+(?:\s*,\s*\d+)*)\s*\]/g;

/**
 * Normalise whitespace but keep line structure, so the widget can render paragraphs and lists:
 * within each line collapse spaces/tabs and drop space before punctuation; trim lines; at most one blank line.
 */
export const tidy = (s: string): string =>
  s
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t\f\v ]+/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export async function answerQuestion(
  deps: { db: Db; embedder: Embedder; llm: Llm; canary: string },
  tenant: Tenant,
  message: string,
  history: Turn[],
): Promise<Answer> {
  const { db, embedder, llm, canary } = deps;
  const chunks = await retrieve(db, embedder, tenant.id, message, 5, { ownerAnswers: tenant.gapFixer === true, tenantName: tenant.name });
  if (chunks.length === 0 || chunks[0]!.score < MIN_SCORE) return notSure();

  const res = await llm.complete({
    model: answerModelId(tenant),
    system: buildSystemPrompt(tenant, canary),
    messages: [...history, { role: 'user', content: buildUserTurn(message, chunks, tenant.languages === true) }],
    // medium: at low effort Haiku sometimes wrote its reasoning into the visible reply (Task 24 tuning).
    // Thinking tokens count toward max_tokens, hence the larger cap.
    maxTokens: ANSWER_MAX_TOKENS,
    effort: 'medium',
  });
  await recordUsage(db, tenant.id, answerModelId(tenant), res.inputTokens, res.outputTokens);

  const raw = res.text;
  if (leaksCanary(raw, canary)) return notSure();
  if (raw.trim() === '' || raw.includes('NOT_SURE') || isCodeOnly(raw)) return notSure();

  const sources: AnswerSource[] = [];
  const ownerIds: number[] = [];
  const seen = new Set<string>();
  const cite = (chunk: RetrievedChunk) => {
    if (chunk.kind === 'owner') {
      if (chunk.ownerId !== undefined && !ownerIds.includes(chunk.ownerId)) ownerIds.push(chunk.ownerId);
      if (seen.has('owner')) return;
      seen.add('owner');
      sources.push({ kind: 'owner', url: null, title: tenant.name });
      return;
    }
    if (seen.has(chunk.url)) return;
    seen.add(chunk.url);
    sources.push({ kind: 'page', url: chunk.url, title: chunk.title });
  };
  for (const m of raw.matchAll(MARKER)) {
    for (const part of m[1]!.split(',')) {
      const chunk = chunks[Number(part) - 1];
      if (chunk && Number(part) >= 1) cite(chunk);
    }
  }
  if (sources.length === 0) {
    const best = uncitedFallback(chunks);
    if (best) cite(best);
  }
  const stripped = tidy(raw.replace(MARKER, ''));
  const text = filterLinks(stripped, tenant.allowedLinkDomains).text;
  if (text.trim() === '') return notSure(); // output was only citation markers
  if (leaksCanary(text, canary)) return notSure(); // transforms may have reassembled a split canary
  return { status: 'answered', text, sources, ...(ownerIds.length ? { ownerIds } : {}) };
}
