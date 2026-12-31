// What Node gives for every plugin and every recorded call, with LNReader's own modules and packages:
//   node reference.mjs <plugins folder> <recordings folder> <output folder> [--as-recorded]
// The recordings hold text of real sites and stay out of the repository. The compared side reads the same files.
// By default every recorded answer counts as status 200, so that a page behind a site check still runs the
// parser; --as-recorded gives the status the site gave.
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const [plugins, recordings, out, mode] = process.argv.slice(2);
const FROZEN = readFileSync(join(here, 'frozen.js'), 'utf8');

const bundled = await build({
  stdin: {
    contents: `
      import { gcm } from '@noble/ciphers/aes.js';
      import { utf8ToBytes, bytesToUtf8 } from '@noble/ciphers/utils.js';
      import dayjs from 'dayjs';
      import { load } from 'cheerio';
      import { Parser } from 'htmlparser2';
      import { encode, decode } from 'urlencode';
      import { NovelStatus } from './src/plugins/types';
      import { FilterTypes } from './src/plugins/types/filterTypes';
      import { defaultCover } from './src/plugins/helpers/constants';
      import { isUrlAbsolute } from './src/plugins/helpers/isAbsoluteUrl';
      import * as pluginError from './src/plugins/helpers/pluginError';
      import { Headers } from 'whatwg-fetch';
      import { fetchProto } from './src/plugins/helpers/fetch';
      globalThis.Headers = Headers;
      export default { htmlparser2: { Parser }, cheerio: { load }, dayjs, urlencode: { encode, decode },
        '@libs/novelStatus': { NovelStatus }, '@libs/pluginError': { ...pluginError },
        '@libs/isAbsoluteUrl': { isUrlAbsolute }, '@libs/filterInputs': { FilterTypes },
        '@libs/defaultCover': { defaultCover }, '@libs/fetch': { fetchProto }, '@libs/aes': { gcm }, '@libs/utils': { utf8ToBytes, bytesToUtf8 } };`,
    resolveDir: root,
    loader: 'js',
  },
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'packages',
  platform: 'node',
  tsconfigRaw: '{}',
  plugins: [
    {
      name: 'stand-ins',
      setup(b) {
        // fetch.ts is here for `fetchProto` alone, as in the app's runtime.
        b.onResolve(
          { filter: /useUserAgent$|native-file$|challengeVerification$/ },
          () => ({ path: join(here, '../runtime/stand_ins/unused.js') }),
        );
        b.onResolve({ filter: /^@plugins\/types$/ }, () => ({
          path: join(root, 'src/plugins/types/index.ts'),
        }));
      },
    },
  ],
});
const packagesCode = new vm.Script(bundled.outputFiles[0].text);

