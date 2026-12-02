export type Turn = { role: 'user' | 'assistant'; content: string };

const MAX_MESSAGE = 500;
const MAX_TURN = 2000;
const MAX_HISTORY = 10;

type Result = { ok: true; message: string; history: Turn[] } | { ok: false; error: string };

/** Validate an untrusted /chat body. Malformed input is rejected, never coerced; errors never echo input. */
export function validateChat(body: unknown): Result {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: 'invalid body' };
  const b = body as Record<string, unknown>;
  if (typeof b.message !== 'string') return { ok: false, error: 'message must be a string' };
  const message = b.message.trim();
  if (message === '') return { ok: false, error: 'message is empty' };
  if (message.length > MAX_MESSAGE) return { ok: false, error: 'message too long' };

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
      history.push({ role: t.role, content: t.content });
    }
  }
  return { ok: true, message, history };
}
