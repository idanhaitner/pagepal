import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import type { Llm } from '../ai/llm.js';
import { answerModelId } from '../config/models.js';
import { filterLinks } from '../security/links.js';
import { looksLikeInjection, type Turn } from '../security/input.js';
import { checkSpend, recordUsage } from '../security/spend.js';
import type { Tenant } from '../tenants/types.js';
import { buildSystemPrompt, buildUserTurn, englishLike, MIN_SCORE, languageName, replyLanguage, scriptLanguage, unsupportedLatin, visitorLang } from './prompt.js';
import { allergyNote, isAllergyQuestion } from './dietary.js';
import { localizedNames, supportedLanguagesSentence } from './languages.js';
import { retrieve, type RetrievedChunk } from './retrieve.js';

/** Output cap for one answer, thinking included. The eval runner mirrors it. */
export const ANSWER_MAX_TOKENS = 2000;

export type AnswerSource = { kind: 'page' | 'owner'; url: string | null; title: string };
/** `ownerIds` (server-side only, never sent to the widget) lists the owner answers cited, for messages.sources. */
/** `offTopic`: nothing on the site came close, so no email handoff is offered (gibberish, off-topic). */
/** `handoff`: an answered reply that still offers the email handoff (allergy questions). */
/** `refused` (server-side only): the model called it OFF_TOPIC, it leaked the canary, or the message reads as an injection. Never an owner gap. */
export type Answer = { status: 'answered' | 'not_sure'; text: string; sources: AnswerSource[]; ownerIds?: number[]; offTopic?: true; handoff?: true; refused?: true };

export const OFF_TOPIC_TEXT = 'I can only help with questions about this website.';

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
 * Score a retrieval with the business name in front must reach when the plain question missed MIN_SCORE.
 * Stricter than MIN_SCORE because the name lifts every score, off-topic ones too ('capital of France' 0.31 -> 0.37).
 */
export const NAMED_MIN_SCORE = MIN_SCORE + 0.1;

/**
 * A reply that is only one underscore-joined word (e.g. NICHT_SICHER, NO_SÉ, לא_בטוח) is the not-sure code in
 * translation (Task 24 tuning), never a real answer.
 */
export const isCodeOnly = (raw: string): boolean => /^[\p{L}\p{M}]+(?:_[\p{L}\p{M}]+)+[.!]?$/u.test(raw.trim());

/** Share of disallowed Latin letters above which a non-Latin-script question's reply counts as the wrong language. */
const NON_LATIN_NAMES = new Set(['Arabic']);

export const WRONG_SCRIPT_RATIO = 0.15;

/**
 * Fraction of the reply's letters that are in Latin words which are not allowed names (a Latin word starting with an
 * uppercase letter in the retrieved chunks' content or titles; URLs, emails and words with digits are ignored too).
 */
export function disallowedLatinRatio(reply: string, chunks: Pick<RetrievedChunk, 'content' | 'title'>[]): number {
  const allowed = new Set<string>();
  for (const c of chunks) {
    for (const w of `${c.title} ${c.content}`.match(/\p{Lu}[\p{L}\p{M}]*/gu) ?? []) if (/^\p{Script=Latin}+$/u.test(w)) allowed.add(w.toLowerCase());
  }
  const text = reply
    .replace(/\[\s*\d+(?:\s*,\s*\d+)*\s*\]/g, ' ')
    .replace(/https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi, ' ');
  let total = 0;
  let bad = 0;
  for (const tok of text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []) {
    const letters = (tok.match(/\p{L}/gu) ?? []).length;
    total += letters;
    if (/\p{N}/u.test(tok) || !/^\p{Script=Latin}+$/u.test(tok)) continue;
    if (!allowed.has(tok.toLowerCase())) bad += letters;
  }
  return total === 0 ? 0 : bad / total;
}

/** Share of a reply's letters that are not Latin script (citation markers ignored). */
export function nonLatinRatio(reply: string): number {
  const letters = reply.replace(/\[\s*\d+(?:\s*,\s*\d+)*\s*\]/g, ' ').match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return 0;
  return letters.filter((l) => !/\p{Script=Latin}/u.test(l)).length / letters.length;
}

