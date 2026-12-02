import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function buildWidget(): Promise<string> {
  const outfile = resolve(root, 'dist/widget.js');
  await build({
    entryPoints: [resolve(root, 'widget/src/widget.ts')],
    outfile,
    bundle: true,
    format: 'iife',
    minify: true,
    target: 'es2019',
    sourcemap: false,
    legalComments: 'none',
  });
  return outfile;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildWidget().then((f) => console.log(`built ${f}`));
}
