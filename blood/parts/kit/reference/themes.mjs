// Writes palettes.blood and themes.txt by running LNReader's own theme code, so neither is typed by hand.
// Run from the repository root after `pnpm install`: node blood/parts/kit/reference/themes.mjs
// `--many N` prints N more custom accents to stdout instead, for a wider comparison that is not kept.
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const here = import.meta.dirname;
const root = join(here, '../../../..');
const fromReactNative = createRequire(createRequire(import.meta.url).resolve('react-native/package.json'));
const normalizeColor = fromReactNative('@react-native/normalize-colors');
const fakes = {
  react: `
    export const createElement = (_type, props) => props;
    export const createContext = () => ({ Provider: 'Provider' });
    export const useContext = () => null;
    export const useEffect = () => {};
    export const useMemo = make => make();
    export const useState = init => [typeof init === 'function' ? init() : init, () => {}];
    export default { createElement };`,
  'react-native': `
    export const Appearance = { getColorScheme: () => globalThis.fake.system, addChangeListener() {} };
    export const AppState = { addEventListener() {} };
    export const Animated = { Value: class {} };
    export const Platform = { OS: 'android', Version: 35, select: x => x.android };`,
  'react-native-mmkv': `
    const get = key => [globalThis.fake.stored[key], () => {}];
    export { get as useMMKVBoolean, get as useMMKVNumber, get as useMMKVString };`,
  'react-native-paper': `export { default as overlay } from '${root}/node_modules/react-native-paper/src/styles/overlay.tsx';`,
  '@i18n/translations': `export const getString = key => key;`,
  'expo-modules-core': `
    export const requireNativeModule = () => ({ getSystemTheme: () => globalThis.fake.phone ?? null });
    export const requireOptionalNativeModule = requireNativeModule;
    export const requireNativeModulesProxy = requireNativeModule;
    export const Platform = { OS: 'android' };`,
};
const out = mkdtempSync(join(root, 'node_modules/.themes-'));
let api;
try {
  await build({
    stdin: {
      contents: `
        export { ThemeProvider } from './src/hooks/persisted/useTheme';
        export { lightThemes, darkThemes } from './src/theme/md3';`,
      resolveDir: root,
    },
    bundle: true,
    format: 'esm',
    outfile: join(out, 'themes.mjs'),
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    plugins: [
      {
        name: 'fakes',
        setup(b) {
          b.onResolve({ filter: /.*/ }, a =>
            fakes[a.path] ? { path: a.path, namespace: 'fake' } : undefined,
          );
          b.onLoad({ filter: /.*/, namespace: 'fake' }, a => ({
            contents: fakes[a.path],
            resolveDir: root,
          }));
        },
      },
    ],
  });
  globalThis.fake = { system: 'light', stored: {}, phone: undefined };
  api = await import(pathToFileURL(join(out, 'themes.mjs')));
} finally {
  rmSync(out, { recursive: true });
}

const { ThemeProvider, lightThemes, darkThemes } = api;
const names = Object.keys(lightThemes[0]).filter(k => !['name', 'isDark', 'id'].includes(k));
const computed = ['surfaceContainerLow', 'surfaceContainerHigh', 'surface2', 'overlay3', 'rippleColor', 'surfaceReader'];
// What reaches the screen: React Native reads the colour text itself.
const hex = css => normalizeColor(css).toString(16).padStart(8, '0');
const snake = s => s.replace(/[A-Z]/g, c => '_' + c.toLowerCase());

/// One line: the stored values, a colon, then every colour as rrggbbaa.
const line = (system, mode, id, black, accent) => {
  globalThis.fake.system = system;
  globalThis.fake.stored = {
    ...(mode && { THEME_MODE: mode }),
    ...(id !== undefined && { APP_THEME_ID: id }),
    ...(black && { AMOLED_BLACK: true }),
    ...(accent && { CUSTOM_ACCENT_COLOR: accent }),
  };
  const t = ThemeProvider({}).value;
  return `${system} ${mode ?? '-'} ${id ?? '-'} ${black ? 1 : 0} ${accent ?? '-'} : ${t.id} ${names.concat(computed).map(n => hex(t[n])).join(' ')}`;
};
// A fixed generator: the same accents every run.
let seed = 20261230;
const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
const anyColor = () => '#' + (next() >>> 8).toString(16).padStart(6, '0');

