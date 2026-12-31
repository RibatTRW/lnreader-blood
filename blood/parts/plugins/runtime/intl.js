// `Intl` and the `toLocale…` functions, which QuickJS does not have. Hermes asks Android's ICU, and so does
// this, through plugins/Words.java. Without Java, on the build computer, plain English and UTC-free defaults
// answer instead.
import { host } from './host.js';

const ask = (op, what) => host.java(`plugins.${op}`, JSON.stringify(what));
const askJson = (op, what) => {
  const told = ask(op, what);
  if (told === null) return null;
  const answer = JSON.parse(told);
  if (answer.error) throw new RangeError(answer.error);
  return answer;
};

const localesOf = locales => {
  if (locales === undefined) return [];
  if (locales === null) {
    throw new TypeError('Incorrect locale information provided');
  }
  return (typeof locales === 'string' ? [locales] : Array.from(locales)).map(
    String,
  );
};
/** These three may be called without `new`, which a class refuses. */
const open = (type, name) => {
  const make = {
    [name]: function (locales, options) {
      return new type(locales, options);
    },
  }[name];
  make.prototype = type.prototype;
  make.supportedLocalesOf = localesOf;
  Object.defineProperty(type.prototype, 'constructor', {
    value: make,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(type.prototype, Symbol.toStringTag, {
    value: `Intl.${name}`,
    configurable: true,
  });
  return make;
};

// ---- order of words ----

/** Sorting asks for the same words many times, and each question crosses into Java. */
const KEYS_KEPT = 20000;
const keys = new Map();
const keyOf = (setup, text) => {
  const at = `${setup}\0${text}`;
  let key = keys.get(at);
  if (key === undefined) {
    key = ask('sort_key', { ...JSON.parse(setup), text });
    if (keys.size >= KEYS_KEPT) keys.clear();
    keys.set(at, key);
  }
  return key;
};
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const compareWith = (setup, a, b) => {
  if (a === b) return 0;
  const left = keyOf(setup, a);
  return left === null ? byCode(a, b) : byCode(left, keyOf(setup, b));
};

class Collator {
  #setup;
  #options;
  constructor(locales, options = {}) {
    this.#options = {
      usage: options.usage ?? 'sort',
      sensitivity: options.sensitivity ?? 'variant',
      ignorePunctuation: !!options.ignorePunctuation,
      numeric: !!options.numeric,
      caseFirst: options.caseFirst ?? 'false',
    };
    this.#setup = JSON.stringify({
      locales: localesOf(locales),
      ...this.#options,
    });
    this.compare = (a, b) => compareWith(this.#setup, String(a), String(b));
  }
  resolvedOptions() {
    const locale = ask('locale', JSON.parse(this.#setup)) ?? 'en-US';
    return { locale, ...this.#options, collation: 'default' };
  }
}

const plain = JSON.stringify({ locales: [] });
const method = (on, name, value) =>
  Object.defineProperty(on, name, {
    value,
    configurable: true,
    writable: true,
  });

method(
  String.prototype,
  'localeCompare',
  function localeCompare(that, locales, options) {
    const a = String(this);
    const b = String(that);
    if (locales === undefined && options === undefined) {
      return compareWith(plain, a, b);
    }
    return new Collator(locales, options).compare(a, b);
  },
);

// ---- dates ----

const DATE_PARTS = [
  'weekday',
  'era',
  'year',
  'month',
  'day',
  'dayPeriod',
  'hour',
  'minute',
  'second',
  'fractionalSecondDigits',
  'timeZoneName',
];
const DATE_KEYS = [
  ...DATE_PARTS,
  'hour12',
  'hourCycle',
  'timeZone',
  'dateStyle',
  'timeStyle',
  'calendar',
  'numberingSystem',
];
const NUMERIC_DATE = { year: 'numeric', month: 'numeric', day: 'numeric' };
const NUMERIC_TIME = { hour: 'numeric', minute: 'numeric', second: 'numeric' };

/** `needs` names what must be asked for before the defaults stay out, as the standard's ToDateTimeOptions. */
const dateOptions = (options, needs, defaults) => {
  const out = {};
  for (const key of DATE_KEYS) {
    if (options?.[key] !== undefined) out[key] = options[key];
  }
  const asked =
    out.dateStyle || out.timeStyle || needs.some(key => out[key] !== undefined);
  return asked ? out : { ...out, ...defaults };
};
const DAY = ['weekday', 'year', 'month', 'day'];
const TIME = [
  'dayPeriod',
  'hour',
  'minute',
  'second',
  'fractionalSecondDigits',
];

class DateTimeFormat {
  #setup;
  constructor(locales, options) {
    this.#setup = {
      locales: localesOf(locales),
      options: dateOptions(options, [...DAY, ...TIME], NUMERIC_DATE),
    };
    this.format = date =>
      this.#parts(date)
        .map(p => p.value)
        .join('');
    if (options?.timeZone !== undefined) this.resolvedOptions();
  }
  #parts(date) {
    const at = date === undefined ? Date.now() : Number(date);
    if (!Number.isFinite(at)) throw new RangeError('Invalid time value');
    const told = askJson('date', { ...this.#setup, at });
    return told
      ? told.parts
      : [{ type: 'literal', value: new Date(at).toString() }];
  }
  formatToParts(date) {
    return this.#parts(date);
  }
  resolvedOptions() {
    const told = askJson('date_options', this.#setup);
    return (
      told ?? {
        locale: 'en-US',
        calendar: 'gregory',
        numberingSystem: 'latn',
        timeZone: host.zone(),
      }
    );
  }
}

const dateText = (needs, defaults) =>
  function toLocale(locales, options) {
    if (Number.isNaN(this.getTime())) return 'Invalid Date';
    return new DateTimeFormat(
      locales,
      dateOptions(options, needs, defaults),
    ).format(this);
  };
method(
  Date.prototype,
  'toLocaleString',
  dateText([...DAY, ...TIME], { ...NUMERIC_DATE, ...NUMERIC_TIME }),
);
method(Date.prototype, 'toLocaleDateString', dateText(DAY, NUMERIC_DATE));
method(Date.prototype, 'toLocaleTimeString', dateText(TIME, NUMERIC_TIME));

// ---- numbers ----

class NumberFormat {
  #setup;
  constructor(locales, options = {}) {
    this.#setup = { locales: localesOf(locales), options: { ...options } };
    this.format = value =>
      this.#parts(value)
        .map(p => p.value)
        .join('');
  }
  #parts(value) {
    const n =
      typeof value === 'bigint' ? value.toString() : String(Number(value));
    const told = askJson('number', { ...this.#setup, value: n });
    if (told) return told.parts;
    const [whole, rest] = String(Math.round(Number(n) * 1000) / 1000).split(
      '.',
    );
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return [{ type: 'literal', value: rest ? `${grouped}.${rest}` : grouped }];
  }
  formatToParts(value) {
    return this.#parts(value);
  }
  resolvedOptions() {
    const locale = ask('locale', this.#setup) ?? 'en-US';
    return {
      locale,
      numberingSystem: 'latn',
      style: 'decimal',
      ...this.#setup.options,
    };
  }
}

const numberText = function toLocaleString(locales, options) {
  return new NumberFormat(locales, options).format(this);
};
method(Number.prototype, 'toLocaleString', numberText);
method(BigInt.prototype, 'toLocaleString', numberText);

// ---- letter case ----

/** Only these languages have rules of their own for upper and lower case. */
const OWN_CASE = /^(tr|az|lt)\b/i;
const recase = (name, op) => {
  const usual = String.prototype[name.replace('Locale', '')];
  method(String.prototype, name, function (locales) {
    const text = String(this);
    const locale = localesOf(locales)[0] ?? host.language();
    if (!OWN_CASE.test(locale)) return usual.call(text);
    return ask('letter_case', { locale, op, text }) ?? usual.call(text);
  });
};
recase('toLocaleUpperCase', 'upper');
recase('toLocaleLowerCase', 'lower');

Object.defineProperty(globalThis, 'Intl', {
  value: Object.defineProperty(
    {
      Collator: open(Collator, 'Collator'),
      DateTimeFormat: open(DateTimeFormat, 'DateTimeFormat'),
      NumberFormat: open(NumberFormat, 'NumberFormat'),
      getCanonicalLocales: localesOf,
    },
    Symbol.toStringTag,
    { value: 'Intl', configurable: true },
  ),
  configurable: true,
  writable: true,
});
