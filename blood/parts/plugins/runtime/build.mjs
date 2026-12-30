// Bundles the plugin runtime: node blood/parts/plugins/runtime/build.mjs [--check]
// The packages are those of LNReader's own node_modules, so run `pnpm install` first. The result is kept in the
// repository because building the app needs neither Node nor pnpm; --check fails when it is out of date.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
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
};

const { outputFiles } = await build({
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
        b.onResolve({ filter: /.*/ }, a => {
          // Expo's package says this file does nothing by itself, but it sets the global ReadableStream.
          if (a.path === 'expo/virtual/streams') {
            return { path: require.resolve(a.path), sideEffects: true };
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

const made = outputFiles[0].text;
if (process.argv.includes('--check')) {
  if (readFileSync(out, 'utf8') !== made) {
    process.stderr.write(
      'plugins_runtime.txt is out of date; run node blood/parts/plugins/runtime/build.mjs\n',
    );
    process.exit(1);
  }
} else {
  writeFileSync(out, made);
}
process.stdout.write(`${made.length} characters\n`);
