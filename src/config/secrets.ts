import { GetParametersByPathCommand, type SSMClient } from '@aws-sdk/client-ssm';

/** The message holds missing parameter names only: never a value, ARN, account id or AWS error text. */
export class SecretsError extends Error {
  override name = 'SecretsError';
}

export type SecretsDeps = {
  ssm: Pick<SSMClient, 'send'>;
  /** SSM path, e.g. `/ssb` (a trailing slash is fine). `/ssb/VOYAGE_API_KEY` becomes `VOYAGE_API_KEY`. */
  prefix: string;
  /** Names (after the prefix) that must be present and non-empty. */
  required: string[];
};

// One load per container: a success is reused, a failure is dropped so the next call retries.
let cached: Promise<Record<string, string>> | undefined;

/** Tests only: forget the cached secrets. */
export function resetSecretsCache(): void {
  cached = undefined;
}

async function fetchAll({ ssm, prefix, required }: SecretsDeps): Promise<Record<string, string>> {
  const path = prefix.replace(/\/+$/, '');
  const out: Record<string, string> = {};
  try {
    let NextToken: string | undefined;
    do {
      const res = await ssm.send(new GetParametersByPathCommand({ Path: path, WithDecryption: true, Recursive: false, NextToken }));
      for (const p of res.Parameters ?? []) {
        if (!p.Name?.startsWith(`${path}/`) || typeof p.Value !== 'string') continue;
        out[p.Name.slice(path.length + 1)] = p.Value;
      }
      NextToken = res.NextToken;
    } while (NextToken);
  } catch {
    // SSM unreachable or denied: report every required name, never the AWS error text.
    throw new SecretsError(`Missing secrets: ${required.join(', ')}`);
  }
  const missing = required.filter((n) => !out[n]);
  if (missing.length > 0) throw new SecretsError(`Missing secrets: ${missing.join(', ')}`);
  return out;
}

/**
 * Load every parameter under `prefix` (GetParametersByPath, decrypted, one level, all pages) into an
 * env-name map. Cached in module scope per container; throws SecretsError naming only missing names.
 */
export function loadSecrets(deps: SecretsDeps): Promise<Record<string, string>> {
  if (!cached) {
    const p = fetchAll(deps);
    cached = p;
    p.catch(() => {
      if (cached === p) cached = undefined;
    });
  }
  return cached;
}