/** Node has no FileReader; React Native's is the one plugins meet. */
class FileReader {
  readAsDataURL(blob) {
    blob.arrayBuffer().then(b => {
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(b).toString('base64')}`;
      this.onload?.({ target: this });
      this.onloadend?.({ target: this });
    });
  }
}

const quiet = { log() {}, error() {}, warn() {}, info() {}, debug() {} };
const makeContext = (ask, page = async () => {}) => {
  const store = {};
  const storage = {
    get: k => store[k],
    set: (k, v) => void (store[k] = v),
    delete: k => void delete store[k],
    getAllKeys: () => Object.keys(store),
    clearAll: () => Object.keys(store).forEach(k => delete store[k]),
  };
  const c = vm.createContext({
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    atob,
    btoa,
    FormData,
    Blob,
    FileReader,
    AbortController,
    AbortSignal,
    fetch: ask,
    console: quiet,
    require: createRequire(import.meta.url),
    __host: { agent: () => 'UA' },
  });
  packagesCode.runInContext(c);
  vm.runInContext(FROZEN, c);
  const fetchText = async (url, init) => {
    try {
      const r = await ask(url, init);
      return r.ok ? await r.text() : '';
    } catch {
      return '';
    }
  };
  const bundledPackages = vm.runInContext('packages.default', c);
  const packages = {
    ...bundledPackages,
    '@libs/fetch': {
      ...bundledPackages['@libs/fetch'],
      fetchApi: ask,
      fetchText,
      fetchViaWebview: page,
    },
    '@libs/storage': {
      storage,
      localStorage: { get() {} },
      sessionStorage: { get() {} },
    },
  };
  const run = vm.runInContext('Function', c);
  return code =>
    run(
      'require',
      'module',
      `const exports = module.exports = {};\n${code};\nreturn exports.default`,
    )(n => packages[n], {});
};

const codeOf = url =>
  readFileSync(
    join(plugins, decodeURIComponent(url.split('/plugins/v3.0.0/')[1])),
    'utf8',
  );
const describe = p => {
  const values = {};
  for (const k of Object.keys(p).sort()) {
    if (typeof p[k] !== 'function') values[k] = p[k];
  }
  const calls = [
    'popularNovels',
    'parseNovel',
    'parseChapter',
    'searchNovels',
    'parsePage',
    'resolveUrl',
    'getFilterSuggestions',
  ];
  return { values, calls: calls.map(k => typeof p[k]) };
};

const bodyText = body =>
  body == null
    ? ''
    : body instanceof FormData || body instanceof URLSearchParams
      ? [...body.entries()]
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
          .join('&')
      : String(body);

/** One recorded call. A request that was not recorded fails as an unreachable site. */
const replay = async (code, step) => {
  const left = new Map();
  for (const r of step.reqs) {
    const key = JSON.stringify([r.method, r.url, r.body]);
    left.set(key, [...(left.get(key) ?? []), r]);
  }
  const unseen = [];
  const ask = async (url, init = {}) => {
    const key = JSON.stringify([
      init.method ?? 'GET',
      String(url),
      bodyText(init.body),
    ]);
    const r = left.get(key)?.shift();
    if (!r || (mode && !r.status)) {
      if (!r) unseen.push(key);
      throw new Error('fetch failed: not recorded');
    }
    const answer = new Response(new TextEncoder().encode(r.resp), {
      status: mode ? r.status : 200,
    });
    Object.defineProperty(answer, 'url', { value: '' });
    return answer;
  };
  /** The page window finds what a plain request to the same address was recorded to get. */
  const page = async url => {
    const known = left.get(JSON.stringify(['GET', String(url), '']));
    if (!known?.length) throw new Error('fetch failed: not recorded');
    const answer = await ask(url);
    return { ok: answer.ok, url: '', title: '', html: await answer.text() };
  };
  let told;
  try {
    const p = makeContext(ask, page)(code);
    const args = step.args.map(a =>
      a?.filters === '$' ? { ...a, filters: p.filters } : a,
    );
    const stall = new Promise((_, no) =>
      setTimeout(() => no(new Error('no answer')), 120000).unref(),
    );
    told = { ok: await Promise.race([p[step.method](...args), stall]) };
  } catch (e) {
    told = { err: String(e?.message ?? e) };
  }
  return {
    method: step.method,
    args: step.args,
    out: JSON.stringify(told),
    unseen,
  };
};

const folder = mode ? 'as-recorded' : 'all-200';
rmSync(join(out, folder), { recursive: true, force: true });
mkdirSync(join(out, folder), { recursive: true });
const list = JSON.parse(
  readFileSync(join(plugins, '.dist/plugins.min.json'), 'utf8'),
);
const loads = {};
for (const p of list) {
  try {
    loads[p.url] = describe(makeContext(async () => {})(codeOf(p.url)));
  } catch (e) {
    loads[p.url] = { error: String(e) };
  }
}
writeFileSync(join(out, 'loads.json'), JSON.stringify(loads));
for (const name of readdirSync(recordings)
  .filter(n => n.endsWith('.json'))
  .sort()) {
  const { url, log } = JSON.parse(readFileSync(join(recordings, name), 'utf8'));
  const steps = [];
  for (const step of log)
    if (step.method) steps.push(await replay(codeOf(url), step));
  writeFileSync(join(out, folder, name), JSON.stringify({ url, log: steps }));
}
process.stdout.write(`${Object.keys(loads).length} plugins\n`);
process.exit(0);
