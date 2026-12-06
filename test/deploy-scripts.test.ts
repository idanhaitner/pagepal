import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The scripts are tested as text plus runs against fake `aws`, `terraform` and `npm` on PATH.
// Nothing here talks to AWS or Terraform state.
const root = resolve(import.meta.dirname, '..');
const putSecrets = readFileSync(resolve(root, 'scripts/put-secrets.sh'), 'utf8');
const deploy = readFileSync(resolve(root, 'scripts/deploy.sh'), 'utf8');
const SECRET_VARS = ['ANTHROPIC_KEY', 'VOYAGE_KEY', 'DB_URL', 'OWNER_EMAIL', 'SLACK_URL'];

describe('put-secrets.sh (text)', () => {
  it('is strict', () => {
    expect(putSecrets).toMatch(/^set -euo pipefail$/m);
    expect(deploy).toMatch(/^set -euo pipefail$/m);
  });

  it('reads every secret with read -rs', () => {
    const reads = putSecrets.split('\n').filter((l) => /\bread\b/.test(l) && !l.trim().startsWith('#'));
    expect(reads.length).toBeGreaterThan(0);
    for (const l of reads) expect(l).toMatch(/read -rs /);
  });

  it('never puts a value on a command line or echoes it', () => {
    expect(putSecrets).not.toMatch(/--value "\$/);
    expect(putSecrets).not.toMatch(/--value \$/);
    for (const v of SECRET_VARS) {
      expect(putSecrets).not.toMatch(new RegExp(`echo[^\\n]*\\$\\{?${v}`));
      expect(putSecrets).not.toMatch(new RegExp(`die[^\\n]*\\$\\{?${v}`));
    }
    expect(putSecrets).not.toMatch(/echo "\$/);
    const code = putSecrets.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    expect(code).not.toMatch(/with-decryption/);
  });

  it('passes values through a private mktemp file removed by trap', () => {
    expect(putSecrets).toMatch(/TMP_FILE="\$\(mktemp\)"/);
    expect(putSecrets).toMatch(/chmod 600 "\$TMP_FILE"/);
    expect(putSecrets).toMatch(/trap cleanup EXIT/);
    expect(putSecrets).toMatch(/cleanup\(\) \{ rm -f "\$TMP_FILE"; \}/);
    expect(putSecrets).toMatch(/--value "file:\/\/\$TMP_FILE"/);
    expect(putSecrets).toMatch(/--type SecureString/);
    expect(putSecrets).toMatch(/--overwrite/);
    expect(putSecrets).toMatch(/REGION="eu-north-1"/);
  });

  it('generates VISITOR_HASH_SECRET with openssl only when it does not exist', () => {
    expect(putSecrets).toMatch(/if exists VISITOR_HASH_SECRET; then[\s\S]*else\s+openssl rand -hex 32 \|[^\n]*>"\$TMP_FILE"/);
  });

  it('never stores the Cloudflare token', () => {
    expect(putSecrets).not.toMatch(/put_var[^\n]*CLOUDFLARE/);
    expect(putSecrets).not.toMatch(/\/ssb\/CLOUDFLARE/);
  });
});

describe('deploy.sh (text)', () => {
  it('builds and tests before Terraform, in order', () => {
    const order = ['npm ci', 'npm test', 'npm run build:widget', 'npm run build:lambda', 'terraform init'].map((s) => deploy.search(new RegExp(`\\n *${s}`)));
    for (const i of order) expect(i).toBeGreaterThan(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(deploy.indexOf('export AWS_PROFILE')).toBeGreaterThan(order[3]);
  });

  it('plans to a file and asks before apply', () => {
    const plan = deploy.indexOf('terraform plan -input=false -out tf.plan');
    const ask = deploy.indexOf('read -r -p "Apply? [y/N] "');
    const apply = deploy.indexOf('terraform apply -input=false tf.plan');
    expect(plan).toBeGreaterThan(0);
    expect(ask).toBeGreaterThan(plan);
    expect(apply).toBeGreaterThan(ask);
    for (const l of deploy.split('\n').filter((x) => /terraform apply/.test(x) && /-auto-approve/.test(x))) expect(l).toContain('-refresh-only');
  });

  it('never prints invoke output except the job result JSON', () => {
    expect(deploy).not.toMatch(/\bcat\b/);
    expect(deploy).toMatch(/--query 'FunctionError' --output text/);
    expect(deploy).toMatch(/Next: npm run live-check/);
  });
});

// ---------------------------------------------------------------- runs with fakes

const FAKE_AWS = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "aws $*" >>"$FAKE_LOG"
case "$*" in
  *"sts get-caller-identity"*) echo 123456789012 ;;
  *"ssm get-parameters"*"InvalidParameters"*) printf '%s\\n' "\${FAKE_MISSING:-}" ;;
  *"ssm get-parameters"*) printf '%s\\n' "\${FAKE_EXISTING:-}" ;;
  *"ssm put-parameter"*)
    name=""; value=""
    while [ $# -gt 0 ]; do
      case "$1" in --name) name="$2"; shift 2 ;; --value) value="$2"; shift 2 ;; *) shift ;; esac
    done
    f="\${value#file://}"
    [ "$f" != "$value" ] || { echo "value not via file" >&2; exit 9; }
    node -e 'console.log((require("fs").statSync(process.argv[1]).mode & 0o777).toString(8))' "$f" >"$FAKE_STORE/$(basename "$name").mode"
    cp "$f" "$FAKE_STORE/$(basename "$name")"
    ;;
  *"lambda invoke"*)
    out=""; payload=""
    while [ $# -gt 0 ]; do case "$1" in --payload) payload="$2"; shift 2 ;; *) out="$1"; shift ;; esac; done
    if [ -n "\${FAKE_FAIL_JOB:-}" ] && [[ "$payload" == *"\${FAKE_FAIL_JOB}"* ]]; then
      printf '{"errorType":"%s","errorMessage":"postgres://user:pw@host/db"}\\n' "\${FAKE_ERROR_TYPE:-JobError}" >"$out"
      echo Unhandled
    else
      printf '{"payload":%s,"added":3}\\n' "$payload" >"$out"
      echo None
    fi
    ;;
  *) ;;
