// Every word and number on screen. Numbers trace to the files in `source` (test/video-pure.test.ts checks them).
import type { SceneId } from './manifest.js';

export const CAPTIONS: Record<'hook' | Exclude<SceneId, 'pagestack-answer'> | 'montage' | 'owner' | 'end', string[]> = {
  hook: ['Your website can answer customers 24/7.', 'Without making things up. Without leaking a key.'],
  'bike-answer': ['Answers only from your own pages', 'and shows where it found it.'],
  'bike-not-sure': ["Doesn't know? It says so,", 'and hands over to a human.'],
  'kirihama-vegan': ['Site in Japanese. Question in English.', 'Right answer, down to the fish stock.'],
  attack: ['Prompt injection?', 'Refused.'],
  montage: ['One script tag.', 'Matches your brand.'],
  owner: ['Weekly digest for the owner.', 'Answer a gap once, the bot uses it.'],
  end: ['Secure AI Support Chatbot', 'Safe to launch.'],
};

export const PROOF: { value: string; label: string; source: string }[] = [
  { value: '26/26', label: 'attack prompts refused (6 OWASP LLM risk categories)', source: 'README.md' },
  { value: '9/9', label: 'live security checks passed', source: 'report/live-check.md' },
  { value: '0', label: 'keys leaked in 25 responses scanned', source: 'report/live-check.md' },
  { value: '$0.25', label: 'about, per 1,000 chats', source: 'README.md' },
];

export const PROOF_TITLE = 'Measured, not promised.';

/** Optional sub-line under the 9/9 row (report/live-check.md, rate limit row). */
export const RATE_LINE = '21st message in 10 minutes: blocked';

/** The bare host returns 404, so the end card points at a demo site. */
export const END_URL = 'chatbot-demo.idanhaitner.dev/sites/bike-hire/';
export const BYLINE = 'Idan Haitner · I add AI to your product, and make sure it’s safe to launch.';
