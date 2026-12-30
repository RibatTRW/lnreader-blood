// The browser objects LNReader's engine offers a plugin, over the calls in ./host.js.
import { host } from './host.js';
import { URL, URLSearchParams } from 'whatwg-url-without-unicode';
import { EventTarget, Event, defineEventAttribute } from 'event-target-shim';
import structuredClone from '@ungap/structured-clone';

const g = globalThis;
const define = (name, value) =>
  Object.defineProperty(g, name, {
    value,
    configurable: true,
    enumerable: false,
    writable: true,
  });

// ---- timers and console ----

let nextTimer = 1;
const timers = new Map();

const addTimer = (run, delay, args, every) => {
  const id = nextTimer++;
  const ms = Math.max(Number(delay) || 0, 0);
  timers.set(id, {
    at: host.now() + ms,
    run,
    args,
    every: every ? Math.max(ms, 1) : 0,
  });
  return id;
};
const removeTimer = id => void timers.delete(id);

define('setTimeout', (run, delay, ...args) =>
  addTimer(run, delay, args, false),
);
define('setInterval', (run, delay, ...args) =>
  addTimer(run, delay, args, true),
);
define('setImmediate', (run, ...args) => addTimer(run, 0, args, false));
define('clearTimeout', removeTimer);
define('clearInterval', removeTimer);
define('clearImmediate', removeTimer);

/** Runs one timer that is due, the earliest first. Answers false when none is. */
export const runTimer = () => {
  const now = host.now();
  let id = 0;
  let first;
  for (const [key, t] of timers) {
    if (t.at <= now && (!first || t.at < first.at)) {
      id = key;
      first = t;
    }
  }
  if (!first) return false;
  if (first.every) first.at = now + first.every;
  else timers.delete(id);
  if (typeof first.run === 'function') first.run(...first.args);
  return true;
};

/** Milliseconds until the next timer, or -1 without one. */
export const nextTimerIn = () => {
  let at = Infinity;
  for (const t of timers.values()) at = Math.min(at, t.at);
  return at === Infinity ? -1 : Math.max(Math.ceil(at - host.now()), 0);
};

const silent = () => {};
define(
  'console',
  Object.fromEntries(
    [
      'log',
      'info',
      'warn',
      'error',
      'debug',
      'trace',
      'group',
      'groupEnd',
      'groupCollapsed',
      'table',
      'time',
      'timeEnd',
      'assert',
      'dir',
    ].map(name => [name, silent]),
  ),
);

define('global', g);
define('self', g);
define('window', g);
define('navigator', { product: 'ReactNative' });

// ---- URLs, events and aborting ----

define('URL', URL);
define('URLSearchParams', URLSearchParams);
define('structuredClone', structuredClone);
define('Event', Event);
define('EventTarget', EventTarget);

const FROM_CONTROLLER = Symbol();

class AbortSignal extends EventTarget {
  aborted = false;
  reason = undefined;
  constructor(key) {
    super();
    if (key !== FROM_CONTROLLER) throw new TypeError('Illegal constructor');
  }
  throwIfAborted() {
    if (this.aborted) throw this.reason;
  }
  static abort(reason) {
    const controller = new AbortController();
    controller.abort(reason);
    return controller.signal;
  }
  static timeout(ms) {
    if (!(ms >= 0)) {
      throw new TypeError(
        "Failed to execute 'timeout' on 'AbortSignal': The provided value has to be a non-negative number.",
      );
    }
    const controller = new AbortController();
    setTimeout(
      () =>
        controller.abort(new DOMException('signal timed out', 'TimeoutError')),
      ms,
    );
    return controller.signal;
  }
  static any(signals) {
    if (!Array.isArray(signals)) {
      throw new TypeError('The signals value must be an instance of Array');
    }
    const done = signals.find(s => s.aborted);
    if (done) return AbortSignal.abort(done.reason);
    const controller = new AbortController();
    for (const s of signals) {
      s.addEventListener('abort', () => controller.abort(s.reason));
    }
    return controller.signal;
  }
}
defineEventAttribute(AbortSignal.prototype, 'abort');

class AbortController {
  signal = new AbortSignal(FROM_CONTROLLER);
  abort(
    reason = new DOMException('signal is aborted without reason', 'AbortError'),
  ) {
    if (this.signal.aborted) return;
    this.signal.aborted = true;
    this.signal.reason = reason;
    this.signal.dispatchEvent(new Event('abort'));
  }
}
define('AbortSignal', AbortSignal);
define('AbortController', AbortController);

// ---- text and bytes ----

