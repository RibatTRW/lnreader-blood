#!/usr/bin/env node
/**
 * Execute real LNReader 40443a6c TypeScript functions (via @babel/core)
 * and emit JSON outputs keyed by exact parity-inventory row id.
 *
 * No hand-typed expected values: every value below is returned directly
 * by LNReader's own source module running on deterministic synthetic inputs.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');

const REPO_ROOT = path.resolve(__dirname, '../..');
const FIXTURE_PAGES = path.join(__dirname, 'fixture_pages');

// Minimal stub for @i18n/translations used by sanitizeChapterText / languages.ts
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

function loadTsModule(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const { code } = babel.transformSync(src, {
    filename: fullPath,
    presets: [
      ['@babel/preset-env', { targets: { node: 'current' }, modules: 'commonjs' }],
      '@babel/preset-typescript',
    ],
  });
  const mod = { exports: {} };
  const customRequire = id => {
    if (id === '@i18n/translations' || id.endsWith('/i18n/translations')) {
      return { getString: lookupString, localization: 'en-US' };
    }
    return require(id);
  };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
  fn(mod.exports, customRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

const genres = loadTsModule('src/screens/novel/utils/genres.ts');
const ttsQueue = loadTsModule('src/screens/reader/utils/ttsQueue.ts');
const sanitize = loadTsModule('src/screens/reader/utils/sanitizeChapterText.ts');
const languages = loadTsModule('src/utils/constants/languages.ts');
const dateFormat = loadTsModule('src/utils/dateFormat.ts');
const appJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'app.json'), 'utf8'));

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
  // TTS-15: split chapter HTML into readable paragraphs
  'TTS-15': {
    en_queue: sampleQueue,
    ar_queue: ttsQueue.buildTtsQueueFromHtml(arHtml),
  },
  // TTS-16: normalize spoken text including Arabic ؟ and Devanagari ।
  'TTS-16': Object.fromEntries(ttsInputs.map(t => [t, ttsQueue.normalizeTtsText(t)])),
  // TTS-18: progress percentage by character length share (100% at end)
  'TTS-18': {
    queue: sampleQueue,
    progress_by_index: sampleQueue.map((_, i) => ttsQueue.ttsQueueProgress(sampleQueue, i)),
    empty_queue_progress: ttsQueue.ttsQueueProgress([], 0),
  },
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
  // APP-17 / APP-19 / APP-20: exact app.json android network & permission declarations
  'APP-17': {
    usesCleartextTraffic:
      appJson.expo.plugins
        ?.find(p => Array.isArray(p) && p[0] === 'expo-build-properties')?.[1]?.android
        ?.usesCleartextTraffic ?? null,
  },
  'APP-19': {
    permissions: appJson.expo.android.permissions ?? [],
  },
  'APP-20': {
    blockedPermissions: appJson.expo.android.blockedPermissions ?? [],
  },
};

const outPath = process.argv[2] || path.join(__dirname, 'baseline', 'ts_rows.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(results, null, 2) + '\n', 'utf8');
console.log(`Recorded ${Object.keys(results).length} LNReader TS/app.json rows to ${outPath}`);