esac
`;

const FAKE_TF = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "terraform $*" >>"$FAKE_LOG"
case "$*" in
  "state list") printf '%s\\n' "\${FAKE_TF_STATE:-}" ;;
  "output -raw certificate_status") printf '%s' "\${FAKE_CERT:-}" ;;
  "output -raw function_name") printf 'ssb' ;;
  "output -json dns_records_bootstrap") [ -n "\${FAKE_NO_BOOTSTRAP:-}" ] && exit 1; echo '[{"name":"_dmarc.example.dev","type":"TXT","value":"v=DMARC1; p=quarantine"}]' ;;
  "output -json dns_records") echo '[{"name":"chat.example.dev","type":"CNAME","value":"d-1.execute-api.eu-north-1.amazonaws.com"}]' ;;
  plan*) echo "Plan: 3 to add" ;;
  *) ;;
esac
`;

const FAKE_NPM = `#!/usr/bin/env bash
printf '%s\\n' "npm $* [cf=\${CLOUDFLARE_API_TOKEN:-} profile=\${AWS_PROFILE:-}]" >>"$FAKE_LOG"
`;

let dir = '';
let bin = '';
let repo = '';

function run(script: string, input: string, env: Record<string, string> = {}) {
  const log = join(dir, `log-${Math.random().toString(36).slice(2)}`);
  const store = mkdtempSync(join(dir, 'store-'));
  writeFileSync(log, '');
  const r = spawnSync('bash', [script, '--profile', 'ssb'], {
    input,
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      FAKE_LOG: log,
      FAKE_STORE: store,
      ...env,
    },
  });
  const stored: Record<string, string> = {};
  for (const f of readdirSync(store)) stored[f] = readFileSync(join(store, f), 'utf8');
  return { status: r.status, out: r.stdout + r.stderr, stdout: r.stdout, log: readFileSync(log, 'utf8'), stored };
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'deploy-scripts-'));
  bin = join(dir, 'bin');
  mkdirSync(bin);
  for (const [name, body] of [['aws', FAKE_AWS], ['terraform', FAKE_TF], ['npm', FAKE_NPM]]) {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  }
  // deploy.sh finds the repo from its own location: give it a copy with its own tfvars.
  repo = join(dir, 'repo');
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  mkdirSync(join(repo, 'infra/terraform'), { recursive: true });
  mkdirSync(join(repo, 'config'), { recursive: true });
  copyFileSync(resolve(root, 'scripts/deploy.sh'), join(repo, 'scripts/deploy.sh'));
  copyFileSync(resolve(root, 'config/tenants.prod.json'), join(repo, 'config/tenants.prod.json'));
});
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('scripts parse', () => {
  it('bash -n passes', () => {
    for (const s of ['scripts/put-secrets.sh', 'scripts/deploy.sh']) {
      expect(spawnSync('bash', ['-n', resolve(root, s)]).status, s).toBe(0);
    }
  });
});

