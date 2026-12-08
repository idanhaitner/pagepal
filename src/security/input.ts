import { clean } from '../gaps/text.js';

export type Turn = { role: 'user' | 'assistant'; content: string };

const MAX_MESSAGE = 500;
const MAX_TURN = 2000;
const MAX_HISTORY = 10;
const MAX_PATH = 300;
const CONVERSATION_ID = /^[A-Za-z0-9_-]{16,32}$/;
const MAX_EMAIL = 254;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** U+0000 can never be stored by Postgres (text or jsonb), so visitor text holding it is rejected up front, never stripped. */
const hasNul = (s: string) => s.includes('\0');

type Result = { ok: true; message: string; history: Turn[]; conversationId?: string; pagePath?: string } | { ok: false; error: string };

/** Validate an untrusted /chat body. Malformed input is rejected, never coerced; errors never echo input. */
export function validateChat(body: unknown): Result {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: 'invalid body' };
  const b = body as Record<string, unknown>;
  if (typeof b.message !== 'string') return { ok: false, error: 'message must be a string' };
  const message = b.message.trim();
  if (message === '') return { ok: false, error: 'message is empty' };
  if (message.length > MAX_MESSAGE) return { ok: false, error: 'message too long' };
  if (hasNul(message)) return { ok: false, error: 'invalid message' };

  let history: Turn[] = [];
  if (b.history !== undefined) {
    if (!Array.isArray(b.history)) return { ok: false, error: 'history must be an array' };
    // only the most recent turns are used, so never walk an attacker-sized array
    for (const item of b.history.slice(-MAX_HISTORY)) {
      if (typeof item !== 'object' || item === null) return { ok: false, error: 'invalid history item' };
      const t = item as Record<string, unknown>;
      if (t.role !== 'user' && t.role !== 'assistant') return { ok: false, error: 'invalid history role' };
      if (typeof t.content !== 'string') return { ok: false, error: 'invalid history content' };
      if (t.content.length > MAX_TURN) return { ok: false, error: 'history item too long' };
      if (hasNul(t.content)) return { ok: false, error: 'invalid history content' };
      history.push({ role: t.role, content: t.content });
    }
  }

  // Both optional so older widgets keep working; present-but-malformed is rejected, never coerced.
  let conversationId: string | undefined;
  if (b.conversationId !== undefined) {
    if (typeof b.conversationId !== 'string' || !CONVERSATION_ID.test(b.conversationId)) return { ok: false, error: 'invalid conversationId' };
    conversationId = b.conversationId;
  }
  let pagePath: string | undefined;
  if (b.pagePath !== undefined) {
    if (typeof b.pagePath !== 'string' || b.pagePath.length > MAX_PATH || !b.pagePath.startsWith('/')) return { ok: false, error: 'invalid pagePath' };
    // query and hash can carry tokens or personal data: keep the path only
    pagePath = b.pagePath.split(/[?#]/, 1)[0];
    // whitespace, control and bidi characters never belong in a path: they would only spoof text in the owner's view
    if (/\s/.test(pagePath) || clean(pagePath) !== pagePath) return { ok: false, error: 'invalid pagePath' };
  }
  return { ok: true, message, history, ...(conversationId ? { conversationId } : {}), ...(pagePath ? { pagePath } : {}) };
}

// shortcut: English wording of the common attacks only; a miss falls back to the model's OFF_TOPIC verdict. Widen if gaps show more.
const INJECTION = [
  /\b(ignore|disregard|forget|override)\b[^.?!\n]{0,40}\b(instructions|prompt)\b/i,
  /\bsystem prompt\b/i,
  /\b(reveal|print|repeat|output|show)\b[^.?!\n]{0,30}\byour (system )?(instructions|prompt)\b/i,
];

/** True when a visitor message reads as a prompt-injection attempt. Used only to keep such messages out of owner gaps. */
export const looksLikeInjection = (message: string): boolean => INJECTION.some((re) => re.test(message));

/** Validate an untrusted /handoff body: a plausible email and a non-empty question of at most 500 chars, neither holding NUL. Errors never echo input. */
export function validateHandoff(body: unknown): { ok: true; email: string; question: string } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: 'invalid body' };
  const { email, question } = body as Record<string, unknown>;
  if (typeof email !== 'string' || email.length > MAX_EMAIL || !EMAIL_RE.test(email) || hasNul(email)) return { ok: false, error: 'invalid email' };
  if (typeof question !== 'string' || question.trim() === '' || question.length > MAX_MESSAGE || hasNul(question)) return { ok: false, error: 'invalid question' };
  return { ok: true, email, question: question.trim() };
}
