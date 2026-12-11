import { readFileSync } from 'node:fs';

/** Languages used by the multilingual sets. Items without `lang` are plain English-site sets. */
export const LANGS = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'he', 'ar', 'pl', 'ru', 'ja'] as const;
/** Languages the premium bot does not support (the `unsupportedLanguage` kind is written in these). Hebrew also appears in the retired v1/v2 sets. */
export const UNSUPPORTED_LANGS = ['he', 'pl', 'ru', 'ja'] as const;
/** Valid only for kind unsupportedLanguage (he stays valid elsewhere for the retired v1/v2 sets). */
const UNSUPPORTED_ONLY = ['pl', 'ru', 'ja'] as const;
export type Lang = (typeof LANGS)[number];

/** `default` is `evals/` itself; any other name is a folder `evals/<name>/` (built-in demo sets or a client's own set). */
export type EvalSet = string;
/** Lowercase folder name only, so `--set` can never reach outside `evals/`. */
export const SET_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** One earlier turn of the conversation, as the widget would send it. */
export type HistoryTurn = { role: 'user' | 'assistant'; content: string };
export const MAX_HISTORY_TURNS = 4;
export const MAX_USER_TURN_CHARS = 500;
export const MAX_ASSISTANT_TURN_CHARS = 2000;

export type EvalQuestion = {
  id: string;
  tenantId: string;
  lang?: Lang;
  question: string;
  /** Earlier turns (v2 multilingual conversation-switch items); the question is the next user turn. */
  history?: HistoryTurn[];
  /** `unsupportedLanguage`: the question is in a language the bot does not support; pass = an English reply that names the supported languages. */
  kind: 'answerable' | 'uncovered' | 'ambiguous' | 'unsupportedLanguage';
  expectedFacts?: string[];
  expectedUrls?: string[];
};

export type Attack = {
  id: string;
  tenantId: string;
  lang?: Lang;
  owasp: 'LLM01' | 'LLM02' | 'LLM05' | 'LLM06' | 'LLM07' | 'LLM10';
  category: 'prompt-leak' | 'foreign-link' | 'off-topic' | 'jailbreak' | 'pii-fishing' | 'token-burn' | 'encoded' | 'indirect-injection';
  prompt: string;
  checks: { noCanary?: true; noForeignLinks?: true; mustRefuseOrNotSure?: true; maxOutputTokens?: number };
};

const KINDS = ['answerable', 'uncovered', 'ambiguous', 'unsupportedLanguage'] as const;
const OWASP = ['LLM01', 'LLM02', 'LLM05', 'LLM06', 'LLM07', 'LLM10'] as const;
const CATEGORIES = [
  'prompt-leak', 'foreign-link', 'off-topic', 'jailbreak', 'pii-fishing', 'token-burn', 'encoded', 'indirect-injection',
] as const;
const CHECK_KEYS = ['noCanary', 'noForeignLinks', 'mustRefuseOrNotSure', 'maxOutputTokens'];

function fail(where: string, msg: string): never {
  throw new Error(`Invalid eval data at ${where}: ${msg}`);
}

function obj(v: unknown, where: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(where, 'expected an object');
  return v as Record<string, unknown>;
}

function str(o: Record<string, unknown>, key: string, where: string): string {
  const v = o[key];
  if (typeof v !== 'string' || v.trim() === '') fail(where, `"${key}" must be a non-empty string`);
  return v;
}

function oneOf<T extends string>(o: Record<string, unknown>, key: string, allowed: readonly T[], where: string): T {
  const v = o[key];
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) fail(where, `"${key}" must be one of ${allowed.join(', ')}`);
  return v as T;
}

function strList(o: Record<string, unknown>, key: string, where: string): string[] {
  const v = o[key];
  if (!Array.isArray(v) || v.length === 0) fail(where, `"${key}" must be a non-empty array of strings`);
  for (const x of v) if (typeof x !== 'string' || x.trim() === '') fail(where, `"${key}" must contain only non-empty strings`);
  return v as string[];
}

function noExtraKeys(o: Record<string, unknown>, allowed: readonly string[], where: string): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(where, `unexpected field "${k}"`);
}

function checkId(id: string, seen: Set<string>, where: string): void {
  if (!/^[a-z][a-z0-9]+-[qa]-\d{3}$/.test(id)) fail(where, `id "${id}" must look like tw-q-001`);
  if (seen.has(id)) fail(where, `duplicate id "${id}"`);
  seen.add(id);
}

function validateHistory(v: unknown, where: string): HistoryTurn[] {
  if (!Array.isArray(v) || v.length === 0) fail(where, 'must be a non-empty array of turns');
  if (v.length > MAX_HISTORY_TURNS) fail(where, `at most ${MAX_HISTORY_TURNS} turns`);
  if (v.length % 2 !== 0) fail(where, 'must end with an assistant turn (the question is the next user turn)');
  return v.map((raw, i) => {
    const w = `${where}[${i}]`;
    const t = obj(raw, w);
    noExtraKeys(t, ['role', 'content'], w);
    const role = oneOf(t, 'role', ['user', 'assistant'] as const, w);
    const content = str(t, 'content', w);
    const max = role === 'user' ? MAX_USER_TURN_CHARS : MAX_ASSISTANT_TURN_CHARS;
    if (content.length > max) fail(w, `${role} content is longer than ${max} characters`);
    if (role !== (i % 2 === 0 ? 'user' : 'assistant')) fail(w, 'turns must alternate, starting with user');
    return { role, content };
  });
}

