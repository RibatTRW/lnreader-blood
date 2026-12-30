// Asks LNReader's own code and this part the same questions and prints every answer that differs.
//
// usage: HERMES=<program> node compare.mjs [i18n folder]     after `pnpm install` in the repository's root
//
// HERMES is the `hermes` program from https://github.com/facebook/hermes/releases (hermes-cli-linux). It
// reads the dates sources write, because Node reads some shapes that LNReader's engine does not.
// The folder is ../../../../src/i18n when absent. Give a changed copy after import_strings.py has read it,
// to prove an update from Crowdin. LNReader's modules run as they are; only Android's side is replaced:
// the storage, the phone's language, and Hermes's Intl, whose dates a phone has to answer.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const blood = fileURLToPath(new URL('../../../', import.meta.url));
const root = resolve(blood, '..');
const i18n = resolve(process.argv[2] ?? join(root, 'src/i18n'));
const zones = [
  'UTC',
  'Asia/Singapore',
  'America/New_York',
  'Asia/Kathmandu',
  'Australia/Lord_Howe',
  'Pacific/Apia',
];

if (process.argv[3] !== 'one-zone') {
  if (!process.env.HERMES) throw new Error('name the hermes program in HERMES');
  const work = mkdtempSync(join(tmpdir(), 'words-'));
  let failed = false;
  try {
    const program = join(work, 'compare');
    const part = join(blood, 'parts/words');
    cpSync(join(part, 'tools/compare'), join(work, 'words'), {
      recursive: true,
    });
    for (const name of readdirSync(part)) {
      if (
        name.endsWith('.blood') &&
        !['package.blood', 'words.blood'].includes(name)
      )
        cpSync(join(part, name), join(work, 'words', name));
    }
    const toolchain = readFileSync(
      join(blood, 'workspace.blood'),
      'utf8',
    ).match(/toolchain: .*/)[0];
    writeFileSync(
      join(work, 'workspace.blood'),
      `Workspace {\n    ${toolchain}\n    members: ["words"]\n}\n`,
    );
    execFileSync(
      process.env.BLOOD ?? 'blood',
      ['build', 'words.main', '--release', '-o', program],
      { cwd: work, stdio: ['ignore', 'ignore', 'inherit'] },
    );
    const runs = zones.map(
      TZ =>
        new Promise(done => {
          const run = spawn(
            process.execPath,
            [fileURLToPath(import.meta.url), i18n, 'one-zone', program],
            {
              stdio: ['ignore', 'pipe', 'inherit'],
              env: { ...process.env, TZ },
            },
          );
          let said = '';
          run.stdout.on('data', part => (said += part));
          run.on('close', status => done({ said, status }));
        }),
    );
    for (const { said, status } of await Promise.all(runs)) {
      process.stdout.write(said);
      failed ||= status !== 0;
    }
  } finally {
    rmSync(work, { recursive: true });
  }
  process.exit(failed ? 1 : 0);
}

// --- LNReader's side ---

const require = createRequire(join(root, 'package.json'));
const babel = require('@babel/core');
const { NovelStatus } = load('src/plugins/types/index.ts', {});
let saved = '';
let device = [];

