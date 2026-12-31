// Records the pages and scripts that LNReader itself builds, with what it built them from:
//   node blood/parts/reader/tools/record_page.mjs > blood/parts/reader/fixtures/pages.jsonl
// Run it from the repository's root after `pnpm install`.
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = join(import.meta.dirname, '../../../..');
const english = JSON.parse(
  readFileSync(join(root, 'src/i18n/languages/en/strings.json'), 'utf8'),
);
globalThis.english = english;
const fakes = {
  '@i18n/translations': `
    import { I18n } from 'i18n-js';
    const i18n = new I18n({ en: globalThis.english });
    i18n.locale = 'en';
    export const getString = (key, options) => i18n.t(key, options);`,
  '@utils/mmkv/mmkv': 'export const getMMKVObject = () => undefined;',
  'react-native-mmkv': 'export const useMMKVObject = () => [];',
  '@screens/library/constants/constants':
    'export const DisplayModes = {}, LibrarySortOrder = {}, resolveLibraryFilters = 0;',
};

// The page's template and one script live inside a component, so they are cut out of its source.
const component = readFileSync(
  join(root, 'src/screens/reader/components/WebViewReader.tsx'),
  'utf8',
);
const template = /inlineReaderAssets\((`\s*<!DOCTYPE[^]*?`)\),\n {4}};/.exec(
  component,
)[1];
const adjacent = /const buildAdjacentChapterScript = [^]*?\n`;/.exec(
  component,
)[0];

const out = mkdtempSync(join(root, 'node_modules/.pages-'));
let original;
try {
  await build({
    stdin: {
      resolveDir: root,
      loader: 'ts',
      contents: `
        import color from 'color';
        import { getString } from '@i18n/translations';
        import { buildCustomJSScript, serializeForScript } from './src/screens/reader/utils/readerShell';
        export { buildChapterPayload, buildSetChapterScript } from './src/screens/reader/utils/readerShell';
        export * from './src/utils/customCode';
        export { sanitizeChapterText } from './src/screens/reader/utils/sanitizeChapterText';
        export { mergeChapterReaderSettings, initialChapterGeneralSettings } from './src/hooks/persisted/useSettings';
        export { lightThemes, darkThemes } from './src/theme/md3';
        export { default as color } from 'color';
        const assetsUriPrefix = 'file:///android_asset';
        const __DEV__ = false;
        type ChapterInfo = any;
        export ${adjacent}
        export const page = (shell, PLUGIN_STORAGE, STATUS_BAR_HEIGHT) => {
          const { payload, plugin: shellPlugin, theme: shellTheme, readerSettings: initialReaderSettings, generalSettings: chapterGeneralSettings } = shell;
          const isNextChapterScreenVisible = payload.nextChapterScreenVisible;
          const pluginDir = \`file://\${PLUGIN_STORAGE}/\${shellPlugin?.id}\`;
          return ${template};
        };`,
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: join(out, 'original.mjs'),
    tsconfig: join(root, 'tsconfig.json'),
    external: ['sanitize-html'],
    logLevel: 'error',
    plugins: [
      {
        name: 'fakes',
        setup(b) {
          for (const [name, contents] of Object.entries(fakes)) {
            const filter = new RegExp(`^${name}$`);
            b.onResolve({ filter }, () => ({ path: name, namespace: 'fake' }));
          }
          b.onLoad({ filter: /.*/, namespace: 'fake' }, ({ path }) => ({
            contents: fakes[path],
            resolveDir: root,
          }));
        },
      },
    ],
  });
  original = await import(pathToFileURL(join(out, 'original.mjs')));
} finally {
  rmSync(out, { recursive: true });
}

const novel = {
  id: 7,
  path: '/novel/lantern',
  pluginId: 'made-up',
  name: "The Lantern's Road",
  cover: 'https://example.org/c.jpg',
  summary: 'A "short" one </script> & more\nline two',
  author: null,
  artist: null,
  status: 'Ongoing',
  genres: 'Fantasy,Drama',
  inLibrary: true,
  isLocal: false,
  totalPages: 3,
  chaptersDownloaded: 1,
  chaptersUnread: 4,
  totalChapters: 12,
  lastReadAt: null,
  lastUpdatedAt: '2026-01-02 03:04:05',
  fetchInterval: null,
  nextUpdate: null,
};
const chapter = {
  id: 41,
  novelId: 7,
  path: '/novel/lantern/1',
  name: ' Chapter 1 — <The> Gate & "Bridge" ',
  releaseTime: null,
  bookmark: false,
  unread: true,
  readTime: null,
  isDownloaded: false,
  updatedTime: null,
  chapterNumber: 1.5,
  page: '1',
  position: 0,
  progress: null,
  scanlator: null,
  timeSpent: 0,
};
const next = {
  ...chapter,
  id: 42,
  name: "Chapter 2: It's $& open",
  position: 1,
  progress: 12,
};
const plugin = { id: 'made-up', site: 'https://example.org/', lang: 'English' };
const text =
  '<h1>The Gate</h1><p>He said &ldquo;no&rdquo; and left. An advert. AN ADVERT!</p><p>Price: $1</p><script>x</script>';
