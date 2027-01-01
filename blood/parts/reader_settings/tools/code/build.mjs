// Bundles the code editor's tools: node blood/parts/reader_settings/tools/code/build.mjs [--check]
// The packages are those of LNReader's own node_modules, so run `pnpm install` first. The result is kept in the
// repository with the packages' licences beside it, because building the app needs neither Node nor pnpm;
// --check fails when either is out of date.
import { build } from 'esbuild';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const here = import.meta.dirname;
const root = resolve(here, '../../../../..');
const out = join(here, '../../shell/assets/code_tools.txt');

const { outputFiles, metafile, warnings } = await build({
  metafile: true,
  entryPoints: [join(here, 'worker.js')],
  absWorkingDir: root,
  bundle: true,
  write: false,
  format: 'iife',
  minify: true,
  legalComments: 'none',
  target: 'chrome80',
  platform: 'browser',
  // A worker has no document, which one package would use in a page.
  conditions: ['worker'],
  define: { __dirname: '""', __filename: '""' },
  tsconfigRaw: '{}',
  plugins: [
    {
      name: 'node',
      // The parser's own loader asks for these but never uses them: its program is inside the file.
      setup(b) {
        b.onResolve({ filter: /^(fs|path)$/ }, () => ({
          path: 'none',
          namespace: 'none',
        }));
        b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({
          contents: 'export const dirname = () => "", normalize = x => x;',
        }));
      },
    },
  ],
});
if (warnings.length) process.exit(1);

const licences = () => {
  const folders = new Set();
  for (const file of Object.keys(metafile.inputs)) {
    const at = file.lastIndexOf('node_modules/');
    if (at < 0) continue;
    const parts = file.slice(at + 13).split('/');
    folders.add(
      file.slice(0, at + 13) +
        parts.slice(0, parts[0].startsWith('@') ? 2 : 1).join('/'),
    );
  }
  const all = [...folders].map(folder => {
    const at = join(root, folder);
    const { name, version, license } = JSON.parse(
      readFileSync(join(at, 'package.json'), 'utf8'),
    );
    const file = readdirSync(at).find(f => /^(licen[cs]e|copying)/i.test(f));
    const text = file
      ? readFileSync(join(at, file), 'utf8').replace(/\r/g, '').trim()
      : 'The package has no licence file of its own.';
    return `${name} ${version} (${license})\n\n${text}\n`;
  });
  return `The packages in shell/assets/code_tools.txt, written by tools/code/build.mjs.\n\n${all.sort().join('\n----\n\n')}`;
};

const made = outputFiles[0].text;
for (const [file, now] of [
  [out, made],
  [join(here, 'LICENCES.txt'), licences()],
]) {
  if (!process.argv.includes('--check')) {
    writeFileSync(file, now);
  } else if (!existsSync(file) || readFileSync(file, 'utf8') !== now) {
    process.stderr.write(
      `${file} is out of date; run node blood/parts/reader_settings/tools/code/build.mjs\n`,
    );
    process.exit(1);
  }
}
process.stdout.write(`${made.length} characters\n`);