/** Runs one of LNReader's TypeScript files as it is, with `given` in place of what it imports. */
function load(file, given, from = root) {
  const path = resolve(from, file);
  const { code } = babel.transformSync(readFileSync(path, 'utf8'), {
    filename: path,
    babelrc: false,
    configFile: false,
    presets: [require.resolve('@babel/preset-typescript')],
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  const module = { exports: {} };
  const find = name => {
    if (name in given) return given[name];
    if (name.startsWith('./languages/'))
      return JSON.parse(readFileSync(join(i18n, name), 'utf8'));
    return require(name);
  };
  new Function('module', 'exports', 'require', 'Intl', code)(
    module,
    module.exports,
    find,
    NO_INTL,
  );
  return module.exports;
}
// The port's program has no Android either, so both sides fall back; a phone compares the short dates.
var NO_INTL = {
  DateTimeFormat: class {
    constructor() {
      throw new RangeError('no Android');
    }
  },
};

/** LNReader as it starts with this language. dayjs keeps the language in one place, so it starts anew. */
function start(savedLocale, deviceLocale) {
  for (const key of Object.keys(require.cache))
    if (key.includes('/dayjs/')) delete require.cache[key];
  saved = savedLocale;
  device = deviceLocale ? [{ languageTag: deviceLocale }] : [];
  const translations = load(
    'translations.ts',
    {
      '@utils/mmkv/mmkv': { MMKVStorage: { getString: () => saved } },
      'expo-localization': { getLocales: () => device },
      '@utils/showToast': {},
      './types': {},
    },
    i18n,
  );
  const given = {
    '@i18n/translations': translations,
    '@plugins/types': { NovelStatus },
  };
  return {
    ...translations,
    ...load('src/utils/dateFormat.ts', given),
    ...load('src/utils/translateEnum.ts', given),
    ...load('src/utils/constants/languages.ts', given),
    dayjs: require('dayjs'),
  };
}

// --- The questions ---

const questions = [];
const answers = [];
let app;
let who;
const ask = (op, args, answer) => {
  questions.push(JSON.stringify([op, ...who, ...args.map(String)]));
  answers.push(answer);
};

const flat = (tree, at = '') =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'object'
      ? [[at + key, value], ...flat(value, `${at}${key}.`)]
      : [[at + key, value]],
  );
const english = flat(
  JSON.parse(readFileSync(join(i18n, 'languages/en/strings.json'), 'utf8')),
);
const counted = english
  .filter(([, v]) => typeof v === 'object' && 'other' in v)
  .map(([key]) => key);
const texts = english.filter(
  ([key, v]) =>
    typeof v === 'string' && !counted.includes(key.replace(/\.\w+$/, '')),
);
const namesIn = text =>
  [...text.matchAll(/(?:\{\{|%\{)(.*?)(?:\}\}?)/g)].map(m => m[1]);

const tags = [
  ...readFileSync(join(i18n, 'translations.ts'), 'utf8').matchAll(
    /^import (\w+) from '\.\/languages\/(\w+)\//gm,
  ),
].map(
  ([, name]) => ({ ptBr: 'pt-BR', zhCn: 'zh-CN', zhTw: 'zh-TW' })[name] ?? name,
);
// Languages a phone may report that are in no file, or in one only by their first part.
const others = [
  'de-AT',
  'en-GB',
  'es-419',
  'pt-PT',
  'zh-Hans-CN',
  'zh-TW-x',
  'nb-NO',
  'no-NO',
  'th-TH',
  'ar-EG',
  'he-IL',
  'iw-IL',
  'PT-br',
  'sr-Latn-RS',
  'fil',
  '-',
  'x',
];
const plain = process.env.TZ === zones[0];

const at = (...parts) => new Date(...parts).getTime();
const now = at(2024, 2, 13, 15, 30, 20, 7);
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const near = [
  -8, -7, -6.7, -6, -5, -2, -1.7, -1, -0.7, -0.5, 0, 0.3, 0.5, 1, 1.4, 2, 5, 6,
  6.4, 7, 8,
].map(d => Math.round(now + d * DAY));
const formats = [
  'LT',
  'LTS',
  'L',
  'LL',
  'LLL',
  'LLLL',
  'l',
  'll',
  'lll',
  'llll',
  'MMMM YYYY',
  'D',
  'dd',
  'ddd',
  'dddd',
  'd',
  'MMM',
  'MMMM',
  'D MMM',
  'Do MMMM',
  'D [x] MMMM',
  'D[a]  [b]MMM MMMM',
  'D []MMMM',
  'DMMMM',
  'D [[] MMMM',
  'YYYY-MM-DD HH:mm:ss.SSS Z ZZ',
  'YY M h hh a A H m s',
  'YYYYY YYY Y MMMMM ddddd SS S SSSS',
  '[LT] LT [',
  'YYYY-MM-DD_HH_mm',
  'mm:ss LTSS',
  'é[ü]ñ',
];
const settings = app0().DATE_FORMATS;
function app0() {
  return start('en', '');
}

for (const tag of [...tags, ...others]) {
  for (const [savedLocale, deviceLocale] of tag === 'x'
    ? [
        ['', ''],
        ['de', 'fr'],
        ['', 'fr'],
      ]
    : [[tag, 'fr']]) {
    who = [savedLocale, deviceLocale];
    app = start(savedLocale, deviceLocale);
    const { getString, dayjs } = app;
    if (plain) {
      ask(
        'rtl',
        [],
        String(
          app.i18n.locale.startsWith('ar') || app.i18n.locale.startsWith('he'),
        ),
      );
      for (const [key, text] of texts) {
        const names = namesIn(text);
        ask('get', [key], getString(key));
        // A value with a dollar sign, one that looks like a placeholder, and an empty one.
        const fills = Object.fromEntries(
          names.map((name, i) => [
            name,
            ['$& 5', `%{${names.at(-1)}}`, ''][i % 3],
          ]),
        );
        if (names.length)
          ask(
            'get',
            [key, ...Object.entries(fills).flat()],
            getString(key, fills),
          );
      }
      for (const key of counted)
        for (const count of [0, 1, 2, 3, 5, 11, 21, 1234, -1]) {
          ask('count', [key, count], getString(key, { count }));
          const fills = { total: 9, warnings: 'a, b' };
          ask(
            'count',
            [key, count, ...Object.entries(fills).flat()],
            getString(key, { count, ...fills }),
          );
        }
      for (const status of [
        ...Object.values(NovelStatus),
        '',
        'ongoing',
        'Anything',
      ])
        ask('status', [status], app.translateNovelStatus(status));
      for (const name of [...app.languages, 'Klingon'])
        ask('source_language', [name], app.getLocaleLanguageName(name));
      ask('week_start', [], String(dayjs.Ls[dayjs.locale()]?.weekStart ?? 0));
      dayjs.monthsShort().forEach((name, i) => ask('month_short', [i], name));
      // Every number each unit can say, on both sides of now.
      const spans = [];
      for (let s = 0; s <= 95; s++) spans.push(s * 1e3 + 499, s * 1e3 + 500);
      for (let m = 1; m <= 95; m++) spans.push(m * 60e3, m * 60e3 + 30e3);
      for (let h = 1; h <= 40; h++) spans.push(h * HOUR, h * HOUR + HOUR / 2);
      for (let d = 1; d <= 800; d++) spans.push(d * DAY + 1e3);
      for (let y = 1; y <= 420; y++) spans.push(Math.round(y * 365.2425 * DAY));
      for (const span of spans)
        for (const ms of [now - span, now + span])
          ask('from_now', [ms, now], dayjs(ms).from(now));
    }
    for (const ms of near) {
      const day = dayjs(ms).format('YYYY-MM-DD');
      for (const setting of settings)
        for (const relative of [true, false]) {
          ask(
            'date_at',
            [ms, setting, relative, now],
            app.formatDate(ms, setting, relative, now),
          );
          ask(
            'date',
            [day, setting, relative, now],
            app.formatDate(day, setting, relative, now),
          );
        }
    }
    for (const setting of settings)
      ask('label', [setting, now], app.getDateFormatLabel(setting, now));
    for (const text of ['', 'soon', '3 days ago'])
      ask(
        'date',
        [text, 'default', true, now],
        app.formatDate(text, 'default', true, now),
      );
    for (let i = 0; i < 24; i++) {
      const ms = at(2024, i % 12, 1 + i, i, i * 2, 59 - i, i);
      for (const format of formats)
        ask('format', [ms, format], dayjs(ms).format(format));
    }
    for (const ms of [
      now - 40 * DAY,
      now - 61 * DAY - 1,
      at(2024, 0, 31),
      at(2023, 1, 28),
      at(1999, 11, 31),
      at(2030, 6, 1),
    ]) {
      ask('from_now', [ms, now], dayjs(ms).from(now));
      ask('from_now', [ms, at(2024, 1, 29)], dayjs(ms).from(at(2024, 1, 29)));
    }
  }
}

// Dates as sources write them, read by the same dayjs inside Hermes.
who = ['en', ''];
app = start('en', '');
ask(
  'source_languages',
  [],
  Object.entries(app.languagesMapping)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n'),
);
const written = [
  '',
  ' ',
  '2024',
  '2024-1',
  '2024-01',
  '202401',
  '20240105',
  '2024-1-5',
  '2024/01/05',
  '2024-01-05 7:30',
  '2024-01-05T07:30:15',
  '2024-01-05 07:30:15.5',
  '2024-01-05 07:30:15.123456',
  '2024-01-05T07:30:00Z',
  '2024-01-05T07:30:00z',
  '2024-01-05T07:30:15.123Z',
  '2024-01-05T07:30:00+08:00',
  '2024-01-05T07:30:00-0330',
  '2024-13-01',
  '2024-02-31',
  '2024-0-5',
  '2024-05-00',
  '2024-01-05 25:61:61',
  '0050-01-02',
  '0000-01-01',
  '9999-12-31',
  '2024-01-05Z',
  '+002024-01-05T00:00:00Z',
  '-000001-01-01T00:00:00Z',
  '2024-01-05t7',
  '2024-01-05\u00a07:30',
  '2024-01-05 ',
  '2024-01-05x',
  '24-01-05',
  'Mon Jul 15 2019 14:33:22 GMT-0700 (PDT)',
  'Mon, 15 Jul 2019 14:33:22 GMT',
  'Fri, 05 Jan 2024 07:30:00 +0530',
  'Fri Jan 05 2024',
  'Fri, 05 Jan 2024 07:30:00 EST',
  'Fri, 5 Jan 2024 07:30:00',
  'yesterday',
  '3 days ago',
  'Hôm nay',
  '2024年1月5日',
  '1704412800',
  '20240105123456',
  '2024-01-05T07:30:15:9',
  '2024-1-5/3',
  '+24-01-05',
  '2024-01-05T07:30:15.123456Z',
  '2024-01-05T07:30:00+8:00',
  '2024-01-05 7:30 PM',
  'Fri 5 January 2024',
  'Friday, January 5, 2024',
  'Fri Jan 5, 2024 7:30:00',
  'Fri, 05-Jan-2024 07:30:00 GMT',
  'Fri, 05 Jan 2024 07:30:00 UTC',
  'Fri é Jan 5 2024',
  'Fri Jan 05 24',
  'January 5, 2024',
  '5 Jan 2024',
  '2024-01-05T07:30',
  '2024-01-05T07',
  '2024-01-05T07:30:61',
  '2024-1-5T7:3Z',
  'Mon',
  'Monday',
  'Fri Jan',
  'Sat Mar 30 2024 02:30:00 CDT+0700',
  'Sat Mar 30 2024 02:30:00 +07',
  'Tue, 31 Feb 2024 24:00:00',
  '1704412800000Z',
  'Jan 5, 2024',
  'Dec 30, 2026',
  '30/12/2024',
  '12/30/2024',
  '2024.01.05',
  '5 hours ago',
];
const work = mkdtempSync(join(tmpdir(), 'words-'));
const script = join(work, 'read.js');
writeFileSync(
  script,
  `${readFileSync(require.resolve('dayjs'), 'utf8')}
;${JSON.stringify(written)}.forEach(function (text) { print(globalThis.dayjs(text).valueOf()); });`,
);
const read = execFileSync(process.env.HERMES, [script], {
  encoding: 'utf8',
}).split('\n');
const { REGEX_PARSE } = await import(
  join(root, 'node_modules/dayjs/esm/constant.js')
);
written.forEach((text, i) => {
  // dayjs reads these itself, so both engines agree but for the zone. There Hermes is wrong and Node is
  // asked: Hermes takes a zone's present standard time for all years, and an hour for every summer time.
  const own = REGEX_PARSE.test(text) && !/z$/i.test(text);
  const ms = own ? String(app.dayjs(text).valueOf()) : read[i];
  ask('parse', [text], ms === 'NaN' ? 'none' : ms);
});
// Across a year of clock changes, a quarter of an hour at a time.
for (let q = 0; q < 366 * 96; q++) {
  const text = new Date(Date.UTC(2024, 0, 1) + q * 15 * 60e3)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ');
  ask('parse', [text], String(app.dayjs(text).valueOf()));
}

// --- The port's side ---

const asked = join(work, 'questions');
writeFileSync(asked, questions.join('\n'));
const run = spawnSync('sh', ['-c', '"$0" < "$1"', process.argv[4], asked], {
  maxBuffer: 2 ** 30,
  encoding: 'utf8',
});
rmSync(work, { recursive: true });
if (run.status !== 0) {
  console.error(run.stderr.slice(0, 2000));
  process.exit(1);
}
const told = run.stdout
  .split('\n')
  .slice(0, -1)
  .map(line => JSON.parse(line));
if (told.length !== answers.length)
  throw new Error(`${questions.length} questions, ${told.length} answers`);
const kinds = {};
let wrong = 0;
answers.forEach((answer, i) => {
  const op = JSON.parse(questions[i])[0];
  const kind = (kinds[op] ??= { asked: 0, differ: 0 });
  kind.asked += 1;
  if (told[i] === answer) return;
  kind.differ += 1;
  wrong += 1;
  if (wrong <= 200)
    console.log(
      `${process.env.TZ} ${questions[i]}\n  LNReader ${JSON.stringify(answer)}\n  port     ${JSON.stringify(told[i])}`,
    );
});
console.log(
  `${process.env.TZ}: ${tags.length} languages, ${answers.length} answers, ${wrong} differ`,
);
for (const [op, { asked: n, differ }] of Object.entries(kinds))
  console.log(`  ${op}: ${n}, ${differ} differ`);
process.exit(wrong ? 1 : 0);
