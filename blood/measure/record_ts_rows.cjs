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
    if (id === '@plugins/pluginManager' || id.endsWith('/plugins/pluginManager')) {
      return { INSTALLED_PLUGINS_KEY: 'INSTALLED_PLUGINS' };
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
    if (id === '@plugins/types' || id.endsWith('/plugins/types')) {
      return loadTsModule('src/plugins/types/index.ts', opts);
    }
    if (id === '@utils/compareVersion' || id.endsWith('/utils/compareVersion')) {
      return loadTsModule('src/utils/compareVersion.ts', opts);
    }
    if (id === '@utils/parseChapterNumber' || id.endsWith('/utils/parseChapterNumber')) {
      return loadTsModule('src/utils/parseChapterNumber.ts', opts);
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
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(results, null, 2) + '\n', 'utf8');
console.log(`Recorded ${Object.keys(results).length} LNReader TS rows to ${outPath}`);
