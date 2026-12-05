import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Runs `fn` with a fresh throwaway directory and always removes it afterwards (success, throw or early return). */
export async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>, base: string = tmpdir()): Promise<T> {
  const dir = mkdtempSync(join(base, prefix));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
