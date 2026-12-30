#!/usr/bin/env node
/**
 * Execute real LNReader 40443a6c TypeScript modules (via @babel/core)
 * and emit JSON outputs keyed by exact parity-inventory row id.
 *
 * No hand-typed expected values: every value below is returned directly
 * by LNReader's own source module running on deterministic synthetic inputs.
 */
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

// Fix timezone to UTC so relative/calendar date outputs are deterministic across machines.
process.env.TZ = 'UTC';

const REPO_ROOT = path.resolve(__dirname, '../..');
const FIXTURE_PAGES = path.join(__dirname, 'fixture_pages');

const moduleCache = new Map();

function loadTsModule(relPath, opts = {}) {
  const fullPath = path.join(REPO_ROOT, relPath);
  const cache = opts.cache || moduleCache;
  if (cache.has(fullPath)) return cache.get(fullPath).exports;
  const src = fs.readFileSync(fullPath, 'utf8');
  const { code } = babel.transformSync(src, {
    filename: fullPath,
    presets: [
      ['@babel/preset-env', { targets: { node: 'current' }, modules: 'commonjs' }],
      '@babel/preset-typescript',
    ],
  });
  const mod = { exports: {} };
  cache.set(fullPath, mod);

  const customRequire = id => {
    if (id === 'expo-localization') {
      return { getLocales: () => [{ languageTag: opts.locale || 'en' }] };
    }
    if (
      id === '@database/queries/NovelQueries' ||
      id.endsWith('/database/queries/NovelQueries')
    ) {
      return {
        getNovelByPathPrefix: (novelPath, pluginId) =>
          (opts.savedNovels || []).find(
            n =>
              n.pluginId === pluginId &&
              (n.path === novelPath || n.path.startsWith(`${novelPath}/`)),
          ),
      };
    }
    if (id === '@utils/mmkv/mmkv' || id.endsWith('/utils/mmkv/mmkv')) {
      return {
        MMKVStorage: {
          getString: key => (key === 'APP_LOCALE' ? opts.locale || 'en' : undefined),
          set: () => {},
        },
        getMMKVObject: key =>
          key === 'INSTALLED_PLUGINS' ? opts.installedPlugins : undefined,
      };
    }
    if (id === '@utils/showToast' || id.endsWith('/utils/showToast')) {
      return { showToast: () => {} };
    }
    if (id === '@i18n/translations' || id.endsWith('/i18n/translations')) {
      return loadTsModule('src/i18n/translations.ts', opts);
    }
    if (id.startsWith('./languages/') && id.endsWith('.json')) {
      return JSON.parse(fs.readFileSync(path.join(path.dirname(fullPath), id), 'utf8'));
    }
    if (id === '@utils/compareStrings' || id.endsWith('/utils/compareStrings')) {
      return loadTsModule('src/utils/compareStrings.ts', opts);
    }
    if (id === '@screens/novel/utils/genres' || id.endsWith('/novel/utils/genres')) {
      return loadTsModule('src/screens/novel/utils/genres.ts', opts);
    }
    if (id === '@utils/constants/languages' || id.endsWith('/constants/languages')) {
      return loadTsModule('src/utils/constants/languages.ts', opts);
    }
    if (id === '@plugins/types' || id.endsWith('/plugins/types') || (id === '../types' && fullPath.includes('/plugins/'))) {
      return loadTsModule('src/plugins/types/index.ts', opts);
    }
    if (id === '@utils/compareVersion' || id.endsWith('/utils/compareVersion')) {
      return loadTsModule('src/utils/compareVersion.ts', opts);
    }
    if (id === '@plugins/helpers/isAbsoluteUrl' || id === './helpers/isAbsoluteUrl') {
      return loadTsModule('src/plugins/helpers/isAbsoluteUrl.ts', opts);
    }
    if (id === '@plugins/helpers/pluginError' || id === './helpers/pluginError') {
      return loadTsModule('src/plugins/helpers/pluginError.ts', opts);
    }
    if (id === './helpers/constants') {
      return loadTsModule('src/plugins/helpers/constants.ts', opts);
    }
    if (id === './types/filterTypes') {
      return loadTsModule('src/plugins/types/filterTypes.ts', opts);
    }
    if (id === './types') {
      return loadTsModule('src/plugins/types/index.ts', opts);
    }
    if (id === './helpers/storage') {
      return { store: {}, Storage: class {}, LocalStorage: class {}, SessionStorage: class {} };
    }
    if (id === './helpers/fetch') {
      return { downloadFile: () => {}, fetchApi: () => {}, fetchProto: () => {}, fetchText: () => {} };
    }
    if (id === './helpers/hiddenWebview') {
      return { fetchViaWebviewForSite: () => {} };
    }
    if (id === './constants') {
      return { INSTALLED_PLUGINS_KEY: 'INSTALLED_PLUGINS' };
    }
    if (
      id.includes('/database/') ||
      id.includes('/hooks/persisted/useUserAgent') ||
      id.includes('/utils/Storages')
    ) {
      return {};
    }
    if (id === '@utils/parseChapterNumber' || id.endsWith('/utils/parseChapterNumber')) {
      return loadTsModule('src/utils/parseChapterNumber.ts', opts);
    }
    if (id === '@plugins/helpers/isAbsoluteUrl' || id.endsWith('/plugins/helpers/isAbsoluteUrl') || id === './helpers/isAbsoluteUrl') {
      return loadTsModule('src/plugins/helpers/isAbsoluteUrl.ts', opts);
    }
    if (id === '@plugins/helpers/pluginError' || id.endsWith('/plugins/helpers/pluginError') || id === './pluginError' || id === './helpers/pluginError') {
      return loadTsModule('src/plugins/helpers/pluginError.ts', opts);
    }
    if (id === './helpers/constants' && fullPath.includes('/plugins/')) {
      return loadTsModule('src/plugins/helpers/constants.ts', opts);
    }
    if (id === './types/filterTypes' && fullPath.includes('/plugins/')) {
      return loadTsModule('src/plugins/types/filterTypes.ts', opts);
    }
    if (id === './types' && fullPath.includes('/plugins/')) {
      return loadTsModule('src/plugins/types/index.ts', opts);
    }
    if (id === '@screens/GenreStatsScreen/taxonomy' || id.endsWith('/GenreStatsScreen/taxonomy') || id === './taxonomy') {
      return loadTsModule('src/screens/GenreStatsScreen/taxonomy.ts', opts);
    }
    if (id === '@utils/Storages' || id.endsWith('/utils/Storages')) {
      return { PLUGIN_STORAGE: 'file:///plugins' };
    }
    if (id === '@hooks/persisted/useSettings' || id.endsWith('/persisted/useSettings')) {
      return {
        APP_LOCK_ON_LAUNCH_ONLY: -1,
        getSiteCheckPromptEnabled: () =>
          opts.siteCheckPromptEnabled !== undefined ? opts.siteCheckPromptEnabled : true,
      };
    }
    if (id === '@hooks/persisted' || id.endsWith('/hooks/persisted')) {
      return { useTheme: () => ({}) };
    }
    if (id === '@utils/deviceAuth' || id.endsWith('/utils/deviceAuth')) {
      return {};
    }
    if (id === '@components' || id.endsWith('/src/components') || id === './..' || id === '..') {
      return {};
    }
    if (id === 'react-native') {
      return {
        AppState: { currentState: opts.appState || 'active', addEventListener: () => ({ remove: () => {} }) },
        Appearance: { getColorScheme: () => 'light', addChangeListener: () => ({ remove: () => {} }) },
        BackHandler: { addEventListener: () => ({ remove: () => {} }) },
        Image: {},
        Modal: {},
        StyleSheet: { create: s => s },
        Text: {},
        View: {},
      };
    }
    if (id === 'react-native-mmkv' && opts.mmkvStore) {
      return {
        createMMKV: () => opts.mmkvStore,
        useMMKVObject: () => [undefined, () => {}],
        useMMKVBoolean: () => [undefined, () => {}],
        useMMKVNumber: () => [undefined, () => {}],
        useMMKVString: () => [undefined, () => {}],
      };
    }
    if (id === '@modules/nitro-chapter-list' || id.endsWith('/nitro-chapter-list')) {
      return {};
    }
    if (id === '@modules/nitro-epub' || id.endsWith('/nitro-epub')) {
      return { epub: {} };
    }
    if (id === '@plugins/pluginManager' || id.endsWith('/plugins/pluginManager')) {
      return {
        INSTALLED_PLUGINS_KEY: 'INSTALLED_PLUGINS',
        LOCAL_PLUGIN_ID: 'local',
        getPlugin: pluginId => (opts.pluginsMap ? opts.pluginsMap[pluginId] : undefined),
        reloadInstalledPlugins: async () => [],
      };
    }
    // Pure helpers inside modules that also import native/Expo/DB packages not run here:
    if (
      id === 'expo-file-system' ||
      id === 'expo-file-system/legacy' ||
      id === '@modules/native-file' ||
      id.endsWith('/modules/native-file') ||
      id === '@plugins/helpers/fetch' ||
      id.endsWith('/plugins/helpers/fetch') ||
      id === '@database/types' ||
      id === '@database/db' ||
      id === '@database/queries/NovelQueries' ||
      id === '@database/queries/ChapterQueries' ||
      id === '@database/queryStrings/triggers' ||
      id === '@services/plugin/fetch' ||
      id.includes('/database/') ||
      id.includes('/store-helper/contracts') ||
      id.endsWith('/plugin/fetch')
    ) {
      return {};
    }
    if (id === '@theme/dynamic' || id.endsWith('/theme/dynamic') || id === './dynamic') {
      return {
        DYNAMIC_THEME_ID: -1,
        isDynamicThemeAvailable: false,
        getSystemDynamicTheme: () => ({}),
        toDynamicThemeColors: () => ({}),
      };
    }
    if (id.startsWith('./') && fullPath.includes('/src/theme/')) {
      const rel = path.relative(REPO_ROOT, path.resolve(path.dirname(fullPath), id));
      for (const candidate of [rel + '.ts', rel + '/index.ts']) {
        if (fs.existsSync(path.join(REPO_ROOT, candidate))) {
          return loadTsModule(candidate, opts);
        }
      }
    }
    return require(id);
  };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
  fn(mod.exports, customRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

const dayjsLib = require('dayjs');

function loadLocaleModules(locale) {
  // Reset the shared dayjs singleton before each locale so locales without
  // dayjs data (af, as, or) do not inherit the previous locale's weekday names.
  dayjsLib.locale('en');
  const cache = new Map();
  const opts = { cache, locale };
  return {
    backupResult: loadTsModule('src/services/backup/backupResult.ts', opts),
    dateFormat: loadTsModule('src/utils/dateFormat.ts', opts),
    translateEnum: loadTsModule('src/utils/translateEnum.ts', opts),
    pluginsTypes: loadTsModule('src/plugins/types/index.ts', opts),
    translations: loadTsModule('src/i18n/translations.ts', opts),
  };
}

function getAllRegisteredLocales() {
  const mods = loadLocaleModules('en');
  return Object.keys(mods.translations.i18n.translations).sort();
}

const genres = loadTsModule('src/screens/novel/utils/genres.ts');
const libGenres = loadTsModule('src/screens/library/utils/genres.ts');
const pinned = loadTsModule('src/screens/library/utils/pinned.ts');
const browseEntries = loadTsModule('src/screens/browse/utils/buildBrowseEntries.ts');
const releaseSchedule = loadTsModule('src/services/updates/releaseSchedule.ts');
const backupOptions = loadTsModule('src/services/backup/options.ts');
const formatSnippetMod = loadTsModule('src/screens/settings/SettingsCustomCodeScreen/formatSnippet.ts');
const customCode = loadTsModule('src/utils/customCode.ts');
const saveImage = loadTsModule('src/utils/saveImage.ts');
const ttsQueue = loadTsModule('src/screens/reader/utils/ttsQueue.ts');
const sanitize = loadTsModule('src/screens/reader/utils/sanitizeChapterText.ts');
const languages = loadTsModule('src/utils/constants/languages.ts');
const parseChapterNumberMod = loadTsModule('src/utils/parseChapterNumber.ts');
const pluginSelectors = loadTsModule('src/hooks/persisted/pluginSelectors.ts');
const migrateNovel = loadTsModule('src/services/migrate/migrateNovel.ts');
const crashReportMod = loadTsModule('src/services/crashLogs/buildCrashReport.ts');
const trackerMigration = loadTsModule('src/hooks/persisted/migrations/trackerMigration.ts');

const arHtml = fs.readFileSync(path.join(FIXTURE_PAGES, 'chapter_ar.html'), 'utf8');
const enHtml = fs.readFileSync(path.join(FIXTURE_PAGES, 'chapter_en.html'), 'utf8');

const ttsInputs = [
  'Hello...   world!!',
  '“Quoted line” [note] (paren) *italic*',
  '---',
  'هذه فقرة تجريبية، هل تظهر علامة الاستفهام؟',
  'Hindi sentence with danda। Next sentence.',
  '🎉 Emoji line 🚀',
];
const sampleQueue = ttsQueue.buildTtsQueueFromHtml(enHtml);

const samplePlugins = [
  { id: 'zeta-en', name: 'Zeta English', lang: 'English', version: '1.0.0', site: 'https://zeta.invalid', hasUpdate: false },
  { id: 'alpha-en', name: 'Alpha English', lang: 'English', version: '1.0.0', site: 'https://alpha.invalid', hasUpdate: true },
  { id: 'ar-src', name: 'Arabic Source', lang: 'العربية', version: '1.0.0', site: 'https://ar.invalid', hasUpdate: false },
];
const availablePlugins = [
  { id: 'beta-ja', name: 'Beta Japanese', lang: '日本語', version: '1.0.0', site: 'https://beta.invalid' },
];

const today = releaseSchedule.parseDay('2026-03-15');
const weeklyChapters = [
  { releaseTime: '2026-03-14' },
  { releaseTime: '2026-03-07' },
  { releaseTime: '2026-02-28' },
  { releaseTime: '2026-02-21' },
  { releaseTime: '2026-02-14' },
];
const weeklyEst = releaseSchedule.estimateSchedule(weeklyChapters, today);

const nov12Inputs = {
  png: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
  gif: Buffer.from('GIF89a'),
  webp: Buffer.from('RIFF\x00\x00\x00\x00WEBP'),
  avif: Buffer.from('\x00\x00\x00\x18ftypavif'),
  bmp: Buffer.from('BM\x00\x00'),
  svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  unknown: new Uint8Array([0x01, 0x02, 0x03]),
};

const nov17Inputs = {
  parsed_multi: ' Fantasy , Sci-Fi , , Adventure ',
  parsed_empty: '',
  parsed_non_string: null,
  genre_keys: ['Sci-Fi', 'scifi', 'Slice of Life'],
};

const dat18Inputs = {
  basic: { novelName: 'My Novel', chapterName: 'Chapter 42' },
  decimal: { novelName: 'My Novel', chapterName: 'Ch. 12.5 Title' },
  alpha: { novelName: 'My Novel', chapterName: 'Chapter 7a' },
  extra: { novelName: 'My Novel', chapterName: 'Chapter 5 extra' },
  omake: { novelName: 'My Novel', chapterName: 'Chapter 5 omake' },
  special: { novelName: 'My Novel', chapterName: 'Chapter 5 special' },
  volume_stripped: { novelName: 'My Novel', chapterName: 'Vol. 3 Chapter 19' },
  explicit_override: { novelName: 'My Novel', chapterName: 'Prologue', explicit: 0 },
  no_number: { novelName: 'My Novel', chapterName: 'Prologue' },
};

const lib18Inputs = {
  built_genres: [
    { genres: 'Fantasy, Sci-Fi' },
    { genres: 'scifi, Drama' },
    { genres: null },
  ],
  novels: [
    { id: 1, genres: 'Fantasy, Adventure' },
    { id: 2, genres: 'Fantasy, Drama' },
    { id: 3, genres: 'Sci-Fi, Adventure' },
  ],
  filter: { included: ['fantasy'], excluded: ['drama'] },
};

const lib50Inputs = {
  novels: [{ id: 4 }, { id: 2 }, { id: 3 }, { id: 1 }],
  pinned_ids: [1, 2],
  pin_targets_mixed: { selected: [1, 2, 99], visible: [1, 2, 3], pinned: [1] },
  pin_targets_all_pinned: { selected: [1, 3], visible: [1, 2, 3], pinned: [1, 3] },
};

const brw04Inputs = {
  matched: {
    installedPlugins: samplePlugins,
    pinnedPluginIds: [],
    searchText: 'alpha',
    showAniList: true,
    showMyAnimeList: true,
  },
  no_match: {
    installedPlugins: samplePlugins,
    pinnedPluginIds: [],
    searchText: 'nonexistent-source',
    showAniList: true,
    showMyAnimeList: true,
  },
};

const brw06Inputs = {
  installedPlugins: [
    { id: 'p-last', name: 'Last ES', lang: 'Español', version: '1.0.0', site: 'https://es.invalid', hasUpdate: false },
    { id: 'p-pin', name: 'Pinned DE', lang: 'Deutsch', version: '1.0.0', site: 'https://de.invalid', hasUpdate: false },
    { id: 'a-fr', name: 'Alpha FR', lang: 'Français', version: '1.0.0', site: 'https://af.invalid', hasUpdate: false },
    { id: 'm-en', name: 'Middle EN', lang: 'English', version: '1.0.0', site: 'https://m.invalid', hasUpdate: false },
    { id: 'z-en', name: 'Zebra EN', lang: 'English', version: '1.0.0', site: 'https://z.invalid', hasUpdate: false },
    { id: 'a-en', name: 'Alpha EN', lang: 'English', version: '1.0.0', site: 'https://a.invalid', hasUpdate: false },
    { id: 'b-ar', name: 'Beta AR', lang: 'العربية', version: '1.0.0', site: 'https://ba.invalid', hasUpdate: false },
  ],
  lastUsedPluginId: 'p-last',
  pinnedPluginIds: ['p-pin'],
  searchText: '',
  showAniList: true,
  showMyAnimeList: true,
};

const brw07Inputs = {
  installedPlugins: samplePlugins,
  languagesFilter: ['English'],
};

const plg01Inputs = {
  availablePlugins,
  installedPlugins: samplePlugins,
  searchText: '',
};

const plg02Inputs = {
  availablePlugins: [
    ...availablePlugins,
    { id: 'alpha-en', name: 'Alpha English', lang: 'English', version: '2.0.0', site: 'https://alpha.invalid' },
    { id: 'new-en', name: 'New English', lang: 'English', version: '1.0.0', site: 'https://new.invalid' },
  ],
  installedPlugins: samplePlugins,
  languagesFilter: ['English'],
};

const plg13Inputs = {
  installedPlugins: [
    { id: 'up-me', name: 'Update Me', lang: 'English', version: '1.2.0', site: 'https://u.invalid', hasUpdate: false },
    { id: 'same-me', name: 'Same', lang: 'English', version: '2.0.0', site: 'https://s.invalid', hasUpdate: false },
    { id: 'stale-me', name: 'Stale Flag', lang: 'English', version: '2.0.0', site: 'https://st.invalid', hasUpdate: true },
  ],
  availablePlugins: [
    { id: 'up-me', name: 'Update Me', lang: 'English', version: '1.10.0', site: 'https://u.invalid', iconUrl: 'https://u.invalid/icon.png', url: 'https://u.invalid/plugin.js' },
    { id: 'same-me', name: 'Same', lang: 'English', version: '2.0.0', site: 'https://s.invalid' },
  ],
  clearUnavailableUpdates: true,
};

const mig11Inputs = {
  fromNovelName: 'Chronicle',
  fromChapters: [
    { name: 'Prologue', chapterNumber: 0 },
    { name: 'Chapter 1', chapterNumber: null },
    { name: 'Chapter 2.5 Bonus', chapterNumber: null },
    { name: 'Author Note', chapterNumber: null },
    { name: 'Chapter 4', chapterNumber: 4 },
  ],
  toNovelName: 'Chronicle Remake',
  toChapters: [
    { name: 'Ch 0', chapterNumber: 0 },
    { name: 'Ch. 1', chapterNumber: null },
    { name: 'Ch 3', chapterNumber: 3 },
    { name: 'Ch 2.5', chapterNumber: 2.5 },
    { name: 'Final Note', chapterNumber: null },
    { name: 'Vol 1 Ch 4', chapterNumber: null },
  ],
};

const bg53Inputs = {
  today: '2026-03-15',
  daily_1_day: Array.from({ length: 20 }, (_, i) => ({
    releaseTime: releaseSchedule.formatDay(today - i - 1),
  })),
  every_2_days: Array.from({ length: 20 }, (_, i) => ({
    releaseTime: releaseSchedule.formatDay(today - (i + 1) * 2),
  })),
  weekly: weeklyChapters,
  sparse_few_chapters: [{ releaseTime: '2026-03-10' }, { releaseTime: '2026-03-01' }],
  hiatus_gap: [
    { releaseTime: '2026-03-14' },
    { releaseTime: '2026-03-07' },
    { releaseTime: '2026-02-28' },
    { releaseTime: '2025-12-01' },
    { releaseTime: '2025-11-24' },
  ],
};

const bg54Inputs = {
  weekdays: {
    recent: ['2026-03-13', '2026-03-11', '2026-03-09', '2026-03-06', '2026-03-04', '2026-03-02'],
    all: ['2026-03-13', '2026-03-11', '2026-03-09', '2026-03-06', '2026-03-04', '2026-03-02'],
    median: 2,
  },
  monthly: {
    recent: ['2026-03-15', '2026-02-15', '2026-01-15', '2025-12-15'],
    all: ['2026-03-15', '2026-02-15', '2026-01-15', '2025-12-15'],
    median: 30,
  },
  twice_monthly: {
    recent: ['2026-03-15', '2026-03-01', '2026-02-15', '2026-02-01'],
    all: ['2026-03-15', '2026-03-01', '2026-02-15', '2026-02-01'],
    median: 15,
  },
  batches: {
    recent: ['2026-03-12', '2026-03-11', '2026-03-10', '2026-02-26', '2026-02-25', '2026-02-24'],
    all: [
      '2026-03-12', '2026-03-11', '2026-03-10',
      '2026-02-26', '2026-02-25', '2026-02-24',
      '2026-02-12', '2026-02-11', '2026-02-10',
    ],
    median: 1,
  },
};

const bg55Inputs = {
  today: '2026-03-15',
  silent_60_days_chapters: [
    { releaseTime: '2026-01-14' },
    { releaseTime: '2026-01-07' },
    { releaseTime: '2025-12-31' },
    { releaseTime: '2025-12-24' },
  ],
  fixed_interval_days: 7,
  fixed_last_release: '2026-01-14',
};

const bak02Inputs = {
  no_library_selection: {
    library: false,
    settings: true,
    plugins: false,
    downloadedFiles: true,
  },
  empty_selection: {
    library: false,
    settings: false,
    plugins: false,
    downloadedFiles: false,
  },
};

const rds38Inputs = {
  css: 'body{color:red;margin:0}',
  js: 'const x=1+2;console.log("hi")',
};

const rds42Inputs = {
  css_snippets: [
    { name: 'a', code: 'p { color: red; }', lang: 'css', active: true },
    { name: 'b', code: 'p { color: blue; }', lang: 'css', active: false },
  ],
  js_snippets: [
    { name: 'active-js', code: 'window.test = 1;', lang: 'js', active: true },
    { name: 'off-js', code: 'window.off = 2;', lang: 'js', active: false },
  ],
};

const rds48Inputs = {
  modified: {
    html: '<p>Hello foo 123 ؟ ।</p>',
    literals: ['foo '],
    regexes: { '/\\d+/g': '#' },
  },
  invalid_regex_flags_safe: {
    html: 'keep me',
    literals: [],
    regexes: { '/keep/z': 'gone' },
  },
};

const rdr02Inputs = {
  pluginId: 'synthetic-fixture',
  novelName: 'Chronicle',
  chapterName: 'Ch 1',
  en_html_file: 'fixture_pages/chapter_en.html',
  stripped_script_html: '<p onclick="evil()">Safe?</p><script>alert(1)</script><a href="javascript:alert(2)">bad</a>',
  empty_html: '',
};

const loc07Inputs = {
  date_iso: '2026-03-15T12:00:00.000Z',
  now_iso: '2026-03-15T12:00:00.000Z',
  relative: false,
  invalid_date: 'not-a-date',
  invalid_format: 'YYYY-MM-DD',
};

const i18nLocales = getAllRegisteredLocales();
const bak23Inputs = {
  locale: 'en',
  cases: {
    all_ok: { failedNovelCount: 0, failedSectionCount: 0 },
    one_novel: { failedNovelCount: 1, failedSectionCount: 0 },
    two_novels: { failedNovelCount: 2, failedSectionCount: 0 },
    one_section: { failedNovelCount: 0, failedSectionCount: 1 },
    both_failed: { failedNovelCount: 2, failedSectionCount: 3 },
  },
};
const loc06Inputs = {
  locales: i18nLocales,
  now_iso: '2026-03-15T12:00:00.000Z',
  dates: {
    today: '2026-03-15T09:00:00.000Z',
    yesterday: '2026-03-14T12:00:00.000Z',
    tomorrow: '2026-03-16T12:00:00.000Z',
    three_days_ago: '2026-03-12T12:00:00.000Z',
    three_days_ahead: '2026-03-18T12:00:00.000Z',
    two_weeks_ago: '2026-03-01T12:00:00.000Z',
  },
  date_format: 'YYYY-MM-DD',
  relative: true,
};
const enLocaleMods = loadLocaleModules('en');
const allNovelStatuses = Object.values(enLocaleMods.pluginsTypes.NovelStatus);
const loc08Inputs = {
  locales: i18nLocales,
  statuses: allNovelStatuses,
};
const loc03Inputs = {
  locales: i18nLocales,
  missing_everywhere_key: 'nonexistent.missingKeyForFallbackTest',
  en_only_key: 'appLock.unlock',
};
const loc04Inputs = {
  locales: i18nLocales,
  keys: [
    'backupScreen.novelsBackupFailedSummary',
    'backupScreen.sectionsBackupFailedSummary',
  ],
  counts: [0, 1, 2, 5],
};

const bg58Inputs = {
  generatedAt: '2026-03-15T12:00:00.000Z',
  application: {
    packageName: 'com.rajarsheechatterjee.LNReader',
    version: '2.1.5',
    buildNumber: '42',
    buildType: 'preRelease',
    commitSha: '40443a6c',
    releaseDate: '2026-03-01',
    jsEngine: 'hermes',
  },
  device: {
    systemName: 'Android',
    systemVersion: '15',
    apiLevel: 35,
    buildId: 'AP3A.240905.015',
    brand: 'Android',
    manufacturer: 'Google',
    model: 'sdk_gphone64_x86_64',
    deviceId: 'emu64xa',
    supportedAbis: ['x86_64'],
    webViewVersion: '133.0.0',
  },
  problematicPlugins: [
    {
      id: 'alpha-en',
      name: 'Alpha English',
      language: 'English',
      installedVersion: '1.0.0',
      availableVersion: '1.2.0',
      statuses: ['Outdated'],
    },
  ],
  exception: 'TypeError: Cannot read property name of undefined',
  pendingCrash: 'Error: Previous fatal crash',
  recentErrors: ['Warn 1', 'Warn 2'],
};

const sharePlugins = [
  { id: 'royalroad', name: 'Royal Road', lang: 'English', version: '1.0.0', site: 'https://www.royalroad.com/' },
  { id: 'dup-a', name: 'Dup A', lang: 'English', version: '1.0.0', site: 'https://shared.invalid/' },
  { id: 'dup-b', name: 'Dup B', lang: 'English', version: '1.0.0', site: 'https://shared.invalid/' },
  { id: 'single', name: 'Single', lang: 'English', version: '1.0.0', site: 'https://single.invalid/novels' },
];
const shareSavedNovels = [
  { pluginId: 'royalroad', path: 'fiction/12345/saved-long-slug' },
  { pluginId: 'royalroad', path: 'fiction/678900/other-novel' },
];
const shareResolverMod = loadTsModule('src/services/share/resolveSharedUrl.ts', {
  cache: new Map(),
  installedPlugins: sharePlugins,
  savedNovels: shareSavedNovels,
});
const app24Inputs = {
  installedPlugins: sharePlugins,
  urls: [
    'https://unknown.invalid/book/1',
    'https://shared.invalid/book/1',
    'https://single.invalid/novels',
    'https://single.invalid/novels/book',
    'not-a-url',
  ],
};
const app25Inputs = {
  installedPlugins: sharePlugins,
  savedNovels: shareSavedNovels,
  urls: [
    'https://www.royalroad.com/fiction/12345/some-title/chapter/999/ch-1',
    'https://royalroad.com/fiction/67890/new-title?src=share',
    'https://www.royalroad.com/profile/42',
  ],
};
const trk08Inputs = {
  no_old_tracker: {
    oldTracker: undefined,
    currentTrackers: { MyAnimeList: { name: 'MyAnimeList', auth: { accessToken: 'mal-1' } } },
  },
  migrates_into_existing: {
    oldTracker: { name: 'AniList', auth: { accessToken: 'ani-1' } },
    currentTrackers: { MyAnimeList: { name: 'MyAnimeList', auth: { accessToken: 'mal-1' } } },
  },
  migrates_empty: {
    oldTracker: { name: 'AniList', auth: { accessToken: 'ani-2' } },
    currentTrackers: undefined,
  },
};

const results = {
  'APP-24': {
    inputs: app24Inputs,
    expected: Object.fromEntries(
      app24Inputs.urls.map(u => [u, shareResolverMod.resolveSharedUrl(u) ?? null]),
    ),
  },
  'APP-25': {
    inputs: app25Inputs,
    expected: Object.fromEntries(
      app25Inputs.urls.map(u => [u, shareResolverMod.resolveSharedUrl(u) ?? null]),
    ),
  },
  'BG-58': {
    inputs: bg58Inputs,
    expected: crashReportMod.buildCrashReport(bg58Inputs),
  },
  'TRK-08': {
    inputs: trk08Inputs,
    expected: {
      no_old_tracker: trackerMigration.migrateTrackerAuth(
        trk08Inputs.no_old_tracker.oldTracker,
        { ...trk08Inputs.no_old_tracker.currentTrackers },
      ),
      migrates_into_existing: trackerMigration.migrateTrackerAuth(
        trk08Inputs.migrates_into_existing.oldTracker,
        { ...trk08Inputs.migrates_into_existing.currentTrackers },
      ),
      migrates_empty: trackerMigration.migrateTrackerAuth(
        trk08Inputs.migrates_empty.oldTracker,
        trk08Inputs.migrates_empty.currentTrackers,
      ),
    },
  },
  'NOV-17': {
    inputs: nov17Inputs,
    expected: {
      parsed_multi: genres.parseGenres(nov17Inputs.parsed_multi),
      parsed_empty: genres.parseGenres(nov17Inputs.parsed_empty),
      parsed_non_string: genres.parseGenres(nov17Inputs.parsed_non_string),
      genre_keys: Object.fromEntries(nov17Inputs.genre_keys.map(k => [k, genres.getGenreKey(k)])),
    },
  },
  'NOV-12': {
    inputs: Object.fromEntries(
      Object.entries(nov12Inputs).map(([k, v]) => [k, Buffer.from(v).toString('hex')]),
    ),
    expected: Object.fromEntries(
      Object.entries(nov12Inputs).map(([k, v]) => [k, saveImage.sniffImageExtension(v) ?? null]),
    ),
  },
  'DAT-18': {
    inputs: dat18Inputs,
    expected: Object.fromEntries(
      Object.entries(dat18Inputs).map(([k, v]) => [
        k,
        'explicit' in v
          ? parseChapterNumberMod.parseChapterNumber(v.novelName, v.chapterName, v.explicit)
          : parseChapterNumberMod.parseChapterNumber(v.novelName, v.chapterName),
      ]),
    ),
  },
  'LIB-18': {
    inputs: lib18Inputs,
    expected: {
      built_genres: libGenres.buildLibraryGenres(lib18Inputs.built_genres),
      filtered_include_exclude: libGenres.filterNovelsByGenres(
        lib18Inputs.novels,
        lib18Inputs.filter,
      ),
    },
  },
  'LIB-50': {
    inputs: lib50Inputs,
    expected: {
      pinned_first: pinned.pinnedFirst(lib50Inputs.novels, new Set(lib50Inputs.pinned_ids)),
      pin_targets_mixed: pinned.getPinTargets(
        lib50Inputs.pin_targets_mixed.selected,
        lib50Inputs.pin_targets_mixed.visible,
        lib50Inputs.pin_targets_mixed.pinned,
      ),
      pin_targets_all_pinned: pinned.getPinTargets(
        lib50Inputs.pin_targets_all_pinned.selected,
        lib50Inputs.pin_targets_all_pinned.visible,
        lib50Inputs.pin_targets_all_pinned.pinned,
      ),
    },
  },
  'BRW-04': {
    inputs: brw04Inputs,
    expected: {
      matched: browseEntries.buildSourceEntries(brw04Inputs.matched),
      no_match: browseEntries.buildSourceEntries(brw04Inputs.no_match),
    },
  },
  'BRW-06': {
    inputs: brw06Inputs,
    expected: browseEntries.buildSourceEntries(brw06Inputs),
  },
  'BRW-07': {
    inputs: brw07Inputs,
    expected: pluginSelectors.filterInstalledPlugins(
      brw07Inputs.installedPlugins,
      brw07Inputs.languagesFilter,
    ),
  },
  'PLG-01': {
    inputs: plg01Inputs,
    expected: browseEntries.buildPluginEntries(plg01Inputs),
  },
  'PLG-02': {
    inputs: plg02Inputs,
    expected: pluginSelectors.filterAvailablePlugins(
      plg02Inputs.availablePlugins,
      plg02Inputs.installedPlugins,
      plg02Inputs.languagesFilter,
    ),
  },
  'PLG-13': {
    inputs: plg13Inputs,
    expected: pluginSelectors.reconcileInstalledPluginUpdates(
      plg13Inputs.installedPlugins,
      plg13Inputs.availablePlugins,
      plg13Inputs.clearUnavailableUpdates,
    ),
  },
  'MIG-11': {
    inputs: mig11Inputs,
    expected: migrateNovel.matchChapters(
      mig11Inputs.fromNovelName,
      mig11Inputs.fromChapters,
      mig11Inputs.toNovelName,
      mig11Inputs.toChapters,
    ),
  },
  'BG-53': {
    inputs: bg53Inputs,
    expected: {
      daily_1_day: (() => {
        const est = releaseSchedule.estimateSchedule(bg53Inputs.daily_1_day, today);
        return {
          schedule: est,
          next_check: est ? releaseSchedule.formatDay(releaseSchedule.nextCheck(est, today)) : null,
        };
      })(),
      every_2_days: (() => {
        const est = releaseSchedule.estimateSchedule(bg53Inputs.every_2_days, today);
        return {
          schedule: est,
          next_check: est ? releaseSchedule.formatDay(releaseSchedule.nextCheck(est, today)) : null,
        };
      })(),
      weekly_estimate: {
        schedule: weeklyEst,
        next_check: weeklyEst ? releaseSchedule.formatDay(releaseSchedule.nextCheck(weeklyEst, today)) : null,
      },
      sparse_few_chapters: (() => {
        const est = releaseSchedule.estimateSchedule(bg53Inputs.sparse_few_chapters, today);
        return {
          schedule: est,
          next_check: est ? releaseSchedule.formatDay(releaseSchedule.nextCheck(est, today)) : null,
        };
      })(),
      hiatus_gap: (() => {
        const est = releaseSchedule.estimateSchedule(bg53Inputs.hiatus_gap, today);
        return {
          schedule: est,
          next_check: est ? releaseSchedule.formatDay(releaseSchedule.nextCheck(est, today)) : null,
        };
      })(),
    },
  },
  'BG-54': {
    inputs: bg54Inputs,
    expected: Object.fromEntries(
      Object.entries(bg54Inputs).map(([k, v]) => [
        k,
        releaseSchedule.detectPattern(
          v.recent.map(releaseSchedule.parseDay),
          v.all.map(releaseSchedule.parseDay),
          v.median,
        ),
      ]),
    ),
  },
  'BG-55': {
    inputs: bg55Inputs,
    expected: {
      silent_60_days_next_check: releaseSchedule.formatDay(
        releaseSchedule.nextCheck(
          releaseSchedule.estimateSchedule(bg55Inputs.silent_60_days_chapters, today),
          today,
        ),
      ),
      fixed_never_backs_off: releaseSchedule.formatDay(
        releaseSchedule.nextCheck(
          releaseSchedule.fixedSchedule(
            bg55Inputs.fixed_interval_days,
            releaseSchedule.parseDay(bg55Inputs.fixed_last_release),
          ),
          today,
        ),
      ),
    },
  },
  'BAK-02': {
    inputs: bak02Inputs,
    expected: {
      defaults: backupOptions.DEFAULT_BACKUP_OPTIONS,
      no_library_clears_downloads: backupOptions.resolveBackupOptions(bak02Inputs.no_library_selection),
      has_any_false: backupOptions.hasSelectedBackupOption(bak02Inputs.empty_selection),
      all_selected_true: backupOptions.areAllBackupOptionsSelected(backupOptions.DEFAULT_BACKUP_OPTIONS),
    },
  },
  'BAK-23': {
    inputs: bak23Inputs,
    expected: Object.fromEntries(
      Object.entries(bak23Inputs.cases).map(([name, input]) => [
        name,
        enLocaleMods.backupResult.getBackupCompletionText(input),
      ]),
    ),
  },
  'RDS-38': {
    inputs: rds38Inputs,
    expected: {
      css: formatSnippetMod.formatSnippet(rds38Inputs.css, 'css'),
      js: formatSnippetMod.formatSnippet(rds38Inputs.js, 'js'),
    },
  },
  'RDS-42': {
    inputs: rds42Inputs,
    expected: {
      css: customCode.composeCSS(rds42Inputs.css_snippets),
      js: customCode.composeJS(rds42Inputs.js_snippets),
    },
  },
  'RDS-48': {
    inputs: rds48Inputs,
    expected: {
      modified: customCode.applyTextModifications(
        rds48Inputs.modified.html,
        rds48Inputs.modified.literals,
        rds48Inputs.modified.regexes,
      ),
      invalid_regex_flags_safe: customCode.applyTextModifications(
        rds48Inputs.invalid_regex_flags_safe.html,
        rds48Inputs.invalid_regex_flags_safe.literals,
        rds48Inputs.invalid_regex_flags_safe.regexes,
      ),
    },
  },
  'TTS-15': {
    inputs: {
      en_html_file: 'fixture_pages/chapter_en.html',
      ar_html_file: 'fixture_pages/chapter_ar.html',
    },
    expected: {
      en_queue: sampleQueue,
      ar_queue: ttsQueue.buildTtsQueueFromHtml(arHtml),
    },
  },
  'TTS-16': {
    inputs: { texts: ttsInputs },
    expected: Object.fromEntries(ttsInputs.map(t => [t, ttsQueue.normalizeTtsText(t)])),
  },
  'RDR-02': {
    inputs: rdr02Inputs,
    expected: {
      sanitized_en: sanitize.sanitizeChapterText(
        rdr02Inputs.pluginId,
        rdr02Inputs.novelName,
        rdr02Inputs.chapterName,
        enHtml,
      ),
      stripped_script: sanitize.sanitizeChapterText(
        rdr02Inputs.pluginId,
        rdr02Inputs.novelName,
        rdr02Inputs.chapterName,
        rdr02Inputs.stripped_script_html,
      ),
      empty_fallback: sanitize.sanitizeChapterText(
        rdr02Inputs.pluginId,
        rdr02Inputs.novelName,
        rdr02Inputs.chapterName,
        rdr02Inputs.empty_html,
      ),
    },
  },
  'LOC-03': {
    inputs: loc03Inputs,
    expected: Object.fromEntries(
      loc03Inputs.locales.map(locale => {
        const mods = loadLocaleModules(locale);
        return [
          locale,
          {
            missing_everywhere: mods.translations.getString(loc03Inputs.missing_everywhere_key),
            en_fallback_key: mods.translations.getString(loc03Inputs.en_only_key),
          },
        ];
      }),
    ),
  },
  'LOC-04': {
    inputs: loc04Inputs,
    expected: Object.fromEntries(
      loc04Inputs.locales.map(locale => {
        const mods = loadLocaleModules(locale);
        return [
          locale,
          Object.fromEntries(
            loc04Inputs.keys.map(key => [
              key,
              Object.fromEntries(
                loc04Inputs.counts.map(count => [
                  String(count),
                  mods.translations.getString(key, { count }),
                ]),
              ),
            ]),
          ),
        ];
      }),
    ),
  },
  'LOC-06': {
    inputs: loc06Inputs,
    expected: Object.fromEntries(
      loc06Inputs.locales.map(locale => {
        const mods = loadLocaleModules(locale);
        return [
          locale,
          Object.fromEntries(
            Object.entries(loc06Inputs.dates).map(([label, iso]) => [
              label,
              mods.dateFormat.formatDate(iso, loc06Inputs.date_format, loc06Inputs.relative, loc06Inputs.now_iso),
            ]),
          ),
        ];
      }),
    ),
  },
  'LOC-07': (() => {
    const enMods = loadLocaleModules('en');
    return {
      inputs: loc07Inputs,
      expected: {
        formatted_fixed_date: Object.fromEntries(
          enMods.dateFormat.DATE_FORMATS.map(fmt => [
            fmt,
            enMods.dateFormat.formatDate(loc07Inputs.date_iso, fmt, loc07Inputs.relative, loc07Inputs.now_iso),
          ]),
        ),
        invalid_date_passthrough: enMods.dateFormat.formatDate(
          loc07Inputs.invalid_date,
          loc07Inputs.invalid_format,
          loc07Inputs.relative,
        ),
      },
    };
  })(),
  'LOC-08': {
    inputs: loc08Inputs,
    expected: Object.fromEntries(
      loc08Inputs.locales.map(locale => {
        const mods = loadLocaleModules(locale);
        return [
          locale,
          Object.fromEntries(
            loc08Inputs.statuses.map(st => [st, mods.translateEnum.translateNovelStatus(st)]),
          ),
        ];
      }),
    ),
  },
  'LOC-09': {
    inputs: {
      sample_names: ['Multi', 'English'],
    },
    expected: {
      mapping: languages.languagesMapping,
      multi_display: languages.getLocaleLanguageName('Multi'),
      en_display: languages.getLocaleLanguageName('English'),
    },
  },
  'SET-13': (() => {
    const enMods = loadLocaleModules('en');
    return {
      inputs: {
        date_iso: loc07Inputs.date_iso,
        now_iso: loc07Inputs.now_iso,
        relative: loc07Inputs.relative,
      },
      expected: {
        formats: enMods.dateFormat.DATE_FORMATS,
        formatted_fixed_date: Object.fromEntries(
          enMods.dateFormat.DATE_FORMATS.map(fmt => [
            fmt,
            enMods.dateFormat.formatDate(loc07Inputs.date_iso, fmt, loc07Inputs.relative, loc07Inputs.now_iso),
          ]),
        ),
      },
    };
  })(),
};

const outPath = process.argv[2] || path.join(__dirname, 'baseline', 'ts_rows.json');

function loadModuleWithExport(relPath, exportNames, opts = {}) {
  const fullPath = path.join(REPO_ROOT, relPath);
  const src =
    fs.readFileSync(fullPath, 'utf8') +
    '\n' +
    exportNames.map(n => `export const __lnb_${n} = ${n};`).join('\n');
  const { code } = babel.transformSync(src, {
    filename: fullPath,
    presets: [
      ['@babel/preset-env', { targets: { node: 'current' }, modules: 'commonjs' }],
      '@babel/preset-typescript',
    ],
  });
  const mod = { exports: {} };
  const customRequire = id => {
    if (id === 'react-native-device-info' && opts.deviceInfo) {
      return opts.deviceInfo;
    }
    if (id === 'react-native') {
      return {
        AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
        Appearance: { getColorScheme: () => 'light', addChangeListener: () => ({ remove: () => {} }) },
      };
    }
    if (id === 'react-native-mmkv') {
      return {
        createMMKV: () => ({}),
        useMMKVBoolean: () => [undefined, () => {}],
        useMMKVNumber: () => [undefined, () => {}],
        useMMKVString: () => [undefined, () => {}],
      };
    }
    if (id === 'react-native-paper') {
      return { overlay: (_e, c) => c };
    }
    if (id === '@pchmn/expo-material3-theme') {
      return { createMaterial3Theme: () => ({}) };
    }
    if (id === '@theme/md3' || id.endsWith('/theme/md3')) {
      return loadTsModule('src/theme/md3/index.ts', opts);
    }
    if (id === '@theme/custom' || id.endsWith('/theme/custom')) {
      return loadTsModule('src/theme/custom.ts', opts);
    }
    if (id === '@theme/dynamic' || id.endsWith('/theme/dynamic')) {
      return {
        DYNAMIC_THEME_ID: -1,
        isDynamicThemeAvailable: false,
        getSystemDynamicTheme: () => ({}),
        toDynamicThemeColors: () => ({}),
      };
    }
    if (id === '@i18n/translations' || id.endsWith('/i18n/translations')) {
      return loadTsModule('src/i18n/translations.ts', opts);
    }
    if (
      id === '@modules/native-file' ||
      id.includes('/modules/native-file') ||
      id === '@modules/nitro-epub' ||
      id.includes('/modules/nitro-epub') ||
      id === '@utils/mmkv/mmkv' ||
      id.includes('/utils/mmkv/mmkv')
    ) {
      return {
        epub: {},
        MMKVStorage: { getNumber: () => undefined, getString: () => undefined, set: () => {} },
      };
    }
    if (id === '@utils/compareVersion' || id.endsWith('/utils/compareVersion')) {
      return loadTsModule('src/utils/compareVersion.ts', opts);
    }
    if (id === '@plugins/helpers/isAbsoluteUrl' || id === './helpers/isAbsoluteUrl') {
      return loadTsModule('src/plugins/helpers/isAbsoluteUrl.ts', opts);
    }
    if (id === '@plugins/helpers/pluginError' || id === './helpers/pluginError') {
      return loadTsModule('src/plugins/helpers/pluginError.ts', opts);
    }
    if (id === './helpers/constants') {
      return loadTsModule('src/plugins/helpers/constants.ts', opts);
    }
    if (id === './types/filterTypes') {
      return loadTsModule('src/plugins/types/filterTypes.ts', opts);
    }
    if (id === './types') {
      return loadTsModule('src/plugins/types/index.ts', opts);
    }
    if (id === './helpers/storage') {
      return { store: {}, Storage: class {}, LocalStorage: class {}, SessionStorage: class {} };
    }
    if (id === './helpers/fetch') {
      return { downloadFile: () => {}, fetchApi: () => {}, fetchProto: () => {}, fetchText: () => {} };
    }
    if (id === './helpers/hiddenWebview') {
      return { fetchViaWebviewForSite: () => {} };
    }
    if (id === './constants') {
      return { INSTALLED_PLUGINS_KEY: 'INSTALLED_PLUGINS' };
    }
    if (
      id.includes('/database/') ||
      id.includes('/hooks/persisted/useUserAgent') ||
      id.includes('/utils/Storages')
    ) {
      return {};
    }
    if (id.endsWith('/package.json')) {
      return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    }
    if (id === '@theme/dynamic' || id.endsWith('/theme/dynamic') || id === './dynamic') {
      return {
        DYNAMIC_THEME_ID: -1,
        isDynamicThemeAvailable: false,
        getSystemDynamicTheme: () => ({}),
        toDynamicThemeColors: () => ({}),
      };
    }
    if (id.startsWith('./') && fullPath.includes('/src/theme/')) {
      const rel = path.relative(REPO_ROOT, path.resolve(path.dirname(fullPath), id));
      for (const candidate of [rel + '.ts', rel + '/index.ts']) {
        if (fs.existsSync(path.join(REPO_ROOT, candidate))) {
          return loadTsModule(candidate, opts);
        }
      }
    }
    return require(id);
  };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
  fn(mod.exports, customRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

function makeInMemoryMmkv() {
  const map = new Map();
  return {
    getString: k => map.get(k),
    set: (k, v) => map.set(k, String(v)),
    remove: k => map.delete(k),
    getAllKeys: () => Array.from(map.keys()),
  };
}

async function addExtraRows() {
  // LIB-20: resolveLibraryFilters
  const libConstants = loadTsModule('src/screens/library/constants/constants.ts', {
    cache: new Map(),
    locale: 'en',
  });
  const lib20Inputs = {
    cases: [
      { label: 'downloaded', legacyFilter: libConstants.LegacyLibraryFilter.Downloaded },
      { label: 'unread', legacyFilter: libConstants.LegacyLibraryFilter.Unread },
      { label: 'completed', legacyFilter: libConstants.LegacyLibraryFilter.Completed },
      { label: 'downloaded_only', legacyFilter: libConstants.LegacyLibraryFilter.DownloadedOnly },
      { label: 'started', legacyFilter: libConstants.LegacyLibraryFilter.Started },
      {
        label: 'custom_update_frequency',
        legacyFilter: libConstants.LegacyLibraryFilter.CustomUpdateFrequency,
      },
      { label: 'unknown', legacyFilter: 'unknown SQL fragment' },
      {
        label: 'explicit_filters_override',
        filters: { unread: 'exclude', completed: 'include' },
        legacyFilter: libConstants.LegacyLibraryFilter.Downloaded,
      },
    ],
  };
  results['LIB-20'] = {
    inputs: lib20Inputs,
    expected: Object.fromEntries(
      lib20Inputs.cases.map(c => [
        c.label,
        libConstants.resolveLibraryFilters(c.filters, c.legacyFilter),
      ]),
    ),
  };

  // EPB-18: sanitizeEpubFileName
  const epubExport = loadModuleWithExport('src/services/epub/export.ts', ['sanitizeEpubFileName']);
  const epub18Inputs = {
    names: [
      'My/Novel: Part * 1?.epub',
      'a\\b/c:d*e?f"g<h>i|j',
      'Trailing dots and spaces...   ',
      '///:::***',
      '  Clean Title  ',
    ],
  };
  results['EPB-18'] = {
    inputs: epub18Inputs,
    expected: Object.fromEntries(
      epub18Inputs.names.map(n => [n, epubExport.__lnb_sanitizeEpubFileName(n)]),
    ),
  };

  // NOV-48: toChapterRow
  const chapterListSync = loadTsModule('src/components/NativeChapterList/chapterListSync.ts', {
    cache: new Map(),
    locale: 'en',
  });
  const nov48Inputs = {
    chapters: [
      { id: 1, novelId: 1, path: 'c1', name: 'Ch 1', chapterNumber: 1, releaseTime: '2026-03-15T12:00:00.000Z', unread: true, bookmark: false, isDownloaded: true, progress: 50 },
      { id: 2, novelId: 1, path: 'c2', name: 'Ch 2', chapterNumber: 0, releaseTime: '3 days ago', unread: false, bookmark: true, isDownloaded: false, progress: null, scanlator: 'Team A' },
      { id: 3, novelId: 1, path: 'c3', name: 'Prologue', chapterNumber: null, releaseTime: null, unread: true, bookmark: false, isDownloaded: false },
      { id: 4, novelId: 1, path: 'c4', name: 'Ch 4', chapterNumber: 4.5, releaseTime: 'March 10, 2026', unread: false, bookmark: false, isDownloaded: false },
    ],
  };
  results['NOV-48'] = {
    inputs: nov48Inputs,
    expected: nov48Inputs.chapters.map(c => chapterListSync.toChapterRow(c)),
  };

  // APP-50: shouldRelock
  const appLockGate = loadTsModule('src/components/AppLock/AppLockGate.tsx', {
    cache: new Map(),
    locale: 'en',
  });
  const app50Inputs = {
    cases: [
      { label: 'null_background', backgroundedAt: null, now: 10000, delayMs: 0 },
      { label: 'on_launch_only', backgroundedAt: 1000, now: 9999999, delayMs: -1 },
      { label: 'immediate_relock', backgroundedAt: 1000, now: 1000, delayMs: 0 },
      { label: 'before_delay', backgroundedAt: 1000, now: 59999, delayMs: 60000 },
      { label: 'exact_delay', backgroundedAt: 1000, now: 61000, delayMs: 60000 },
      { label: 'after_delay', backgroundedAt: 1000, now: 61001, delayMs: 60000 },
    ],
  };
  results['APP-50'] = {
    inputs: app50Inputs,
    expected: Object.fromEntries(
      app50Inputs.cases.map(c => [
        c.label,
        appLockGate.shouldRelock(c.backgroundedAt, c.now, c.delayMs),
      ]),
    ),
  };

  // APP-46: getReleaseDownloadUrl
  const app46Assets = [
    { name: 'LNReader-v2.0.0-arm64-v8a.apk', browser_download_url: 'https://example.invalid/arm64.apk' },
    { name: 'LNReader-v2.0.0-armeabi-v7a.apk', browser_download_url: 'https://example.invalid/armv7.apk' },
    { name: 'LNReader-v2.0.0-universal.apk', browser_download_url: 'https://example.invalid/universal.apk' },
    { name: 'checksums.txt', browser_download_url: 'https://example.invalid/checksums.txt' },
  ];
  const app46Inputs = {
    assets: app46Assets,
    cases: [
      { label: 'arm64_match', abis: ['arm64-v8a', 'armeabi-v7a'], assets: app46Assets },
      { label: 'armv7_match', abis: ['armeabi-v7a'], assets: app46Assets },
      { label: 'unknown_abi_universal_fallback', abis: ['x86_64'], assets: app46Assets },
      { label: 'first_apk_fallback', abis: ['x86_64'], assets: [app46Assets[1]] },
      { label: 'no_apk_assets', abis: ['arm64-v8a'], assets: [app46Assets[3]] },
    ],
  };
  const app46Expected = {};
  for (const c of app46Inputs.cases) {
    const mod = loadModuleWithExport(
      'src/components/AppUpdateChecker/useAppUpdateChecker.ts',
      ['getReleaseDownloadUrl'],
      { deviceInfo: { supportedAbis: async () => c.abis } },
    );
    app46Expected[c.label] = (await mod.__lnb_getReleaseDownloadUrl(c.assets)) ?? null;
  }
  results['APP-46'] = { inputs: app46Inputs, expected: app46Expected };

  // STAT-05: buildGenreTree + normalizeGenre
  const genreStatsUtils = loadTsModule('src/screens/GenreStatsScreen/utils.tsx', {
    cache: new Map(),
  });
  const stat05Inputs = {
    normalize: ['sci-fi', 'sci fi', 'SCIFI', '  ', 'Slice of Life'],
    novels: [
      { id: 1, genres: 'Action, Sci-Fi, Cyberpunk' },
      { id: 2, genres: 'action, scifi, Fantasy' },
      { id: 3, genres: 'Romance, Slice of Life' },
      { id: 4, genres: '' },
      { id: 5, genres: 'UniqueCustom, Unique-Custom' },
    ],
  };
  results['STAT-05'] = {
    inputs: stat05Inputs,
    expected: {
      normalized: Object.fromEntries(
        stat05Inputs.normalize.map(g => [g, genreStatsUtils.normalizeGenre(g)]),
      ),
      tree: genreStatsUtils.buildGenreTree(stat05Inputs.novels),
    },
  };

  // STAT-09: default vs saved taxonomy grouping
  const stat09CustomTaxonomy = [
    { parent: 'Speculative', children: ['Sci-Fi', 'Cyberpunk', 'Fantasy'] },
    { parent: 'Drama', children: ['Romance'] },
  ];
  const stat09Inputs = {
    novels: stat05Inputs.novels,
    customTaxonomy: stat09CustomTaxonomy,
  };
  results['STAT-09'] = {
    inputs: stat09Inputs,
    expected: {
      default_tree: genreStatsUtils.buildGenreTree(stat09Inputs.novels),
      custom_tree: genreStatsUtils.buildGenreTree(stat09Inputs.novels, stat09Inputs.customTaxonomy),
    },
  };

  // BRW-21 & BRW-23: MyAnimeListScraper with synthetic HTML + stubbed fetch
  const malTopHtml = `
    <table>
      <tr class="ranking-list">
        <td><img data-src="https://cdn.myanimelist.net/r/50x70/images/manga/1/12345.jpg?s=abc" /></td>
        <td><h3>Alpha Light Novel</h3><div class="information">Light Novel (12 vols)  Jan 2020 -</div></td>
        <td class="js-top-ranking-score-col"><span class="score-label">8.95</span></td>
      </tr>
      <tr class="ranking-list">
        <td><img data-src="https://cdn.myanimelist.net/r/50x70/images/manga/2/67890.jpg?s=def" /></td>
        <td><h3>Beta Chronicles</h3><div class="information">Light Novel (? vols)  Mar 2022 -</div></td>
        <td class="js-top-ranking-score-col"><span class="score-label">8.10</span></td>
      </tr>
    </table>
  `;
  const malSearchHtml = `
    <div class="list">
      <table>
        <tr><th>Header</th></tr>
        <tr>
          <td><img data-src="https://cdn.myanimelist.net/r/50x70/images/manga/3/11111.jpg?s=xyz" /></td>
          <td><a href="/manga/11111"><strong>Gamma Search Hit</strong></a></td>
          <td>LN</td>
          <td>5</td>
          <td> 7.80 </td>
        </tr>
      </table>
    </div>
  `;
  const origFetch = global.fetch;
  try {
    const malScraper = loadTsModule('src/screens/browse/discover/MyAnimeListScraper.ts', {
      cache: new Map(),
    });
    global.fetch = async url => ({
      text: async () => (url.includes('topmanga.php') ? malTopHtml : malSearchHtml),
    });
    results['BRW-21'] = {
      inputs: { pageNo: 0, html: malTopHtml },
      expected: await malScraper.scrapeTopNovels(0),
    };
    results['BRW-23'] = {
      inputs: { searchTerm: 'gamma', html: malSearchHtml },
      expected: await malScraper.scrapeSearchResults('gamma'),
    };
  } finally {
    global.fetch = origFetch;
  }

  // PLG-23..PLG-33: bundled plugin packages from real src/plugins/pluginManager.ts
  const pmMod = loadModuleWithExport('src/plugins/pluginManager.ts', ['packages']);
  const pkgs = pmMod.__lnb_packages;

  // PLG-23: htmlparser2
  const plg23Html = '<div class="title">Hello <b>World</b></div>';
  const plg23Events = [];
  const parser = new pkgs.htmlparser2.Parser({
    onopentag: name => plg23Events.push(['open', name]),
    ontext: text => plg23Events.push(['text', text]),
    onclosetag: name => plg23Events.push(['close', name]),
  });
  parser.write(plg23Html);
  parser.end();
  results['PLG-23'] = { inputs: { html: plg23Html }, expected: plg23Events };

  // PLG-24: cheerio
  const plg24Html = '<ul class="items"><li data-id="1">One</li><li data-id="2">Two</li></ul>';
  const $ = pkgs.cheerio.load(plg24Html);
  results['PLG-24'] = {
    inputs: { html: plg24Html },
    expected: $('li')
      .map((_i, el) => ({ id: $(el).attr('data-id'), text: $(el).text() }))
      .get(),
  };

  // PLG-25: dayjs
  results['PLG-25'] = {
    inputs: { iso: '2026-03-15T12:00:00.000Z', format: 'YYYY-MM-DD HH:mm' },
    expected: pkgs.dayjs('2026-03-15T12:00:00.000Z').format('YYYY-MM-DD HH:mm'),
  };

  // PLG-26: urlencode
  const plg26Text = 'light novel café & test';
  const plg26Encoded = pkgs.urlencode.encode(plg26Text);
  results['PLG-26'] = {
    inputs: { text: plg26Text },
    expected: { encoded: plg26Encoded, decoded: pkgs.urlencode.decode(plg26Encoded) },
  };

  // PLG-27: @libs/novelStatus
  results['PLG-27'] = {
    inputs: { keys: Object.keys(pkgs['@libs/novelStatus'].NovelStatus) },
    expected: pkgs['@libs/novelStatus'].NovelStatus,
  };

  // PLG-28: @libs/pluginError
  const pe = pkgs['@libs/pluginError'];
  const createdErr = pe.createPluginError('rate limit', 'RATE_LIMITED');
  results['PLG-28'] = {
    inputs: { message: 'rate limit', code: 'RATE_LIMITED', html: '<title>Just a moment...</title>' },
    expected: {
      isPluginError: pe.isPluginError(createdErr),
      isPlainError: pe.isPluginError(new Error('x')),
      code: createdErr.code,
      isChallengeTrue: pe.isChallengeHtml('<title>Just a moment...</title>'),
      isChallengeFalse: pe.isChallengeHtml('<title>Chapter 1</title>'),
    },
  };

  // PLG-29: @libs/isAbsoluteUrl
  const plg29Urls = ['https://example.invalid/a', 'http://example.invalid/b', '/relative/path', 'novels/1'];
  results['PLG-29'] = {
    inputs: { urls: plg29Urls },
    expected: Object.fromEntries(
      plg29Urls.map(u => [u, pkgs['@libs/isAbsoluteUrl'].isUrlAbsolute(u)]),
    ),
  };

  // PLG-30: @libs/filterInputs
  results['PLG-30'] = {
    inputs: { keys: Object.keys(pkgs['@libs/filterInputs'].FilterTypes) },
    expected: pkgs['@libs/filterInputs'].FilterTypes,
  };

  // PLG-31: @libs/defaultCover
  results['PLG-31'] = {
    inputs: { pkg: '@libs/defaultCover' },
    expected: pkgs['@libs/defaultCover'].defaultCover,
  };

  // PLG-32: @libs/aes (gcm round-trip with fixed key and nonce)
  const aesKey = new Uint8Array(16).fill(1);
  const aesNonce = new Uint8Array(12).fill(2);
  const aesPlain = pkgs['@libs/utils'].utf8ToBytes('lnreader-aes-fixture');
  const aesCipher = pkgs['@libs/aes'].gcm(aesKey, aesNonce).encrypt(aesPlain);
  const aesDecrypted = pkgs['@libs/utils'].bytesToUtf8(
    pkgs['@libs/aes'].gcm(aesKey, aesNonce).decrypt(aesCipher),
  );
  results['PLG-32'] = {
    inputs: { keyHex: Buffer.from(aesKey).toString('hex'), nonceHex: Buffer.from(aesNonce).toString('hex'), plaintext: 'lnreader-aes-fixture' },
    expected: { cipherHex: Buffer.from(aesCipher).toString('hex'), decrypted: aesDecrypted },
  };

  // PLG-33: @libs/utils (utf8ToBytes / bytesToUtf8)
  const plg33Text = 'LNReader 日本語 العربية';
  const plg33Bytes = Array.from(pkgs['@libs/utils'].utf8ToBytes(plg33Text));
  results['PLG-33'] = {
    inputs: { text: plg33Text },
    expected: {
      bytes: plg33Bytes,
      roundTrip: pkgs['@libs/utils'].bytesToUtf8(Uint8Array.from(plg33Bytes)),
    },
  };

  // PLG-41: Storage with expiry
  const mmkvStore = makeInMemoryMmkv();
  const storageMod = loadTsModule('src/plugins/helpers/storage.ts', {
    cache: new Map(),
    mmkvStore,
  });
  const origNow = Date.now;
  try {
    Date.now = () => 1773576000000;
    const s = new storageMod.Storage('demo-plugin');
    s.set('plain', { a: 1 });
    s.set('ttl_alive', 'ok', 1773576000000 + 60000);
    s.set('ttl_expired', 'gone', 1773576000000 + 1000);
    const beforeExpiry = {
      plain: s.get('plain'),
      ttl_alive: s.get('ttl_alive'),
      ttl_expired: s.get('ttl_expired'),
      keys: s.getAllKeys(),
    };
    Date.now = () => 1773576000000 + 2000;
    const afterExpiry = {
      ttl_alive: s.get('ttl_alive'),
      ttl_expired: s.get('ttl_expired') ?? null,
      keys: s.getAllKeys(),
    };
    s.delete('plain');
    const afterDelete = s.getAllKeys();
    s.clearAll();
    const afterClear = s.getAllKeys();
    results['PLG-41'] = {
      inputs: { pluginId: 'demo-plugin', startMs: 1773576000000, advanceMs: 2000 },
      expected: { beforeExpiry, afterExpiry, afterDelete, afterClear },
    };
  } finally {
    Date.now = origNow;
  }

  // PLG-45: fetchNovel joins array scanlator values into comma-separated string
  const plg45SourceNovel = {
    path: 'novels/sample',
    name: 'Sample Novel',
    chapters: [
      { name: 'Ch 1', path: 'c1', scanlator: ['Group A', 'Group B'] },
      { name: 'Ch 2', path: 'c2', scanlator: 'Solo' },
      { name: 'Ch 3', path: 'c3' },
    ],
  };
  const plg45Mod = loadTsModule('src/services/plugin/fetch.ts', {
    cache: new Map(),
    pluginsMap: {
      scanlator_demo: {
        id: 'scanlator_demo',
        site: 'https://demo.invalid/',
        parseNovel: async () => ({
          ...plg45SourceNovel,
          chapters: plg45SourceNovel.chapters.map(c => ({ ...c })),
        }),
      },
    },
  });
  results['PLG-45'] = {
    inputs: {
      pluginId: 'scanlator_demo',
      novelPath: 'novels/sample',
      sourceNovel: plg45SourceNovel,
    },
    expected: await plg45Mod.fetchNovel('scanlator_demo', 'novels/sample'),
  };

  // PLG-44: resolveUrl
  const pluginFetchMod = loadTsModule('src/services/plugin/fetch.ts', {
    cache: new Map(),
    pluginsMap: {
      basic: { id: 'basic', site: 'https://basic.invalid/' },
      custom: {
        id: 'custom',
        site: 'https://custom.invalid/',
        resolveUrl: (p, isNovel) => `https://custom.invalid/${isNovel ? 'n' : 'c'}/${p}`,
      },
      throwing: {
        id: 'throwing',
        site: 'https://throw.invalid/',
        resolveUrl: () => {
          throw new Error('boom');
        },
      },
    },
  });
  const plg44Inputs = {
    cases: [
      { label: 'absolute', pluginId: 'basic', path: 'https://other.invalid/x', isNovel: true },
      { label: 'unknown_plugin', pluginId: 'missing', path: 'book/1', isNovel: true },
      { label: 'basic_site_prefix', pluginId: 'basic', path: 'book/1', isNovel: true },
      { label: 'custom_novel', pluginId: 'custom', path: 'slug', isNovel: true },
      { label: 'custom_chapter', pluginId: 'custom', path: 'ch1', isNovel: false },
      { label: 'throwing_fallback', pluginId: 'throwing', path: 'slug', isNovel: true },
    ],
  };
  results['PLG-44'] = {
    inputs: plg44Inputs,
    expected: Object.fromEntries(
      plg44Inputs.cases.map(c => [
        c.label,
        pluginFetchMod.resolveUrl(c.pluginId, c.path, c.isNovel),
      ]),
    ),
  };

  // PLG-49: isChallengeResponse
  const challengeMod = loadTsModule('src/plugins/helpers/challengeVerification.ts', {
    cache: new Map(),
  });
  const makeResp = (status, headers, body) => ({
    status,
    headers: {
      get: k => {
        const key = k.toLowerCase();
        return headers[key] ?? null;
      },
    },
    clone: () => ({ text: async () => body }),
  });
  const plg49Inputs = {
    cases: [
      { label: 'cf_mitigated_header', status: 403, headers: { 'cf-mitigated': 'challenge' }, body: '<html>ok</html>' },
      { label: 'cf_403_challenge_html', status: 403, headers: { server: 'cloudflare' }, body: '<title>Just a moment...</title>' },
      { label: 'cf_429_challenge_html', status: 429, headers: { server: 'cloudflare' }, body: '<title>Attention Required! | Cloudflare</title>' },
      { label: 'cf_503_ordinary_html', status: 503, headers: { server: 'cloudflare' }, body: '<title>Maintenance</title>' },
      { label: 'non_cf_403_challenge_html', status: 403, headers: { server: 'nginx' }, body: '<title>Just a moment...</title>' },
      { label: 'ok_200', status: 200, headers: { server: 'cloudflare' }, body: '<title>Just a moment...</title>' },
    ],
  };
  const plg49Expected = {};
  for (const c of plg49Inputs.cases) {
    plg49Expected[c.label] = await challengeMod.isChallengeResponse(
      makeResp(c.status, c.headers, c.body),
    );
  }
  results['PLG-49'] = { inputs: plg49Inputs, expected: plg49Expected };

  // PLG-51: challengeVerification cooldown with fake clock
  const origDateNow = Date.now;
  try {
    let now = 1773576000000;
    Date.now = () => now;
    challengeMod.resetChallengeVerificationForTests();
    const seen = [];
    const unsub = challengeMod.subscribeChallengeVerification(req => {
      if (req) seen.push(req);
    });
    const p1 = challengeMod.requestChallengeVerification('https://site.invalid/ch1', 'UA/1');
    const id1 = seen[0].id;
    challengeMod.completeChallengeVerification(id1, false);
    const firstResult = await p1;
    now += challengeMod.DECLINED_COOLDOWN_MS - 1;
    const duringCooldown = await challengeMod.requestChallengeVerification(
      'https://site.invalid/ch2',
      'UA/1',
    );
    now += 1;
    const p3 = challengeMod.requestChallengeVerification('https://site.invalid/ch3', 'UA/1');
    const id3 = seen[1].id;
    challengeMod.completeChallengeVerification(id3, true);
    const afterCooldown = await p3;
    unsub();
    challengeMod.resetChallengeVerificationForTests();
    results['PLG-51'] = {
      inputs: {
        startMs: 1773576000000,
        cooldownMs: challengeMod.DECLINED_COOLDOWN_MS,
        url: 'https://site.invalid/ch1',
      },
      expected: {
        firstResult,
        duringCooldown,
        afterCooldown,
        promptCount: seen.length,
      },
    };
  } finally {
    Date.now = origDateNow;
  }

  // BAK-22: getRestoreCompletionText using real src/i18n/translations.ts
  const restoreResultMod = loadTsModule('src/services/backup/restoreResult.ts', {
    cache: new Map(),
    locale: 'en',
  });
  const bak22Inputs = {
    cases: [
      {
        label: 'partial_corrupt',
        result: {
          novelCount: 5,
          failedNovelCount: 2,
          categoryCount: 3,
          failedCategoryCount: 1,
          settingsRestored: false,
          failedSectionCount: 1,
          pluginIds: ['alpha'],
          novelMappings: [],
          manifest: { sections: { library: true, plugins: true } },
        },
        missingPluginIds: ['alpha'],
      },
      {
        label: 'clean_library',
        result: {
          novelCount: 6,
          failedNovelCount: 0,
          categoryCount: 5,
          failedCategoryCount: 0,
          settingsRestored: true,
          failedSectionCount: 0,
          pluginIds: [],
          novelMappings: [],
          manifest: { sections: { library: true, plugins: false } },
        },
        missingPluginIds: [],
      },
      {
        label: 'clean_non_library',
        result: {
          novelCount: 0,
          failedNovelCount: 0,
          categoryCount: 0,
          failedCategoryCount: 0,
          settingsRestored: true,
          failedSectionCount: 0,
          pluginIds: [],
          novelMappings: [],
          manifest: { sections: { library: false, plugins: false } },
        },
        missingPluginIds: [],
      },
    ],
  };
  results['BAK-22'] = {
    inputs: bak22Inputs,
    expected: Object.fromEntries(
      bak22Inputs.cases.map(c => [
        c.label,
        restoreResultMod.getRestoreCompletionText(c.result, c.missingPluginIds),
      ]),
    ),
  };

  // BAK-48: signS3Request with fixed signingDate
  const s3SignerMod = loadTsModule('src/api/s3/signer.ts', { cache: new Map() });
  const bak48Inputs = {
    config: {
      endpoint: 'https://s3.example.invalid',
      bucket: 'lnreader-test',
      region: 'us-east-1',
      accessKeyId: 'TESTKEY',
      secretAccessKey: 'TESTSECRET',
      forcePathStyle: true,
    },
    signingDateIso: '2026-03-15T12:00:00.000Z',
    requests: [
      { label: 'put_backup', method: 'PUT', objectKey: 'backups/latest.zip' },
      { label: 'list_prefix', method: 'GET', query: { 'list-type': '2', prefix: 'backups/' } },
    ],
  };
  const bak48Expected = {};
  for (const req of bak48Inputs.requests) {
    bak48Expected[req.label] = await s3SignerMod.signS3Request({
      config: bak48Inputs.config,
      method: req.method,
      objectKey: req.objectKey,
      query: req.query,
      signingDate: new Date(bak48Inputs.signingDateIso),
    });
  }
  results['BAK-48'] = { inputs: bak48Inputs, expected: bak48Expected };

  // THM-09: findThemeById / transformThemeId
  const useThemeMod = loadModuleWithExport('src/hooks/persisted/useTheme.ts', [
    'findThemeById',
    'transformThemeId',
  ]);
  const thm09Inputs = {
    light_ids: [1, 8, 9, 10, 12, 14, 16, 18, 20, 100, 999],
    dark_ids: [2, 9, 10, 11, 13, 15, 17, 19, 21, 100, 999],
  };
  results['THM-09'] = {
    inputs: thm09Inputs,
    expected: {
      light: Object.fromEntries(
        thm09Inputs.light_ids.map(id => [
          String(id),
          {
            transformed_id: useThemeMod.__lnb_transformThemeId(id, false),
            selected_id: useThemeMod.__lnb_findThemeById(id, false).id,
          },
        ]),
      ),
      dark: Object.fromEntries(
        thm09Inputs.dark_ids.map(id => [
          String(id),
          {
            transformed_id: useThemeMod.__lnb_transformThemeId(id, true),
            selected_id: useThemeMod.__lnb_findThemeById(id, true).id,
          },
        ]),
      ),
    },
  };
}

addExtraRows()
  .then(() => {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2) + '\n', 'utf8');
    console.log(`Recorded ${Object.keys(results).length} LNReader TS rows to ${outPath}`);
  })
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