describe('put-secrets.sh (fake aws)', () => {
  const script = resolve(root, 'scripts/put-secrets.sh');
  const KEY = 'sk-ant-api03-FAKEFAKEFAKE';
  const VOY = 'pa-FAKEVOYAGE123';
  const DB = 'postgresql://u:SECRETPW@ep-x-pooler.eu-central-1.aws.neon.tech/db?sslmode=require';
  const MAIL = 'owner@example.com';
  const SLACK = 'https://hooks.slack.com/services/T000/B000/XXXX';
  const values = [KEY, VOY, DB, MAIL, SLACK, 'SECRETPW'];
  const noLeak = (r: { out: string; log: string }) => {
    for (const v of values) {
      expect(r.out).not.toContain(v);
      expect(r.log).not.toContain(v);
    }
  };

  it('stores every value as a SecureString via a 600 file and generates the hash secret', () => {
    const r = run(script, [KEY, VOY, DB, MAIL, SLACK].join('\n') + '\n');
    expect(r.status, r.out).toBe(0);
    expect(r.stored.CHATBOT_ANTHROPIC_API_KEY).toBe(KEY);
    expect(r.stored.VOYAGE_API_KEY).toBe(VOY);
    expect(r.stored.DATABASE_URL).toBe(DB);
    expect(r.stored.DEMO_OWNER_EMAIL).toBe(MAIL);
    expect(r.stored.SLACK_WEBHOOK_PAGESTACK).toBe(SLACK);
    expect(r.stored.VISITOR_HASH_SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(r.out).not.toContain(r.stored.VISITOR_HASH_SECRET);
    for (const [k, v] of Object.entries(r.stored)) if (k.endsWith('.mode')) expect(v.trim(), k).toBe('600');
    const puts = r.log.split('\n').filter((l) => l.includes('put-parameter'));
    expect(puts).toHaveLength(6);
    for (const l of puts) {
      expect(l).toMatch(/--profile ssb --region eu-north-1 ssm put-parameter --type SecureString --name \/ssb\/[A-Z_]+ --value file:\/\/\S+ --overwrite/);
    }
    noLeak(r);
  });

  it('keeps an existing hash secret, skips an empty Slack answer and keeps values left empty', () => {
    const r = run(script, ['', VOY, DB, MAIL, ''].join('\n') + '\n', {
      FAKE_EXISTING: '/ssb/CHATBOT_ANTHROPIC_API_KEY\t/ssb/VISITOR_HASH_SECRET',
    });
    expect(r.status, r.out).toBe(0);
    expect(Object.keys(r.stored).filter((k) => !k.endsWith('.mode')).sort()).toEqual(['DATABASE_URL', 'DEMO_OWNER_EMAIL', 'VOYAGE_API_KEY']);
    expect(r.log).not.toContain('SLACK_WEBHOOK_PAGESTACK --value');
    expect(r.out).toContain('kept /ssb/VISITOR_HASH_SECRET');
    noLeak(r);
  });

  it('requires a value for a missing parameter', () => {
    const r = run(script, ['', VOY, DB, MAIL, ''].join('\n') + '\n');
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('CHATBOT_ANTHROPIC_API_KEY is required');
    expect(r.stored).toEqual({});
  });

  it.each([
    ['a non-pooled URL', [KEY, VOY, DB.replace('-pooler', ''), MAIL, ''], '-pooler'],
    ['a URL without sslmode=require', [KEY, VOY, DB.replace('?sslmode=require', ''), MAIL, ''], 'sslmode=require'],
    ['a bad email', [KEY, VOY, DB, 'owner.example.com', ''], 'email address'],
    ['a non-Slack webhook', [KEY, VOY, DB, MAIL, 'https://evil.example/services/x'], 'https://hooks.slack.com/services/'],
  ])('rejects %s before writing anything, without echoing it', (_n, input, msg) => {
    const r = run(script, input.join('\n') + '\n');
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(msg);
    expect(r.stored).toEqual({});
    for (const v of [...input.filter(Boolean), 'SECRETPW']) if (v.length > 3) expect(r.out).not.toContain(v);
  });
});

describe('deploy.sh (fake aws, terraform, npm)', () => {
  const script = () => join(repo, 'scripts/deploy.sh');
  const tfvars = (zone: string) => writeFileSync(join(repo, 'infra/terraform/terraform.tfvars'), `region = "eu-north-1"\ncloudflare_zone_id = "${zone}"\n`);
  const lines = (log: string) => log.trim().split('\n');

  it('with Cloudflare: builds, plans, asks, applies, then runs migrate and one ingest per tenant', () => {
    tfvars('zone123');
    const r = run(script(), 'y\n', { CLOUDFLARE_API_TOKEN: 'cf-token-SECRET' });
    expect(r.status, r.out).toBe(0);
    const l = lines(r.log).filter((x) => !x.startsWith('aws ') || x.includes('lambda invoke'));
    const idx = (s: string) => l.findIndex((x) => x.startsWith(s));
    const seq = ['npm ci', 'npm test', 'npm run build:widget', 'npm run build:lambda', 'terraform init', 'terraform plan -input=false -out tf.plan', 'terraform apply -input=false tf.plan', 'terraform output -raw function_name'].map(idx);
    for (const i of seq) expect(i).toBeGreaterThanOrEqual(0);
    expect([...seq].sort((a, b) => a - b)).toEqual(seq);
    const invokes = l.filter((x) => x.includes('lambda invoke'));
    expect(invokes.map((x) => x.match(/--payload (\{[^}]*\})/)?.[1])).toEqual([
      '{"job":"migrate"}',
      '{"job":"ingest","tenantId":"bike-hire"}',
      '{"job":"ingest","tenantId":"pagestack"}',
      '{"job":"ingest","tenantId":"kirihama"}',
    ]);
    for (const x of invokes) expect(x).toMatch(/--profile ssb --region eu-north-1 lambda invoke --function-name ssb /);
    expect(r.stdout).toContain('"added": 3');
    expect(r.stdout).not.toMatch(/StatusCode|ExecutedVersion/);
    expect(r.out).not.toContain('cf-token-SECRET');
    expect(r.stdout.trim().split('\n').at(-1)).toBe('Next: npm run live-check');
    expect(existsSync(join(repo, 'infra/terraform/tf.plan'))).toBe(false);
  });

  it('stops without applying when the answer is not yes', () => {
    tfvars('zone123');
    const r = run(script(), 'n\n', { CLOUDFLARE_API_TOKEN: 'x' });
    expect(r.status).toBe(0);
    expect(r.out).toContain('Not applied.');
    expect(r.log).not.toContain('terraform apply -input=false tf.plan');
    expect(r.log).not.toContain('lambda invoke');
  });

  it('stops with only the error name when a job returns a FunctionError', () => {
    tfvars('zone123');
    const r = run(script(), 'y\n', { CLOUDFLARE_API_TOKEN: 'x', FAKE_FAIL_JOB: 'migrate' });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('job migrate failed: JobError');
    expect(r.out).not.toContain('postgres://');
    expect(r.log).not.toContain('"tenantId"');
  });

  it('keeps the Cloudflare token and the AWS profile out of npm', () => {
    tfvars('zone123');
    const r = run(script(), 'y\n', { CLOUDFLARE_API_TOKEN: 'cf-token-SECRET', AWS_PROFILE: 'other' });
    expect(r.status, r.out).toBe(0);
    const npm = r.log.split('\n').filter((l) => l.startsWith('npm '));
    expect(npm).toHaveLength(4);
    for (const l of npm) expect(l).toMatch(/\[cf= profile=\]$/);
  });

  it('prints dotted Lambda error names such as Sandbox.Timedout', () => {
    tfvars('zone123');
    const r = run(script(), 'y\n', { CLOUDFLARE_API_TOKEN: 'x', FAKE_FAIL_JOB: 'bike-hire', FAKE_ERROR_TYPE: 'Sandbox.Timedout' });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('job ingest-bike-hire failed: Sandbox.Timedout');
    expect(r.out).not.toContain('postgres://');
  });

  it.each(['FAILED', 'VALIDATION_TIMED_OUT'])('without Cloudflare, certificate %s: exits non-zero with a clear message', (status) => {
    tfvars('');
    const r = run(script(), 'y\n', { FAKE_TF_STATE: 'aws_acm_certificate.api', FAKE_CERT: status });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(`certificate status is ${status}`);
    expect(r.log).not.toContain('terraform plan');
  });

  it('needs CLOUDFLARE_API_TOKEN when a zone id is set, before building', () => {
    tfvars('zone123');
    const r = run(script(), 'y\n');
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('CLOUDFLARE_API_TOKEN');
    expect(r.log).not.toContain('npm ci');
  });

  it('stops before building when a required SSM parameter is missing', () => {
    tfvars('');
    const r = run(script(), 'y\n', { FAKE_MISSING: '/ssb/DATABASE_URL' });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('put-secrets.sh');
    expect(r.log).not.toContain('npm ci');
  });

  it('without Cloudflare, first run: applies only the certificate and MAIL FROM, prints the DNS records', () => {
    tfvars('');
    const r = run(script(), 'y\n');
    expect(r.status, r.out).toBe(0);
    expect(r.log).toContain(
      'terraform plan -input=false -out tf.plan -target=aws_acm_certificate.api -target=aws_sesv2_email_identity_mail_from_attributes.domain',
    );
    expect(r.log).toContain('terraform apply -input=false tf.plan');
    expect(r.stdout).toContain('TXT\t_dmarc.example.dev\tv=DMARC1; p=quarantine');
    expect(r.stdout).not.toContain('chat.example.dev');
    expect(r.stdout).toContain('re-run');
    expect(r.log).not.toContain('lambda invoke');
  });

  it('without Cloudflare, certificate pending: prints the records again and applies nothing', () => {
    tfvars('');
    const r = run(script(), 'y\n', { FAKE_TF_STATE: 'aws_acm_certificate.api', FAKE_CERT: 'PENDING_VALIDATION' });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('PENDING_VALIDATION');
    expect(r.log).not.toContain('terraform plan');
    expect(r.log).not.toContain('lambda invoke');
  });

  it('falls back to dns_records when the state has no dns_records_bootstrap output', () => {
    tfvars('');
    const r = run(script(), 'y\n', { FAKE_TF_STATE: 'aws_acm_certificate.api', FAKE_CERT: 'PENDING_VALIDATION', FAKE_NO_BOOTSTRAP: '1' });
    expect(r.status, r.out).toBe(0);
    expect(r.stdout).toContain('CNAME\tchat.example.dev\td-1.execute-api.eu-north-1.amazonaws.com');
  });

  it('without Cloudflare, certificate issued: full apply and jobs', () => {
    tfvars('');
    const r = run(script(), 'y\n', { FAKE_TF_STATE: 'aws_acm_certificate.api', FAKE_CERT: 'ISSUED' });
    expect(r.status, r.out).toBe(0);
    expect(r.log).toMatch(/^terraform plan -input=false -out tf\.plan$/m);
    expect(r.log).toContain('{"job":"ingest","tenantId":"pagestack"}');
    expect(r.stdout).toContain('chat.example.dev');
    expect(r.stdout.trim().split('\n').at(-1)).toBe('Next: npm run live-check');
  });
});
