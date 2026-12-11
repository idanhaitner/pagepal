import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, copyFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'dist-lambda');

/**
 * Build `dist-lambda/lambda.zip`: index.mjs + schema.sql + config/tenants.prod.json + dist/widget.js + demo-sites (no NOTES.md).
 * `tenantsFile` (a client copy, `--tenants clients/<id>/tenants.json`) is bundled as config/tenants.prod.json instead.
 */
export async function buildLambda(tenantsFile = resolve(root, 'config/tenants.prod.json')): Promise<string> {
  const widget = resolve(root, 'dist/widget.js');
  if (!existsSync(widget)) {
    execFileSync('npm', ['run', '--silent', 'build:widget'], { cwd: root, stdio: 'inherit' });
    if (!existsSync(widget)) throw new Error('dist/widget.js missing: run `npm run build:widget`');
  }
  const stage = join(outDir, 'bundle');
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });

  await build({
    entryPoints: [resolve(root, 'src/lambda/handler.ts')],
    outfile: join(stage, 'index.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['@aws-sdk/*'],
    minify: false,
    sourcemap: false,
    legalComments: 'none',
    banner: { js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);" },
  });

  copyFileSync(resolve(root, 'src/db/schema.sql'), join(stage, 'schema.sql'));
  mkdirSync(join(stage, 'config'));
  copyFileSync(tenantsFile, join(stage, 'config/tenants.prod.json'));
  mkdirSync(join(stage, 'dist'));
  copyFileSync(widget, join(stage, 'dist/widget.js'));
  cpSync(resolve(root, 'demo-sites'), join(stage, 'demo-sites'), {
    recursive: true,
    filter: (src) => !/[\\/]NOTES\.md$/.test(src) && !/\.DS_Store$/.test(src),
  });

  const zip = join(outDir, 'lambda.zip');
  execFileSync('zip', ['-qr', zip, ...readdirSync(stage)], { cwd: stage });
  return zip;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--tenants');
  if (i !== -1 && !process.argv[i + 1]) throw new Error('--tenants needs a path');
  buildLambda(i === -1 ? undefined : resolve(process.argv[i + 1])).then((f) => console.log(`built ${f} (${(statSync(f).size / 1024).toFixed(0)} KB)`));
}
