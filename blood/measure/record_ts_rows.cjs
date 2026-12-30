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

const REPO_ROOT = path.resolve(__dirname, '../..');
const FIXTURE_PAGES = path.join(__dirname, 'fixture_pages');

const enStrings = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'src/i18n/languages/en/strings.json'), 'utf8'),
);
function lookupString(key, params) {
  const parts = key.split('.');
  let cur = enStrings;
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in cur) cur = cur[p];
    else return key;
  }
  if (typeof cur !== 'string') return key;
  if (!params) return cur;
  return cur.replace(/%\{(\w+)\}/g, (_, name) => (name in params ? String(params[name]) : `%{${name}}`));
}

const moduleCache = new Map();

function loadTsModule(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath);
  if (moduleCache.has(fullPath)) return moduleCache.get(fullPath).exports;
  const src = fs.readFileSync(fullPath, 'utf8');
  const { code } = babel.transformSync(src, {
    filename: fullPath,
    presets: [
      ['@babel/preset-env', { targets: { node: 'current' }, modules: 'commonjs' }],
      '@babel/preset-typescript',
    ],
  });
  const mod = { exports: {} };
  moduleCache.set(fullPath, mod);

  const customRequire = id => {
    if (id === '@i18n/translations' || id.endsWith('/i18n/translations')) {
      return { getString: lookupString, localization: 'en-US' };
    }
    if (id === '@utils/compareStrings' || id.endsWith('/utils/compareStrings')) {
      return loadTsModule('src/utils/compareStrings.ts');
    }
    if (id === '@screens/novel/utils/genres' || id.endsWith('/novel/utils/genres')) {
      return loadTsModule('src/screens/novel/utils/genres.ts');
    }
    if (id === '@utils/constants/languages' || id.endsWith('/constants/languages')) {
      return loadTsModule('src/utils/constants/languages.ts');
    }
    if (id === '@plugins/types' || id.endsWith('/plugins/types')) {
      return loadTsModule('src/plugins/types/index.ts');
    }
    // Pure helpers inside modules that also import native/Expo packages not run here:
    if (
      id === 'expo-file-system' ||
      id === 'expo-file-system/legacy' ||
      id === '@modules/native-file' ||
      id.endsWith('/modules/native-file') ||
      id === '@plugins/helpers/fetch' ||
      id.endsWith('/plugins/helpers/fetch')
    ) {
      return {};
    }
    return require(id);
  };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
  fn(mod.exports, customRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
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
const dateFormat = loadTsModule('src/utils/dateFormat.ts');
const parseChapterNumberMod = loadTsModule('src/utils/parseChapterNumber.ts');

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

const results = {
  // NOV-17: genres split on commas, trimmed, normalized key
  'NOV-17': {
    parsed_multi: genres.parseGenres(' Fantasy , Sci-Fi , , Adventure '),
    parsed_empty: genres.parseGenres(''),
    parsed_non_string: genres.parseGenres(null),
    genre_keys: {
      'Sci-Fi': genres.getGenreKey('Sci-Fi'),
      scifi: genres.getGenreKey('scifi'),
      'Slice of Life': genres.getGenreKey('Slice of Life'),
    },
  },
  // NOV-12: sniff image extension from magic bytes
  'NOV-12': {
    png: saveImage.sniffImageExtension(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    jpg: saveImage.sniffImageExtension(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])),
    gif: saveImage.sniffImageExtension(Buffer.from('GIF89a')),
    webp: saveImage.sniffImageExtension(Buffer.from('RIFF\x00\x00\x00\x00WEBP')),
    avif: saveImage.sniffImageExtension(Buffer.from('\x00\x00\x00\x18ftypavif')),
    bmp: saveImage.sniffImageExtension(Buffer.from('BM\x00\x00')),
    svg: saveImage.sniffImageExtension(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),
    unknown: saveImage.sniffImageExtension(new Uint8Array([0x01, 0x02, 0x03])) ?? null,
  },
  // DAT-18: parseChapterNumber rules
  'DAT-18': {
    basic: parseChapterNumberMod.parseChapterNumber('My Novel', 'Chapter 42'),
    decimal: parseChapterNumberMod.parseChapterNumber('My Novel', 'Ch. 12.5 Title'),
    alpha: parseChapterNumberMod.parseChapterNumber('My Novel', 'Chapter 7a'),
    extra: parseChapterNumberMod.parseChapterNumber('My Novel', 'Chapter 5 extra'),
    omake: parseChapterNumberMod.parseChapterNumber('My Novel', 'Chapter 5 omake'),
    special: parseChapterNumberMod.parseChapterNumber('My Novel', 'Chapter 5 special'),
    volume_stripped: parseChapterNumberMod.parseChapterNumber('My Novel', 'Vol. 3 Chapter 19'),
    explicit_override: parseChapterNumberMod.parseChapterNumber('My Novel', 'Prologue', 0),
    no_number: parseChapterNumberMod.parseChapterNumber('My Novel', 'Prologue'),
  },
  // LIB-18: library genre filtering and aggregation
  'LIB-18': {
    built_genres: libGenres.buildLibraryGenres([
      { genres: 'Fantasy, Sci-Fi' },
      { genres: 'scifi, Drama' },
      { genres: null },
    ]),
    filtered_include_exclude: libGenres.filterNovelsByGenres(
      [
        { id: 1, genres: 'Fantasy, Adventure' },
        { id: 2, genres: 'Fantasy, Drama' },
        { id: 3, genres: 'Sci-Fi, Adventure' },
      ],
      { included: ['fantasy'], excluded: ['drama'] },
    ),
  },
  // LIB-50: pinnedFirst preserves relative order (non-id-ordered input) and getPinTargets
  'LIB-50': {
    pinned_first: pinned.pinnedFirst(
      [{ id: 4 }, { id: 2 }, { id: 3 }, { id: 1 }],
      new Set([1, 2]),
    ),
    pin_targets_mixed: pinned.getPinTargets([1, 2, 99], [1, 2, 3], [1]),
    pin_targets_all_pinned: pinned.getPinTargets([1, 3], [1, 2, 3], [1, 3]),
  },
  // BRW-04: buildSourceEntries search filtering
  'BRW-04': {
    matched: browseEntries.buildSourceEntries({
      installedPlugins: samplePlugins,
      pinnedPluginIds: [],
      searchText: 'alpha',
      showAniList: true,
      showMyAnimeList: true,
    }),
    no_match: browseEntries.buildSourceEntries({
      installedPlugins: samplePlugins,
      pinnedPluginIds: [],
      searchText: 'nonexistent-source',
      showAniList: true,
      showMyAnimeList: true,
    }),
  },
  // BRW-06: buildSourceEntries language-then-name ordering
  'BRW-06': browseEntries.buildSourceEntries({
    installedPlugins: [
      { id: 'z-en', name: 'Zebra', lang: 'English', version: '1.0.0', site: 'https://z.invalid', hasUpdate: false },
      { id: 'a-fr', name: 'Alpha FR', lang: 'Français', version: '1.0.0', site: 'https://af.invalid', hasUpdate: false },
      { id: 'a-en', name: 'Alpha EN', lang: 'English', version: '1.0.0', site: 'https://ae.invalid', hasUpdate: false },
      { id: 'b-ar', name: 'Beta AR', lang: 'العربية', version: '1.0.0', site: 'https://ba.invalid', hasUpdate: false },
    ],
    lastUsedPluginId: 'z-en',
    pinnedPluginIds: ['a-en'],
    searchText: '',
    showAniList: true,
    showMyAnimeList: true,
  }),
  // PLG-01: buildPluginEntries grouping (updates, installed, available)
  'PLG-01': browseEntries.buildPluginEntries({
    availablePlugins,
    installedPlugins: samplePlugins,
    searchText: '',
  }),
  // BG-53: estimateSchedule across weekly, sparse/few-chapter, and hiatus histories
  'BG-53': {
    weekly_estimate: weeklyEst,
    sparse_few_chapters: releaseSchedule.estimateSchedule(
      [{ releaseTime: '2026-03-10' }, { releaseTime: '2026-03-01' }],
      today,
    ),
    hiatus_gap: releaseSchedule.estimateSchedule(
      [
        { releaseTime: '2026-03-14' },
        { releaseTime: '2026-03-07' },
        { releaseTime: '2026-02-28' },
        { releaseTime: '2025-12-01' },
        { releaseTime: '2025-11-24' },
      ],
      today,
    ),
  },
  // BG-54: detectPattern on weekday, monthly, twice-monthly, and batch histories
  'BG-54': {
    weekdays: releaseSchedule.detectPattern(
      ['2026-03-13', '2026-03-11', '2026-03-09', '2026-03-06', '2026-03-04', '2026-03-02'].map(releaseSchedule.parseDay),
      ['2026-03-13', '2026-03-11', '2026-03-09', '2026-03-06', '2026-03-04', '2026-03-02'].map(releaseSchedule.parseDay),
      2,
    ),
    monthly: releaseSchedule.detectPattern(
      ['2026-03-15', '2026-02-15', '2026-01-15', '2025-12-15'].map(releaseSchedule.parseDay),
      ['2026-03-15', '2026-02-15', '2026-01-15', '2025-12-15'].map(releaseSchedule.parseDay),
      30,
    ),
    twice_monthly: releaseSchedule.detectPattern(
      ['2026-03-15', '2026-03-01', '2026-02-15', '2026-02-01'].map(releaseSchedule.parseDay),
      ['2026-03-15', '2026-03-01', '2026-02-15', '2026-02-01'].map(releaseSchedule.parseDay),
      15,
    ),
    batches: releaseSchedule.detectPattern(
      ['2026-03-12', '2026-03-11', '2026-03-10', '2026-02-26', '2026-02-25', '2026-02-24'].map(releaseSchedule.parseDay),
      [
        '2026-03-12', '2026-03-11', '2026-03-10',
        '2026-02-26', '2026-02-25', '2026-02-24',
        '2026-02-12', '2026-02-11', '2026-02-10',
      ].map(releaseSchedule.parseDay),
      1,
    ),
  },
  // BG-55: nextCheck backoff after a long silence
  'BG-55': {
    silent_60_days_next_check: releaseSchedule.formatDay(
      releaseSchedule.nextCheck(
        releaseSchedule.estimateSchedule(
          [
            { releaseTime: '2026-01-14' },
            { releaseTime: '2026-01-07' },
            { releaseTime: '2025-12-31' },
            { releaseTime: '2025-12-24' },
          ],
          today,
        ),
        today,
      ),
    ),
    fixed_never_backs_off: releaseSchedule.formatDay(
      releaseSchedule.nextCheck(
        releaseSchedule.fixedSchedule(7, releaseSchedule.parseDay('2026-01-14')),
        today,
      ),
    ),
  },
  // BAK-02: resolveBackupOptions / hasSelected / areAllSelected
  'BAK-02': {
    defaults: backupOptions.DEFAULT_BACKUP_OPTIONS,
    no_library_clears_downloads: backupOptions.resolveBackupOptions({
      library: false,
      settings: true,
      plugins: false,
      downloadedFiles: true,
    }),
    has_any_false: backupOptions.hasSelectedBackupOption({
      library: false,
      settings: false,
      plugins: false,
      downloadedFiles: false,
    }),
    all_selected_true: backupOptions.areAllBackupOptionsSelected(backupOptions.DEFAULT_BACKUP_OPTIONS),
  },
  // RDS-38: formatSnippet (prettier standalone CSS and JS)
  'RDS-38': {
    css: formatSnippetMod.formatSnippet('body{color:red;margin:0}', 'css'),
    js: formatSnippetMod.formatSnippet('const x=1+2;console.log("hi")', 'js'),
  },
  // RDS-42: composeCSS and composeJS
  'RDS-42': {
    css: customCode.composeCSS([
      { name: 'a', code: 'p { color: red; }', lang: 'css', active: true },
      { name: 'b', code: 'p { color: blue; }', lang: 'css', active: false },
    ]),
    js: customCode.composeJS([
      { name: 'active-js', code: 'window.test = 1;', lang: 'js', active: true },
      { name: 'off-js', code: 'window.off = 2;', lang: 'js', active: false },
    ]),
  },
  // RDS-48: applyTextModifications (literal + regex + invalid flags)
  'RDS-48': {
    modified: customCode.applyTextModifications(
      '<p>Hello foo 123 ؟ ।</p>',
      ['foo '],
      { '/\\d+/g': '#' },
    ),
    invalid_regex_flags_safe: customCode.applyTextModifications(
      'keep me',
      [],
      { '/keep/z': 'gone' },
    ),
  },
  // TTS-15: split chapter HTML into readable paragraphs
  'TTS-15': {
    en_queue: sampleQueue,
    ar_queue: ttsQueue.buildTtsQueueFromHtml(arHtml),
  },
  // TTS-16: normalize spoken text including Arabic ؟ and Devanagari ।
  'TTS-16': Object.fromEntries(ttsInputs.map(t => [t, ttsQueue.normalizeTtsText(t)])),
  // RDR-02: sanitize chapter HTML (keep allowed tags/attrs, strip script/onerror/javascript:)
  'RDR-02': {
    sanitized_en: sanitize.sanitizeChapterText('synthetic-fixture', 'Chronicle', 'Ch 1', enHtml),
    stripped_script: sanitize.sanitizeChapterText(
      'synthetic-fixture',
      'Chronicle',
      'Ch 1',
      '<p onclick="evil()">Safe?</p><script>alert(1)</script><a href="javascript:alert(2)">bad</a>',
    ),
    empty_fallback: sanitize.sanitizeChapterText('synthetic-fixture', 'Chronicle', 'Ch 1', ''),
  },
  // LOC-07: formatDate outputs using chosen format or locale short format (non-relative)
  'LOC-07': {
    formatted_fixed_date: Object.fromEntries(
      dateFormat.DATE_FORMATS.map(fmt => [
        fmt,
        dateFormat.formatDate('2026-03-15T12:00:00.000Z', fmt, false, '2026-03-15T12:00:00.000Z'),
      ]),
    ),
    invalid_date_passthrough: dateFormat.formatDate('not-a-date', 'YYYY-MM-DD', false),
  },
  // LOC-09: source language codes map to native language names
  'LOC-09': {
    mapping: languages.languagesMapping,
    multi_display: languages.getLocaleLanguageName('Multi'),
    en_display: languages.getLocaleLanguageName('English'),
  },
  // SET-13: available date format options
  'SET-13': {
    formats: dateFormat.DATE_FORMATS,
    formatted_fixed_date: Object.fromEntries(
      dateFormat.DATE_FORMATS.map(fmt => [
        fmt,
        dateFormat.formatDate('2026-03-15T12:00:00.000Z', fmt, false, '2026-03-15T12:00:00.000Z'),
      ]),
    ),
  },
};

const outPath = process.argv[2] || path.join(__dirname, 'baseline', 'ts_rows.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(results, null, 2) + '\n', 'utf8');
console.log(`Recorded ${Object.keys(results).length} LNReader TS rows to ${outPath}`);
