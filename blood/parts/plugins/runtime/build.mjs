// Bundles the plugin runtime: node blood/parts/plugins/runtime/build.mjs [--check]
// The packages are those of LNReader's own node_modules, so run `pnpm install` first. The result is kept in the
// repository, with the packages' licences beside it, because building the app needs neither Node nor pnpm;
// --check fails when either is out of date.
import { transformSync } from '@babel/core';
import { build } from 'esbuild';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const out = join(here, '../shell/assets/plugins_runtime.txt');
const require = createRequire(import.meta.url);

/** LNReader's own modules, except the few that need React Native. */
const ours = {
  'react-native-mmkv': 'stand_ins/mmkv.js',
  '@hooks/persisted/useUserAgent': 'stand_ins/unused.js',
  '@modules/native-file': 'stand_ins/unused.js',
  './challengeVerification': 'stand_ins/unused.js',
  './NativeFileReaderModule': 'stand_ins/file_reader.js',
  '../../../featureflags/ReactNativeFeatureFlags': 'stand_ins/feature_flags.js',
};

const { outputFiles, metafile, warnings } = await build({
  metafile: true,
  entryPoints: [join(here, 'main.js')],
  bundle: true,
  write: false,
  format: 'iife',
  minify: true,
  legalComments: 'none',
  charset: 'utf8',
  target: 'es2023',
  platform: 'browser',
  mainFields: ['react-native', 'browser', 'module', 'main'],
  conditions: ['react-native', 'browser'],
  define: { 'process.env.NODE_ENV': '"production"' },
  tsconfigRaw: '{}',
  plugins: [
    {
      name: 'lnreader',
      setup(b) {
        // React Native's files are written in Flow.
        b.onLoad({ filter: /node_modules\/react-native\/.*\.js$/ }, a => {
          const { code } = transformSync(readFileSync(a.path, 'utf8'), {
            filename: a.path,
            configFile: false,
            babelrc: false,
            plugins: [
              'babel-plugin-syntax-hermes-parser',
              '@babel/plugin-transform-flow-strip-types',
            ],
          });
          return { contents: code, loader: 'js' };
        });
        b.onResolve({ filter: /.*/ }, a => {
          // Expo's package says this file does nothing by itself, but it sets the global ReadableStream.
          if (a.path === 'expo/virtual/streams') {
            return { path: require.resolve(a.path), sideEffects: true };
          }
          // The package keeps these to itself, but its set-up makes them global.
          if (a.path.startsWith('react-native/src/private/')) {
            return { path: join(root, 'node_modules', `${a.path}.js`) };
          }
          if (ours[a.path]) return { path: join(here, ours[a.path]) };
          const own = a.path.match(/^@plugins\/(.*)$/);
          if (own) {
            return b.resolve(join(root, 'src/plugins', own[1]), {
              kind: a.kind,
              resolveDir: root,
            });
          }
          // Node's own names stand for the npm packages, as Metro has it.
          if (['punycode', 'buffer', 'string_decoder'].includes(a.path)) {
            return { path: require.resolve(`${a.path}/`) };
          }
        });
      },
    },
  ],
});

// A name a package does not have is only a warning to the bundler, but breaks the plugin that meets it.
if (warnings.length) process.exit(1);

const made = outputFiles[0].text;

/** The licence of every package in the bundle, by name. */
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
    const at = resolve(folder);
    const { name, version, license } = JSON.parse(
      readFileSync(join(at, 'package.json'), 'utf8'),
    );
    const file = readdirSync(at).find(f => /^(licen[cs]e|copying)/i.test(f));
    const text = file
      ? readFileSync(join(at, file), 'utf8').replace(/\r/g, '').trim()
      : 'The package has no licence file of its own.';
    return `${name} ${version} (${license})\n\n${text}\n`;
  });
  return `The packages in shell/assets/plugins_runtime.txt, written by runtime/build.mjs.\n\n${all.sort().join('\n----\n\n')}`;
};

for (const [file, now] of [
  [out, made],
  [join(here, 'LICENCES.txt'), licences()],
]) {
  if (!process.argv.includes('--check')) {
    writeFileSync(file, now);
  } else if (!existsSync(file) || readFileSync(file, 'utf8') !== now) {
    process.stderr.write(
      `${file} is out of date; run node blood/parts/plugins/runtime/build.mjs\n`,
    );
    process.exit(1);
  }
}
process.stdout.write(`${made.length} characters\n`);