const bytesOf = from =>
  from instanceof ArrayBuffer
    ? new Uint8Array(from)
    : new Uint8Array(from.buffer, from.byteOffset, from.byteLength);

class TextEncoder {
  get encoding() {
    return 'utf-8';
  }
  encode(text = '') {
    return new Uint8Array(host.encode(String(text)));
  }
  encodeInto(text, into) {
    let read = 0;
    let written = 0;
    for (const c of String(text)) {
      const b = this.encode(c);
      if (written + b.length > into.length) break;
      into.set(b, written);
      written += b.length;
      read += c.length;
    }
    return { read, written };
  }
}

const UTF8 = ['utf-8', 'utf8', 'unicode-1-1-utf-8'];

/** Java's character sets are the ones LNReader has. Answers null for a name Java does not know. */
const inCharset = (charset, bytes) =>
  host.java(
    'network.decode',
    JSON.stringify({ charset: String(charset) }),
    bytes,
  );

/** How many bytes at the end of `b` start a UTF-8 character that `b` does not finish. */
const unfinished = b => {
  for (let back = 1; back <= Math.min(3, b.length); back++) {
    const c = b[b.length - back];
    if ((c & 0xc0) === 0x80) continue;
    const needs = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1;
    return needs > back ? back : 0;
  }
  return 0;
};

class TextDecoder {
  #left = new Uint8Array(0);
  #started = false;
  constructor(label = 'utf-8', { fatal = false, ignoreBOM = false } = {}) {
    const name = String(label).trim().toLowerCase();
    this.encoding = UTF8.includes(name) ? 'utf-8' : name;
    this.fatal = !!fatal;
    this.ignoreBOM = !!ignoreBOM;
    if (
      this.encoding !== 'utf-8' &&
      inCharset(name, new Uint8Array(0)) === null
    ) {
      throw new RangeError(`Unknown encoding: ${label}`);
    }
  }
  decode(from, { stream = false } = {}) {
    let b = from === undefined ? new Uint8Array(0) : bytesOf(from);
    if (this.encoding !== 'utf-8') return inCharset(this.encoding, b);
    if (this.#left.length) {
      const all = new Uint8Array(this.#left.length + b.length);
      all.set(this.#left);
      all.set(b, this.#left.length);
      b = all;
    }
    const keep = stream ? unfinished(b) : 0;
    this.#left = b.slice(b.length - keep);
    const whole = keep ? b.subarray(0, b.length - keep) : b;
    if (this.fatal && !host.isUtf8(whole)) {
      throw new TypeError('The encoded data was not valid for encoding utf-8');
    }
    let text = host.decode(whole);
    if (!this.#started && !this.ignoreBOM && text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }
    this.#started = stream && (this.#started || text.length > 0);
    return text;
  }
}
define('TextEncoder', TextEncoder);
define('TextDecoder', TextDecoder);

// ---- blobs and forms ----

/** React Native's Blob: made from texts and other blobs only, and read through a FileReader. */
class Blob {
  #bytes;
  constructor(parts = [], options) {
    const all = parts.map(p => {
      if (p instanceof ArrayBuffer || ArrayBuffer.isView(p)) {
        throw new Error(
          "Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported",
        );
      }
      return p instanceof Blob ? p.#bytes : new TextEncoder().encode(String(p));
    });
    const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of all) {
      out.set(b, at);
      at += b.length;
    }
    this.#bytes = out;
    this.data = {
      size: out.length,
      offset: 0,
      type: options ? options.type : '',
    };
  }
  static of(bytes, type) {
    const blob = new Blob();
    blob.#bytes = bytes;
    blob.data = { size: bytes.length, offset: 0, type };
    return blob;
  }
  static bytes(blob) {
    return blob.#bytes;
  }
  get size() {
    return this.data.size;
  }
  get type() {
    return this.data.type || '';
  }
  slice(start = 0, end = this.size, type = '') {
    const from = Math.min(
      start < 0 ? Math.max(this.size + start, 0) : start,
      this.size,
    );
    const to = Math.min(end < 0 ? this.size + end : end, this.size);
    return Blob.of(this.#bytes.subarray(from, Math.max(from, to)), type);
  }
  close() {
    this.#bytes = new Uint8Array(0);
  }
}
const blobOf = Blob.of;
const blobBytes = Blob.bytes;
delete Blob.of;
delete Blob.bytes;

class File extends Blob {
  constructor(parts, name, options) {
    super(parts, options);
    this.data.name = name;
    this.data.lastModified = options?.lastModified ?? Date.now();
  }
  get name() {
    return this.data.name;
  }
  get lastModified() {
    return this.data.lastModified;
  }
}

class FileReader extends EventTarget {
  static EMPTY = 0;
  static LOADING = 1;
  static DONE = 2;
  EMPTY = 0;
  LOADING = 1;
  DONE = 2;
  readyState = 0;
  result = null;
  error = null;
  #read = 0;
  #tell(name) {
    this.dispatchEvent(new Event(name));
  }
  #start(method, blob, work) {
    if (blob == null) {
      throw new TypeError(
        `Failed to execute '${method}' on 'FileReader': parameter 1 is not of type 'Blob'`,
      );
    }
    if (this.readyState === 1) {
      throw new DOMException(
        `Failed to execute '${method}' on 'FileReader': The object is already busy reading Blobs.`,
        'InvalidStateError',
      );
    }
    const id = ++this.#read;
    this.error = null;
    this.result = null;
    this.readyState = 1;
    this.#tell('readystatechange');
    this.#tell('loadstart');
    // The bytes are read on native threads in LNReader, so an answer never comes before the caller goes on.
    setTimeout(() => {
      if (id !== this.#read) return;
      let end = 'load';
      try {
        this.result = work(blobBytes(blob));
      } catch (e) {
        this.error = new DOMException(e.message, 'NotReadableError');
        end = 'error';
      }
      this.#finish(end);
    }, 0);
  }
  #finish(end) {
    this.readyState = 2;
    this.#tell('readystatechange');
    this.#tell(end);
    if (this.readyState !== 1) this.#tell('loadend');
  }
  readAsText(blob, encoding = 'UTF-8') {
    this.#start('readAsText', blob, b => {
      if (UTF8.includes(String(encoding).toLowerCase())) return host.decode(b);
      const text = inCharset(encoding, b);
      if (text === null) throw new Error(String(encoding));
      return text;
    });
  }
  readAsDataURL(blob) {
    this.#start(
      'readAsDataURL',
      blob,
      b =>
        `data:${blob.type || 'application/octet-stream'};base64,${host.base64(b)}`,
    );
  }
  readAsArrayBuffer(blob) {
    this.#start('readAsArrayBuffer', blob, b => b.slice().buffer);
  }
  abort() {
    this.result = null;
    if (this.readyState !== 1) return;
    this.#read++;
    this.#finish('abort');
  }
}
for (const name of [
  'readystatechange',
  'loadstart',
  'progress',
  'load',
  'abort',
  'error',
  'loadend',
]) {
  defineEventAttribute(FileReader.prototype, name);
}