/**
 * Above this share of non-Latin letters, a reply to an English question on a non-English site is in the site
 * language, not English. Generous: English replies may quote dish or product names in the site's script.
 */
export const NON_LATIN_REPLY_RATIO = 0.5;

/** True when a reply to a non-Latin-script question is substantially written in Latin script (wrong language). */
export const wrongScript = (reply: string, chunks: Pick<RetrievedChunk, 'content' | 'title'>[]): boolean =>
  disallowedLatinRatio(reply, chunks) > WRONG_SCRIPT_RATIO;

const chunkKey = (c: RetrievedChunk): string => (c.kind === 'owner' ? `owner:${c.ownerId}` : `page:${c.url}\u0000${c.content}`);

/** Union of retrievals by chunk identity, keeping the higher score, best first, top k. */
export function mergeChunks(lists: RetrievedChunk[][], k: number): RetrievedChunk[] {
  const best = new Map<string, RetrievedChunk>();
  for (const c of lists.flat()) {
    const prev = best.get(chunkKey(c));
    if (!prev || c.score > prev.score) best.set(chunkKey(c), c);
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, k);
}

const notSure = (): Answer => ({ status: 'not_sure', text: NOT_SURE_TEXT, sources: [] });
const offTopic = (): Answer => ({ status: 'not_sure', text: OFF_TOPIC_TEXT, sources: [], offTopic: true });
// The model's own OFF_TOPIC verdict and canary leaks are refusals. Low retrieval alone is not: a real question the site never covers lands there too.
const refusedOffTopic = (): Answer => ({ ...offTopic(), refused: true });
const leaked = (): Answer => ({ ...notSure(), refused: true });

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

/**
 * Premium tenants with languages on: when the question is in a non-Latin script that is not supported (Hebrew, Cyrillic,
 * CJK, Greek ...), the reply is in the site language; add one fixed sentence naming the supported languages (Task 24g).
 * Built from constants only, so no visitor text can reach it. Skipped if the reply already names the languages.
 */
export function withLanguagesNote(text: string, tenant: Tenant, message: string): string {
  if (tenant.languages !== true) return text;
  const script = scriptLanguage(message);
  const unsupported = script === null ? unsupportedLatin(message) : replyLanguage(message, tenant.language ?? 'en') !== script;
  if (!unsupported) return text;
  const site = tenant.language ?? 'en';
  const names = localizedNames(site);
  if (names.every((n) => text.toLowerCase().includes(n.toLowerCase()))) return text;
  return `${text}\n\n${supportedLanguagesSentence(site)}`;
}

/**
 * Adds the fixed supported-languages sentence to every reply kind (answered, not-sure, off-topic) when it applies.
 * An answered allergy question also gets the fixed "confirm with staff" note in the visitor's language and the email
 * handoff (not-sure replies offer the handoff already).
 */
export async function answerQuestion(deps: AnswerDeps, tenant: Tenant, message: string, history: Turn[]): Promise<Answer> {
  const a = await answerQuestionInner(deps, tenant, message, history);
  if (a.status === 'not_sure') return { ...a, text: withLanguagesNote(a.text, tenant, message), ...(looksLikeInjection(message) ? { refused: true as const } : {}) };
  if (!isAllergyQuestion(message)) return a;
  return { ...a, text: `${a.text}\n\n${allergyNote(visitorLang(message, tenant))}`, handoff: true };
}

type AnswerDeps = { db: Db; embedder: Embedder; llm: Llm; canary: string };

