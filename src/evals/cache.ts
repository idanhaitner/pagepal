import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

/** Committed so that cloud runs reuse earlier answers and judge verdicts. */
export const DEFAULT_CACHE_DIR = fileURLToPath(new URL('../../evals/cache', import.meta.url));

export type Cached<T> = { value: T; inputTokens: number; outputTokens: number; costUsd: number };

const SAFE_KEY = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Return the stored entry for `key`, or run `fn`, store its result and return it. A hit carries the tokens and
 * cost the original call had; the caller decides that a hit costs nothing this run.
 */
export async function cachedAnswer<T>(
  key: string,
  fn: () => Promise<Cached<T>>,
  dir: string = DEFAULT_CACHE_DIR,
): Promise<Cached<T> & { hit: boolean }> {
  if (!SAFE_KEY.test(key)) throw new Error('cachedAnswer: unsafe cache key');
  const file = join(dir, `${key}.json`);
  try {
    const entry = JSON.parse(await readFile(file, 'utf8')) as Cached<T>;
    return { ...entry, hit: true };
  } catch {
    // miss or unreadable entry: recompute
  }
  const entry = await fn();
  await mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(entry, null, 1) + '\n');
  await rename(tmp, file);
  return { ...entry, hit: false };
}