/** React Native's form with the calls Expo adds to it. */
class FormData {
  _parts = [];
  #entry(name, value, file) {
    if (value instanceof Blob) {
      if (!(value instanceof File)) value.name = file ?? value.name ?? 'blob';
    } else if (typeof value !== 'object') {
      value = String(value);
    }
    return [String(name), value];
  }
  #need(call, args, n) {
    if (args < n) {
      throw new TypeError(
        `Failed to execute '${call}' on 'FormData': ${n} argument${n === 2 ? 's' : ''} required, but only ${args} present.`,
      );
    }
  }
  append(name, value, file) {
    this.#need('append', arguments.length, 2);
    this._parts.push(this.#entry(name, value, file));
  }
  set(name, value, file) {
    this.#need('set', arguments.length, 2);
    const entry = this.#entry(name, value, file);
    const at = this._parts.findIndex(p => p[0] === entry[0]);
    if (at < 0) {
      this._parts.push(entry);
      return;
    }
    this._parts = this._parts.filter((p, i) => i <= at || p[0] !== entry[0]);
    this._parts[at] = entry;
  }
  delete(name) {
    this._parts = this._parts.filter(p => p[0] !== String(name));
  }
  get(name) {
    return this._parts.find(p => p[0] === String(name))?.[1] ?? null;
  }
  getAll(name) {
    return this._parts.filter(p => p[0] === String(name)).map(p => p[1]);
  }
  has(name) {
    return this._parts.some(p => p[0] === String(name));
  }
  forEach(run, self) {
    this._parts.forEach(([name, value]) => run.call(self, value, name, this));
  }
  *keys() {
    for (const [name] of this._parts) yield name;
  }
  *values() {
    for (const [, value] of this._parts) yield value;
  }
  *entries() {
    yield* this._parts;
  }
  [Symbol.iterator]() {
    return this.entries();
  }
}
define('Blob', Blob);
define('File', File);
define('FileReader', FileReader);
define('FormData', FormData);

export { blobBytes, blobOf, bytesOf };
