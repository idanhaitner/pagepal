import { existsSync } from 'node:fs';

/** Names of the env vars real-AI mode needs but that are unset or empty. Never returns values. */
export function missingAiEnv(env: NodeJS.ProcessEnv): string[] {
  if (env.DEMO_FAKE_AI === '1') return [];
  return ['CHATBOT_ANTHROPIC_API_KEY', 'VOYAGE_API_KEY'].filter((k) => !env[k]);
}

export function missingEnvMessage(missing: string[]): string {
  return (
    `Missing required environment variable${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.\n` +
    'Copy .env.example to .env and fill them in, or run with DEMO_FAKE_AI=1 for the offline fake AI.'
  );
}

/** Load ./.env into process.env when present (existing variables win). Values are never printed. */
export function loadDotEnv(path = '.env'): boolean {
  if (!existsSync(path)) return false;
  process.loadEnvFile(path);
  return true;
}