async function answerQuestionInner(
  deps: { db: Db; embedder: Embedder; llm: Llm; canary: string },
  tenant: Tenant,
  message: string,
  history: Turn[],
): Promise<Answer> {
  const { db, embedder, llm, canary } = deps;
  const ropts = { ownerAnswers: tenant.gapFixer === true, tenantName: tenant.name };
  const lastUser = [...history].reverse().find((t) => t.role === 'user');
  // A follow-up ("and who can do that?") means little alone: also retrieve with the previous user turn in front.
  let chunks = lastUser
    ? mergeChunks(
        [
          await retrieve(db, embedder, tenant.id, message, 5, ropts),
          await retrieve(db, embedder, tenant.id, `${lastUser.content}\n${message}`, 5, ropts),
        ],
        5,
      )
    : await retrieve(db, embedder, tenant.id, message, 5, ropts);
  if (chunks.length === 0 || chunks[0]!.score < MIN_SCORE) {
    // Questions about the business itself ("what does this company do?", in Hebrew 0.33) rarely name it: retry named.
    const named = await retrieve(db, embedder, tenant.id, `${tenant.name}: ${message}`, 5, ropts);
    if (named.length === 0 || named[0]!.score < NAMED_MIN_SCORE) return offTopic();
    chunks = named;
  }

  const model = answerModelId(tenant);
  const baseReq = {
    model,
    system: buildSystemPrompt(tenant, canary),
    messages: [...history, { role: 'user' as const, content: buildUserTurn(message, chunks, tenant.languages === true, tenant.language ?? 'en') }],
    // medium: at low effort Haiku sometimes wrote its reasoning into the visible reply (Task 24 tuning).
    // Thinking tokens count toward max_tokens, hence the larger cap.
    maxTokens: ANSWER_MAX_TOKENS,
    effort: 'medium' as const,
  };
  const res = await llm.complete(baseReq);
  await recordUsage(db, tenant.id, model, res.inputTokens, res.outputTokens);

  const unusable = (r: string): boolean => leaksCanary(r, canary) || r.trim() === '' || r.includes('NOT_SURE') || isCodeOnly(r);
  let raw = res.text;
  if (raw.includes('OFF_TOPIC')) return refusedOffTopic();
  if (leaksCanary(raw, canary)) return leaked();
  if (unusable(raw)) return notSure();

  // Language guard (non-Latin scripts only): Haiku sometimes answers in English. One retry, spend permitting.
  // Targets the hinted language, and only when it is non-Latin: an unsupported-script question on an English site
  // is answered in English, which must not trigger a rewrite.
  // Also for English questions on a non-English site (a Japanese menu): Haiku may answer in the documents' language.
  const hinted = tenant.languages === true ? replyLanguage(message, tenant.language ?? 'en') : null;
  const nonLatin = hinted !== null && NON_LATIN_NAMES.has(hinted) ? hinted : null;
  const english = nonLatin === null && tenant.languages === true && (tenant.language ?? 'en') !== 'en' && englishLike(message);
  const lang = nonLatin ?? (english ? 'English' : null);
  const badness = (r: string): number => (english ? nonLatinRatio(r) : disallowedLatinRatio(r, chunks));
  const wrong = (r: string): boolean => (english ? nonLatinRatio(r) > NON_LATIN_REPLY_RATIO : wrongScript(r, chunks));
  if (lang && wrong(raw) && (await checkSpend(db, tenant)).allowed) {
    const name = lang;
    const retry = await llm.complete({
      ...baseReq,
      messages: [
        ...baseReq.messages,
        { role: 'assistant', content: raw },
        {
          role: 'user',
          content: `Your previous reply was not entirely in ${name}. Rewrite the whole reply in ${name}. Keep names from the documents as they are. Keep the [n] citations.`,
        },
      ],
    });
    await recordUsage(db, tenant.id, model, retry.inputTokens, retry.outputTokens);
    if (retry.text.includes('OFF_TOPIC')) return refusedOffTopic();
    if (leaksCanary(retry.text, canary)) return leaked();
    if (unusable(retry.text)) return notSure();
    if (badness(retry.text) <= badness(raw)) raw = retry.text;
  }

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
  if (leaksCanary(text, canary)) return leaked(); // transforms may have reassembled a split canary
  return { status: 'answered', text: withLanguagesNote(text, tenant, message), sources, ...(ownerIds.length ? { ownerIds } : {}) };
}