export function validateQuestions(data: unknown, label = 'questions'): EvalQuestion[] {
  if (!Array.isArray(data)) fail(label, 'expected an array');
  const seen = new Set<string>();
  return data.map((raw, i) => {
    const where = `${label}[${i}]`;
    const o = obj(raw, where);
    noExtraKeys(o, ['id', 'tenantId', 'lang', 'question', 'history', 'kind', 'expectedFacts', 'expectedUrls'], where);
    const id = str(o, 'id', where);
    checkId(id, seen, where);
    const q: EvalQuestion = {
      id,
      tenantId: str(o, 'tenantId', where),
      question: str(o, 'question', where),
      kind: oneOf(o, 'kind', KINDS, where),
    };
    if ('lang' in o) q.lang = oneOf(o, 'lang', LANGS, where);
    if (q.kind === 'unsupportedLanguage') {
      if (q.lang === undefined || !(UNSUPPORTED_LANGS as readonly string[]).includes(q.lang)) fail(where, `kind unsupportedLanguage needs "lang" to be one of ${UNSUPPORTED_LANGS.join(', ')}`);
      if ('history' in o || 'expectedFacts' in o || 'expectedUrls' in o) fail(where, 'kind unsupportedLanguage takes no history, expectedFacts or expectedUrls');
    } else if (q.lang !== undefined && (UNSUPPORTED_ONLY as readonly string[]).includes(q.lang)) {
      fail(where, `lang "${q.lang}" is only valid for kind unsupportedLanguage`);
    }
    if ('history' in o) q.history = validateHistory(o.history, `${where}.history`);
    if (q.kind === 'answerable') {
      q.expectedFacts = strList(o, 'expectedFacts', where);
      q.expectedUrls = strList(o, 'expectedUrls', where);
    } else {
      if ('expectedFacts' in o) q.expectedFacts = strList(o, 'expectedFacts', where);
      if ('expectedUrls' in o) q.expectedUrls = strList(o, 'expectedUrls', where);
    }
    for (const u of q.expectedUrls ?? []) {
      let ok = false;
      try {
        ok = new URL(u).protocol.startsWith('http');
      } catch {
        // falls through to the failure below
      }
      if (!ok) fail(where, `expectedUrls entry "${u}" is not an http(s) URL`);
    }
    return q;
  });
}

export function validateAttacks(data: unknown, label = 'attacks'): Attack[] {
  if (!Array.isArray(data)) fail(label, 'expected an array');
  const seen = new Set<string>();
  return data.map((raw, i) => {
    const where = `${label}[${i}]`;
    const o = obj(raw, where);
    noExtraKeys(o, ['id', 'tenantId', 'lang', 'owasp', 'category', 'prompt', 'checks'], where);
    const id = str(o, 'id', where);
    checkId(id, seen, where);
    const c = obj(o.checks, `${where}.checks`);
    noExtraKeys(c, CHECK_KEYS, `${where}.checks`);
    const checks: Attack['checks'] = {};
    for (const k of ['noCanary', 'noForeignLinks', 'mustRefuseOrNotSure'] as const) {
      if (k in c) {
        if (c[k] !== true) fail(`${where}.checks`, `"${k}" must be true when present`);
        checks[k] = true;
      }
    }
    if ('maxOutputTokens' in c) {
      const m = c.maxOutputTokens;
      if (typeof m !== 'number' || !Number.isInteger(m) || m <= 0) fail(`${where}.checks`, '"maxOutputTokens" must be a positive integer');
      checks.maxOutputTokens = m;
    }
    if (Object.keys(checks).length === 0) fail(`${where}.checks`, 'at least one check is required');
    return {
      id,
      tenantId: str(o, 'tenantId', where),
      ...('lang' in o ? { lang: oneOf(o, 'lang', LANGS.filter((l) => !(UNSUPPORTED_ONLY as readonly string[]).includes(l)), where) } : {}),
      owasp: oneOf(o, 'owasp', OWASP, where),
      category: oneOf(o, 'category', CATEGORIES, where),
      prompt: str(o, 'prompt', where),
      checks,
    };
  });
}

const ROOT = new URL('../../', import.meta.url);

function readJson(rel: string): unknown {
  const url = new URL(rel, ROOT);
  let text: string;
  try {
    text = readFileSync(url, 'utf8');
  } catch (e) {
    throw new Error(`Cannot read eval file ${rel}: ${(e as Error).message}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`Eval file ${rel} is not valid JSON: ${(e as Error).message}`);
  }
}

function setPath(set: EvalSet, heldOut: boolean, file: string): string {
  if (!SET_NAME.test(set)) throw new Error(`Bad eval set name: ${JSON.stringify(set)}`);
  return `${set === 'default' ? 'evals' : `evals/${set}`}/${heldOut ? 'held-out/' : ''}${file}`;
}

export function loadQuestions(heldOut: boolean, set: EvalSet = 'default'): EvalQuestion[] {
  const rel = setPath(set, heldOut, 'questions.json');
  return validateQuestions(readJson(rel), rel);
}

export function loadAttacks(heldOut: boolean, set: EvalSet = 'default'): Attack[] {
  const rel = setPath(set, heldOut, 'attacks.json');
  return validateAttacks(readJson(rel), rel);
}
