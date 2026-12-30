// Turns the day, month and time words of dayjs into the Blood tables in ../date_words.blood.
//
// usage: node import_dates.mjs     after `pnpm install` in the repository's root
//
// Run it when LNReader takes a new dayjs, or loads another of its languages in translations.ts.
// The words come out of dayjs by asking it, because several of its languages are code, not lists.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = new URL('.', import.meta.url);
const root = new URL('../../../../', here);
const require = createRequire(new URL('package.json', root));
const dayjs = require('dayjs');
dayjs.extend(require('dayjs/plugin/localeData'));
dayjs.extend(require('dayjs/plugin/localizedFormat'));
dayjs.extend(require('dayjs/plugin/relativeTime'));

const source = readFileSync(new URL('src/i18n/translations.ts', root), 'utf8');
const names = [
  'en',
  ...[...source.matchAll(/^import 'dayjs\/locale\/([\w-]+)';$/gm)].map(
    m => m[1],
  ),
];
for (const name of names.slice(1)) require(`dayjs/locale/${name}`);

const text = s => JSON.stringify(s).replaceAll('$', '$$$$');
const list = xs => `[${xs.map(text).join(', ')}]`;
const upTo = n => Array.from({ length: n }, (_, i) => i);

const month = i => dayjs(new Date(2024, i, 15, 12));
const weekday = i => dayjs(new Date(2024, 0, 7 + i, 12));

// Languages whose month changes its ending after a day number say so with a pattern on the format.
const RULES = {
  '/D MMMM/': '.DaySpace',
  '/D[oD]?(\\[[^[\\]]*\\]|\\s)+MMMM?/': '.DayThenAny',
};
const monthRule = name => {
  const file = readFileSync(
    require.resolve(`dayjs/esm/locale/${name}.js`),
    'utf8',
  );
  const pattern = file.match(/MONTHS_IN_FORMAT = (.*);/)?.[1];
  if (!pattern) return '.Never';
  if (!RULES[pattern]) {
    throw new Error(`${name} has a new rule for month names: ${pattern}`);
  }
  return RULES[pattern];
};

const FORMATS = [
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
];
const { u: expand } = await import(
  new URL('node_modules/dayjs/esm/plugin/localizedFormat/utils.js', root)
);

// The words for a part of the day, each from the minute it starts at.
const meridiems = locale => {
  if (!locale.meridiem) return [];
  const runs = [];
  for (const at of upTo(24 * 60)) {
    const word = locale.meridiem(Math.floor(at / 60), at % 60, false);
    if (word !== locale.meridiem(Math.floor(at / 60), at % 60, true)) {
      throw new Error('two cases');
    }
    if (runs.at(-1)?.[1] !== word) runs.push([at, word]);
  }
  return runs;
};

// Every unit dayjs picks from, with the largest number it hands over. Past 199 years the last two digits decide.
const UNITS = [
  ['s', 44],
  ['m', 89],
  ['mm', 44],
  ['h', 89],
  ['hh', 21],
  ['d', 35],
  ['dd', 25],
  ['M', 45],
  ['MM', 10],
  ['y', 17],
  ['yy', 199],
];
const relative = (locale, [unit, most], future) => {
  const wrap = future ? locale.relativeTime.future : locale.relativeTime.past;
  const words = locale.relativeTime[unit];
  const forms = [];
  // Only the seconds can be 0; elsewhere the pick for 0 repeats the one for 1.
  const picks = upTo(most + 1).map(at => {
    const n = unit === 's' ? at : Math.max(at, 1);
    const said =
      typeof words === 'string'
        ? words
        : words(n, undefined, unit, future).replace(
            new RegExp(`(?<!\\d)${n}(?!\\d)`),
            '%d',
          );
    const form =
      typeof wrap === 'function' ? wrap(said) : wrap.replace('%s', said);
    if (form.includes('|')) {
      throw new Error(`${form} holds the mark between forms`);
    }
    if (!forms.includes(form)) forms.push(form);
    return forms.indexOf(form);
  });
  if (forms.length > 10) throw new Error(`${unit} has ${forms.length} forms`);
  return `Relative { forms: ${text(forms.join('|'))}, pick: "${forms.length > 1 ? picks.join('') : ''}" }`;
};

const out = [
  `// Generated from dayjs ${require('dayjs/package.json').version} by tools/import_dates.mjs. Do not edit.`,
  'namespace words',
  '',
  `const DATE_WORDS: [DateWords; ${names.length}] = [`,
];
for (const name of names) {
  const locale = dayjs.Ls[name];
  const at = (day, format) => day.locale(name).format(format);
  const runs = meridiems(locale);
  if (runs.length > 7) {
    throw new Error(`${name} splits the day in ${runs.length}`);
  }
  const padded = [...runs, ...Array(7).fill([24 * 60, ''])].slice(0, 7);
  out.push(
    '    DateWords {',
    `        name: ${text(name)}`,
    `        months: ${list(upTo(12).map(i => at(month(i), 'MMMM')))}`,
    `        months_after_day: ${list(upTo(12).map(i => at(month(i), 'D MMMM').replace(/^\d+ /, '')))}`,
    `        months_short: ${list(upTo(12).map(i => at(month(i), 'MMM')))}`,
    `        months_short_after_day: ${list(upTo(12).map(i => at(month(i), 'D MMM').replace(/^\d+ /, '')))}`,
    `        month_rule: ${monthRule(name)}`,
    `        weekdays: ${list(upTo(7).map(i => at(weekday(i), 'dddd')))}`,
    `        weekdays_short: ${list(upTo(7).map(i => at(weekday(i), 'ddd')))}`,
    `        weekdays_min: ${list(upTo(7).map(i => at(weekday(i), 'dd')))}`,
    `        week_start: ${locale.weekStart ?? 0}`,
    `        formats: ${list(FORMATS.map(f => expand(f, locale.formats ?? {})))}`,
    `        meridiems: [${padded.map(([m, w]) => `(${m}, ${text(w)})`).join(', ')}]`,
    '        relative: [',
    ...UNITS.flatMap(unit =>
      [false, true].map(
        future => `            ${relative(locale, unit, future)},`,
      ),
    ),
    '        ]',
    '    },',
  );
}
out.push(']', '');
writeFileSync(
  fileURLToPath(new URL('../date_words.blood', here)),
  out.join('\n'),
);