const many = process.argv.indexOf('--many');
if (many > 0) {
  for (let i = 0; i < Number(process.argv[many + 1]); i++) {
    console.log(line(i % 2 ? 'dark' : 'light', 'system', 100 + (i % 9), i % 4 === 3, anyColor()));
  }
} else {
  const lines = [];
  for (const mode of ['light', 'dark']) {
    for (let id = 100; id < 110; id++) for (const black of [false, true]) lines.push(line('light', mode, id, black));
    // Ids saved by older versions, and ids no version ever used.
    for (let id = 0; id < 24; id++) lines.push(line('light', mode, id, false));
    for (const id of [-2, 99, 110, undefined]) lines.push(line('light', mode, id, false));
    for (const accent of ['#fff', '#000', '#F0a', '#0057CE', '#0057ce80', '#808080', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff', 'red', '#12', '#12345', '#1234567', '#gggggg', '0057CE'])
      lines.push(line('light', mode, 100, false, accent));
    for (let i = 0; i < 24; i++) lines.push(line('light', mode, 100 + (i % 10), i % 3 === 0, anyColor()));
    lines.push(line('dark', mode, 103, false), line('light', mode, 109, true, '#0057CE'));
  }
  for (const system of ['light', 'dark']) for (const mode of [undefined, 'system']) lines.push(line(system, mode, 104, true));
  // Colours standing in for a phone's own: what LNReader makes of them is what is compared.
  const own = names.filter(n => !/^(error|onError|errorContainer|onErrorContainer|shadow|scrim|surfaceDisabled|onSurfaceDisabled|backdrop)$/.test(n));
  const phones = [];
  for (let i = 0; i < 3; i++) {
    const pick = () => Object.fromEntries(own.map(n => [n, anyColor().toUpperCase()]));
    const phone = { light: pick(), dark: pick() };
    for (const mode of ['light', 'dark']) {
      phones.push(`phone ${i} ${mode} ${own.map(n => phone[mode][n]).join(' ')}`);
      for (const accent of [undefined, '#0057CE']) {
        const { system } = fake;
        fake.phone = phone;
        lines.push(line(system, mode, -1, i === 2, accent) + ` : ${i}`);
        fake.phone = undefined;
      }
    }
  }
  // Without the phone's colours LNReader falls back to its own blue.
  for (const mode of ['light', 'dark']) lines.push(line('light', mode, -1, false));
  writeFileSync(join(here, 'themes.txt'), `# ${names.concat(computed).map(snake).join(' ')}\n${phones.concat(lines).join('\n')}\n`);

  const fields = names.map(snake);
  const themeKey = ['default', 'midnight_dusk', 'teal_turquoise', 'yotsuba', 'lavender', 'strawberry', 'tako', 'catppuccin', 'yinyang', 'e_paper'];
  let src = `/// Written by reference/themes.mjs from LNReader's src/theme/md3. Do not edit.\nnamespace kit\n\n`;
  src += `/// The colours a theme names itself, in LNReader's order. The rest are worked out from them.\n@derive(Copy, Eq, Show)\npub struct Palette {\n${fields.map(f => `    pub ${f}: Rgba`).join('\n')}\n}\n\n`;
  src += `/// How many colours a \`Palette\` holds.\npub const PALETTE_LEN: u64 = ${fields.length}\n\n`;
  src += `pub fn Palette.list(p: Palette) -> [Rgba; ${fields.length}] {\n    [\n${fields.map(f => `        p.${f}`).join(',\n')},\n    ]\n}\n\n`;
  src += `/// The palette stored at \`100 + index\` in LNReader; an index past the end gives the first.\npub fn built_in(index: u64, dark: bool) -> Palette {\n    match (index, dark) {\n`;
  themeKey.forEach((key, i) => {
    src += `        (${i}, false) => ${key}_light()\n        (${i}, true) => ${key}_dark()\n`;
  });
  src += `        (_, false) => default_light()\n        (_, true) => default_dark()\n    }\n}\n`;
  themeKey.forEach((key, i) => {
    for (const [mode, list] of [['light', lightThemes], ['dark', darkThemes]]) {
      src += `\npriv fn ${key}_${mode}() -> Palette {\n    Palette {\n${names.map((n, j) => `        ${fields[j]}: Rgba.of(0x${hex(list[i][n])})`).join('\n')}\n    }\n}\n`;
    }
  });
  writeFileSync(join(here, '../palettes.blood'), src);
}