const general = original.initialChapterGeneralSettings;
const snippets = {
  codeSnippetsCSS: [
    { name: 'Wide', code: 'p { margin: 0 2em }', lang: 'css', active: true },
    { name: 'Off', code: 'p { color: red }', lang: 'css', active: false },
    {
      name: 'Big first',
      code: 'p::first-letter {\n  font-size: 2em;\n}',
      lang: 'css',
      active: true,
    },
  ],
  codeSnippetsJS: [
    {
      name: 'Say "hi"',
      code: "html = html.replace(/no/g, '$&!');",
      lang: 'js',
      active: true,
    },
    { name: 'Off', code: 'throw 1', lang: 'js', active: false },
    {
      name: 'Title',
      code: 'document.title = chapterName;',
      lang: 'js',
      active: true,
    },
  ],
};

const cases = [
  {},
  {
    stored: {
      general: {
        ...general,
        pageReader: true,
        pageReaderDisableAnimation: true,
      },
    },
    turned: true,
    battery: 0.87,
    bar: 48.76190185546875,
  },
  // Saved by a version that lacked the newer settings.
  {
    stored: {
      general: {
        pageReader: false,
        useVolumeButtons: true,
        autoScrollInterval: 2.5,
      },
      reader: {
        theme: '#FFFFFF',
        textColor: '#000000',
        textSize: 18,
        tts: { rate: 1.5, engine: { name: 'x' } },
      },
    },
    theme: ['dark', 109],
  },
  {
    stored: {
      reader: {
        ...original.mergeChapterReaderSettings(),
        ...snippets,
        fontFamily: 'lora',
        lineHeight: 1.75,
        removeText: ['An advert. ', ''],
        replaceText: { left: 'stayed', '': 'never' },
      },
    },
    theme: ['light', 104],
  },
  {
    stored: {
      reader: {
        ...original.mergeChapterReaderSettings(),
        textAlign: 'justify',
        removeText: null,
        tts: null,
        codeSnippetsCSS: [],
      },
    },
    plugin: { ...plugin, lang: 'Arabic' },
    theme: ['dark', 100],
    black: true,
    chapter: {
      ...chapter,
      name: 'الفصل الأول',
      isDownloaded: true,
      progress: 55,
    },
  },
  { text: '<script>only</script>', theme: ['light', 108] },
  { plugin: null, theme: ['dark', 106], text: '   ' },
  {
    stored: {
      reader: {
        ...original.mergeChapterReaderSettings(),
        removeText: ['/an advert\\W/gi', '/(/', '/a/x', '/'],
        replaceText: {
          '/said (.)no/': 'said $1yes',
          'Price: $1': 'Free',
          'a/b': 'c',
        },
      },
    },
  },
];

for (const c of cases) {
  const {
    stored = {},
    turned = false,
    battery = 0,
    bar = 24,
    black = false,
  } = c;
  const own = {
    chapter: c.chapter ?? chapter,
    plugin: c.plugin === undefined ? plugin : c.plugin,
  };
  const [mode, id] = c.theme ?? ['light', 100];
  const theme = { ...original[`${mode}Themes`].find(t => t.id === id) };
  if (black) theme.background = theme.surface = '#000000';
  theme.rippleColor = original.color(theme.primary).alpha(0.12).toString();
  const reader = original.mergeChapterReaderSettings(stored.reader);
  const ways = { ...general, ...stored.general };
  const [customCSS, customJS] = [
    original.composeCSS(reader.codeSnippetsCSS),
    original.composeJS(reader.codeSnippetsJS),
  ];
  const cleaned = original.sanitizeChapterText(
    own.plugin?.id ?? 'gone',
    novel.name,
    own.chapter.name,
    c.text ?? text,
  );
  const warn = console.warn;
  console.warn = () => {};
  const html = original.applyTextModifications(
    cleaned,
    reader.removeText,
    reader.replaceText,
  );
  console.warn = warn;
  const payload = original.buildChapterPayload({
    chapter: own.chapter,
    novel,
    html,
    nextChapterScreenVisible: turned,
  });
  const rtl = own.plugin?.lang === 'Arabic' || own.plugin?.lang === 'Hebrew';
  process.stdout.write(
    `${JSON.stringify({
      general: stored.general ? JSON.stringify(stored.general) : '',
      reader: stored.reader ? JSON.stringify(stored.reader) : '',
      mode,
      theme: id,
      black,
      rtl,
      turned,
      battery,
      bar,
      novel,
      chapter: own.chapter,
      plugin: own.plugin?.id ?? null,
      text: c.text ?? text,
      cleaned,
      html,
      page: original.page(
        {
          payload,
          plugin: own.plugin ?? undefined,
          theme,
          readerDir: rtl ? 'rtl' : 'ltr',
          customJS,
          customCSS,
          readerSettings: reader,
          generalSettings: ways,
          batteryLevel: battery,
        },
        '/files/Plugins',
        bar,
      ),
      swap: original.buildSetChapterScript(payload),
      last: original.buildAdjacentChapterScript(
        own.chapter.name,
        undefined,
        chapter,
      ),
      middle: original.buildAdjacentChapterScript(
        own.chapter.name,
        next,
        undefined,
      ),
    })}\n`,
  );
}
