import { build, transform, type Plugin } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The widget keeps its CSS in a template literal (`const CSS = `...`;`) so tests can import widget.ts as-is.
 * At build time, minify that literal with esbuild's CSS minifier. The literal must have no `${}` interpolation.
 */
const minifyWidgetCss: Plugin = {
  name: 'minify-widget-css',
  setup(b) {
    b.onLoad({ filter: /widget[\\/]src[\\/]widget\.ts$/ }, async (args) => {
      const src = await readFile(args.path, 'utf8');
      const m = /const CSS = `([^`]*)`;/.exec(src);
      if (!m || m[1]!.includes('${')) throw new Error('widget CSS literal not found or interpolated');
      const css = (await transform(m[1]!, { loader: 'css', minify: true })).code.trim();
      return { contents: src.replace(m[0], `const CSS = ${JSON.stringify(css)};`), loader: 'ts' };
    });
  },
};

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
    charset: 'utf8',
    plugins: [minifyWidgetCss],
  });
  return outfile;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildWidget().then((f) => console.log(`built ${f}`));
}
