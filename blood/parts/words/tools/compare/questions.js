// What `../compare.mjs` asks, with LNReader's answers. It runs inside Hermes, LNReader's own engine, so
// dates are read and moved to a time zone as on a phone. `world`, `ZONE` and the modules come from there.
//
// It prints each question and its answer on two lines.

// The port's program has no Android either, so both sides fall back; a phone compares the short dates.
globalThis.Intl = {
  DateTimeFormat: class {
    constructor() {
      throw new RangeError('no Android');
    }
  },
};

/** LNReader as it starts with this language. dayjs keeps the language in one place, so all starts anew. */
function start(saved, device) {
  const load = world({
    '@utils/mmkv/mmkv': { MMKVStorage: { getString: () => saved } },
    'expo-localization': {
      getLocales: () => (device ? [{ languageTag: device }] : []),
    },
    '@utils/showToast': {},
  });
  return {
    ...load('@i18n/translations'),
    ...load('@utils/dateFormat'),
    ...load('@utils/translateEnum'),
    ...load('@utils/constants/languages'),
    NovelStatus: load('@plugins/types').NovelStatus,
    dayjs: load('dayjs'),
  };
}

let app;
let who;
const ask = (op, args, answer) => {
  print(JSON.stringify([op, ...who, ...args.map(String)]));
  print(JSON.stringify(answer));
};

const flat = (tree, at = '') =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'object'
      ? [[at + key, value], ...flat(value, `${at}${key}.`)]
      : [[at + key, value]],
  );
const english = flat(start('en', '').i18n.translations.en);
const counted = english
  .filter(([, v]) => typeof v === 'object' && 'other' in v)
  .map(([key]) => key);
const texts = english.filter(
  ([key, v]) =>
    typeof v === 'string' && !counted.includes(key.replace(/\.\w+$/, '')),
);
const namesIn = text =>
  [...text.matchAll(/(?:\{\{|%\{)(.*?)(?:\}\}?)/g)].map(m => m[1]);

// The languages LNReader itself registers.
const tags = Object.keys(start('en', '').i18n.translations);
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
const plain = ZONE === 'UTC';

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
const settings = start('en', '').DATE_FORMATS;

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
        if (names.length) {
          ask(
            'get',
            [key, ...Object.entries(fills).flat()],
            getString(key, fills),
          );
        }
      }
      for (const key of counted) {
        for (const count of [0, 1, 2, 3, 5, 11, 21, 1234, -1]) {
          ask('count', [key, count], getString(key, { count }));
          const fills = { total: 9, warnings: 'a, b' };
          ask(
            'count',
            [key, count, ...Object.entries(fills).flat()],
            getString(key, { count, ...fills }),
          );
        }
      }
      for (const status of [
        ...Object.values(app.NovelStatus),
        '',
        'ongoing',
        'Anything',
      ]) {
        ask('status', [status], app.translateNovelStatus(status));
      }
      for (const name of [...app.languages, 'Klingon']) {
        ask('source_language', [name], app.getLocaleLanguageName(name));
      }
      ask('week_start', [], String(dayjs.Ls[dayjs.locale()]?.weekStart ?? 0));
      dayjs.monthsShort().forEach((name, i) => ask('month_short', [i], name));
      // Every number each unit can say, on both sides of now.
      const spans = [];
      for (let s = 0; s <= 95; s++) spans.push(s * 1e3 + 499, s * 1e3 + 500);
      for (let m = 1; m <= 95; m++) spans.push(m * 60e3, m * 60e3 + 30e3);
      for (let h = 1; h <= 40; h++) spans.push(h * HOUR, h * HOUR + HOUR / 2);
      for (let d = 1; d <= 800; d++) spans.push(d * DAY + 1e3);
      for (let y = 1; y <= 420; y++) spans.push(Math.round(y * 365.2425 * DAY));
      for (const span of spans) {
        for (const ms of [now - span, now + span]) {
          ask('from_now', [ms, now], dayjs(ms).from(now));
        }
      }
    }
    for (const ms of near) {
      const day = dayjs(ms).format('YYYY-MM-DD');
      for (const setting of settings) {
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
    }
    for (const setting of settings) {
      ask('label', [setting, now], app.getDateFormatLabel(setting, now));
    }
    for (const text of ['', 'soon', '3 days ago']) {
      ask(
        'date',
        [text, 'default', true, now],
        app.formatDate(text, 'default', true, now),
      );
    }
    for (let i = 0; i < 24; i++) {
      const ms = at(2024, i % 12, 1 + i, i, i * 2, 59 - i, i);
      for (const format of formats) {
        ask('format', [ms, format], dayjs(ms).format(format));
      }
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

// Dates as sources write them.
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
const parse = text => {
  const ms = app.dayjs(text).valueOf();
  ask('parse', [text], Number.isNaN(ms) ? 'none' : String(ms));
};
written.forEach(parse);
const written_at = ms =>
  new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
// Across a year of clock changes, a quarter of an hour at a time.
for (let q = 0; q < 366 * 96; q++) {
  parse(written_at(Date.UTC(2024, 0, 1) + q * 15 * 60e3));
}
// Two centuries, in which many zones changed their standard time, and the ends of the calendar.
const FURTHEST = 8.64e15;
const old = [-FURTHEST + 2 * DAY, FURTHEST - 2 * DAY, -500, 0, 2 ** 31 * 1e3];
for (
  let ms = Date.UTC(1890, 0, 1);
  ms < Date.UTC(2100, 0, 1);
  ms += 9.3 * DAY
) {
  old.push(Math.round(ms));
}
for (const ms of old) {
  ask(
    'format',
    [ms, 'YYYY-MM-DD HH:mm:ss Z'],
    app.dayjs(ms).format('YYYY-MM-DD HH:mm:ss Z'),
  );
  if (Math.abs(ms) < 6e13) parse(written_at(ms));
}
