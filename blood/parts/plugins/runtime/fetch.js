// `fetch` as Expo gives it to LNReader, and the calls of `@libs/fetch`.
import { host, ask } from './host.js';
import { blobBytes, blobOf, bytesOf } from './web.js';
import { Headers, Request, Response } from 'whatwg-fetch';
// Sets `ReadableStream` and its kin on the global object.
import 'expo/virtual/streams';
import { fetchProto } from '@plugins/helpers/fetch';

const g = globalThis;
const define = (name, value) =>
  Object.defineProperty(g, name, { value, configurable: true, writable: true });
define('Headers', Headers);
define('Request', Request);
define('Response', Response);

class FetchError extends Error {
  constructor(message, { cause, stack } = {}) {
    super(`fetch failed: ${message}`);
    this.cause = cause;
    if (stack) this.stack = stack;
  }
}

class FetchResponse {
  #bytes;
  #headers;
  #used = false;
  #stream = null;
  constructor(head, bytes) {
    this.status = head.status;
    this.statusText = head.status_text;
    this.url = head.url;
    this.redirected = head.redirected;
    this.#headers = head.headers;
    this.#bytes = bytes;
  }
  get type() {
    return 'default';
  }
  get ok() {
    return this.status >= 200 && this.status < 300;
  }
  get headers() {
    return new Headers(this.#headers.map(h => [h.name, h.value]));
  }
  get bodyUsed() {
    return this.#used;
  }
  get body() {
    this.#stream ??= new ReadableStream(
      {
        pull: controller => {
          this.#used = true;
          if (this.#bytes.length) controller.enqueue(this.#bytes);
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    return this.#stream;
  }
  #check(method) {
    if (this.#used || this.#stream?.locked) {
      throw new TypeError(
        `Failed to execute '${method}' on 'Response': Response body is already used.`,
      );
    }
  }
  #take(method) {
    this.#check(method);
    this.#used = true;
    return this.#bytes;
  }
  async text() {
    return host.decode(this.#take('text'));
  }
  async json() {
    return JSON.parse(host.decode(this.#take('json')));
  }
  async arrayBuffer() {
    return this.#take('arrayBuffer').slice().buffer;
  }
  async bytes() {
    return this.#take('bytes').slice();
  }
  async blob() {
    const type = this.headers.get('content-type') ?? '';
    return blobOf(this.#take('blob'), type);
  }
  async formData() {
    const form = new FormData();
    new URLSearchParams(host.decode(this.#take('formData'))).forEach((v, k) =>
      form.append(k, v),
    );
    return form;
  }
  clone() {
    this.#check('clone');
    return new FetchResponse(
      {
        status: this.status,
        status_text: this.statusText,
        url: this.url,
        redirected: this.redirected,
        headers: this.#headers,
      },
      this.#bytes,
    );
  }
  toString() {
    return `FetchResponse: { status: ${this.status}, statusText: ${this.statusText}, url: ${this.url} }`;
  }
  toJSON() {
    const { status, statusText, redirected, url } = this;
    return { status, statusText, redirected, url };
  }
}

const isRequest = input =>
  input != null &&
  typeof input === 'object' &&
  !(input instanceof URL) &&
  ('body' in input ||
    input instanceof Request ||
    input[Symbol.toStringTag] === 'Request');

const join = parts => {
  const out = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of parts) {
    out.set(b, at);
    at += b.length;
  }
  return out;
};

const drain = async stream => {
  const reader = stream.getReader();
  const parts = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return join(parts);
    parts.push(value);
  }
};

/** What to send, as `[description, bytes]`; parts/plugins/requests.blood reads the description. */
const packBody = async body => {
  const text = kind => [kind, undefined];
  if (body == null) return text({ kind: 'none' });
  if (typeof body === 'string') {
    return [{ kind: 'text' }, new Uint8Array(host.encode(body))];
  }
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    return [{ kind: 'bytes' }, bytesOf(body)];
  }
  if (body instanceof Blob) {
    return [{ kind: 'blob', type: body.type }, blobBytes(body)];
  }
  if (body instanceof URLSearchParams) {
    return [{ kind: 'text' }, new Uint8Array(host.encode(body.toString()))];
  }
  if (body instanceof ReadableStream) {
    return [{ kind: 'bytes' }, await drain(body)];
  }
  if (body instanceof FormData) {
    const parts = [];
    const bytes = [];
    for (const [name, entry] of body.entries()) {
      const b =
        typeof entry === 'string'
          ? new Uint8Array(host.encode(entry))
          : entry instanceof Blob
            ? blobBytes(entry)
            : null;
      if (!b) throw new Error('Unsupported FormDataPart implementation');
      const part = { name, size: b.length };
      if (typeof entry !== 'string') {
        if (typeof entry.name === 'string') part.file = entry.name;
        if (entry.type) part.type = entry.type;
      }
      parts.push(part);
      bytes.push(b);
    }
    return [{ kind: 'form', parts }, join(bytes)];
  }
  throw new TypeError('Unsupported BodyInit type');
};

const packHeaders = headers => {
  if (headers == null) return { shape: 'none', list: [] };
  const list = [];
  if (headers instanceof Headers) {
    headers.forEach((value, name) => list.push({ name, value: String(value) }));
    return { shape: 'standard', list };
  }
  const pairs = Array.isArray(headers) ? headers : Object.entries(headers);
  for (const [name, value] of pairs) {
    list.push({ name: String(name), value: String(value) });
  }
  return { shape: 'plain', list };
};

const pack = async (input, init) => {
  const from = isRequest(input) ? input : undefined;
  const pick = key => init?.[key] ?? from?.[key];
  const own = init instanceof Request ? init._bodyInit : init?.body;
  const [body, bytes] = await packBody(
    own ?? (from instanceof Request ? from._bodyInit : from?.body),
  );
  const what = {
    url: String(from ? from.url : input),
    method: String(pick('method') ?? 'GET'),
    headers: packHeaders(pick('headers')),
    credentials: pick('credentials') ?? 'include',
    redirect: pick('redirect') ?? 'follow',
    body,
  };
  return { what, bytes, signal: pick('signal') };
};

const send = async (op, input, init, more) => {
  const { what, bytes, signal } = await pack(input, init);
  if (signal?.aborted) {
    throw new FetchError('The operation was aborted.', {
      cause: signal.reason,
    });
  }
  let stop;
  const aborted = new Promise((_, reject) => {
    stop = () => reject('fetch failed: Fetch request has been canceled');
    signal?.addEventListener('abort', stop);
  });
  try {
    return await Promise.race([ask(op, { ...what, ...more }, bytes), aborted]);
  } catch (why) {
    const e = new FetchError('');
    e.message = String(why);
    throw e;
  } finally {
    signal?.removeEventListener('abort', stop);
  }
};

const respond = op => async (input, init) => {
  const { head, bytes } = await send(op, input, init);
  return new FetchResponse(JSON.parse(head), bytes ?? new Uint8Array(0));
};

export const fetch = respond('fetch');
define('fetch', fetch);

const fetchApi = respond('fetch_api');

const fetchText = async (url, init, encoding) => {
  try {
    const { bytes } = await send('fetch_text', url, init, {
      encoding: encoding ?? '',
    });
    return bytes ? host.decode(bytes) : '';
  } catch {
    return '';
  }
};

const fetchViaWebview = async (url, site, options) => {
  try {
    const { head, bytes } = await ask('fetch_via_webview', {
      url: String(url),
      site: site ?? '',
      selector: options?.waitForSelector ?? '',
      timeout_ms: options?.timeoutMs ?? 15000,
      settle_ms: options?.settleMs ?? 300,
      user_agent: options?.userAgent ?? '',
    });
    return {
      ...JSON.parse(head),
      html: host.decode(bytes ?? new Uint8Array(0)),
    };
  } catch (why) {
    throw why instanceof Error ? why : new Error(String(why));
  }
};

export { fetchApi, fetchText, fetchProto, fetchViaWebview };
