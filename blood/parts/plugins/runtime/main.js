// The JavaScript side of the plugin engine. engine.c runs this once per engine and then calls the functions
// of `__runtime`; plugins see only the globals of web.js, fetch.js and intl.js and the modules below.
import { host, answer } from './host.js';
import { runTimer, nextTimerIn } from './web.js';
import './text_runs.js';
import './intl.js';
import { fetchApi, fetchText, fetchProto, fetchViaWebview } from './fetch.js';
import { fill } from './stand_ins/mmkv.js';
import { gcm } from '@noble/ciphers/aes.js';
import { utf8ToBytes, bytesToUtf8 } from '@noble/ciphers/utils.js';
import dayjs from 'dayjs';
import { load as cheerioLoad } from 'cheerio';
import { Parser } from 'htmlparser2';
import { encode, decode } from 'urlencode';
import {
  Storage,
  LocalStorage,
  SessionStorage,
} from '@plugins/helpers/storage';
import { NovelStatus } from '@plugins/types';
import { FilterTypes } from '@plugins/types/filterTypes';
import { defaultCover } from '@plugins/helpers/constants';
import { isUrlAbsolute } from '@plugins/helpers/isAbsoluteUrl';
import * as errors from '@plugins/helpers/pluginError';

const {
  PluginError,
  createPluginError,
  httpError,
  checkResponse,
  isChallengeHtml,
  assertNoChallenge,
  isPluginError,
} = errors;

const packages = {
  'htmlparser2': { Parser },
  'cheerio': { load: cheerioLoad },
  'dayjs': dayjs,
  'urlencode': { encode, decode },
  '@libs/novelStatus': { NovelStatus },
  '@libs/pluginError': {
    PluginError,
    createPluginError,
    httpError,
    checkResponse,
    isChallengeHtml,
    assertNoChallenge,
    isPluginError,
  },
  '@libs/isAbsoluteUrl': { isUrlAbsolute },
  '@libs/filterInputs': { FilterTypes },
  '@libs/defaultCover': { defaultCover },
  '@libs/aes': { gcm },
  '@libs/utils': { utf8ToBytes, bytesToUtf8 },
};

const plugins = {};

/** LNReader's `initPlugin`, which answers undefined for code that does not run. */
const initPlugin = (pluginId, code) => {
  const agent = host.agent();
  const require = name => {
    if (name === '@libs/storage') {
      return {
        storage: new Storage(pluginId),
        localStorage: new LocalStorage(pluginId),
        sessionStorage: new SessionStorage(pluginId),
      };
    }
    if (name === '@libs/fetch') {
      return {
        fetchApi,
        fetchText,
        fetchProto,
        fetchViaWebview: (url, options) =>
          fetchViaWebview(url, plugins[pluginId]?.site, options),
      };
    }
    return packages[name];
  };
  try {
    const plugin = Function(
      'require',
      'module',
      `const exports = module.exports = {};
      ${code};
      return exports.default`,
    )(require, {});
    if (!plugin.imageRequestInit) {
      plugin.imageRequestInit = { headers: { 'User-Agent': agent } };
    } else {
      plugin.imageRequestInit.headers ||= {};
      const headers = plugin.imageRequestInit.headers;
      if (!Object.keys(headers).some(h => h.toLowerCase() === 'user-agent')) {
        headers['User-Agent'] = agent;
      }
    }
    return plugin;
  } catch {
    return undefined;
  }
};

// ---- answers in the shape Blood reads ----

const text = v =>
  typeof v === 'string'
    ? v
    : v == null
      ? ''
      : v instanceof Date
        ? v.toJSON()
        : String(v);
const maybe = v => (v == null ? null : text(v));
const number = v => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const list = v => (Array.isArray(v) ? v.filter(x => x != null) : []);

const novelItem = n => ({
  name: text(n.name),
  path: text(n.path),
  cover: maybe(n.cover),
});
const chapterItem = c => ({
  name: text(c.name),
  path: text(c.path),
  chapterNumber: number(c.chapterNumber),
  releaseTime: maybe(c.releaseTime),
  page: maybe(c.page),
  scanlator: Array.isArray(c.scanlator)
    ? c.scanlator.join(', ')
    : maybe(c.scanlator),
});
const chapters = v => (v == null ? null : list(v).map(chapterItem));
const novel = n =>
  n == null
    ? null
    : {
        ...novelItem(n),
        genres: maybe(n.genres),
        summary: maybe(n.summary),
        author: maybe(n.author),
        artist: maybe(n.artist),
        status: maybe(n.status),
        totalPages: number(n.totalPages),
        chapters: chapters(n.chapters),
      };
const headersOf = h => {
  const pairs = [];
  if (h instanceof Headers) {
    h.forEach((value, name) => pairs.push({ name, value: text(value) }));
  } else {
    for (const name of Object.keys(h ?? {})) {
      pairs.push({ name, value: text(h[name]) });
    }
  }
  return pairs;
};

/** What the app must know of a plugin without calling it. */
const about = p => ({
  id: text(p.id),
  name: text(p.name),
  site: text(p.site),
  version: text(p.version),
  lang: text(p.lang),
  filters: p.filters == null ? null : JSON.stringify(p.filters),
  settings: p.pluginSettings == null ? null : JSON.stringify(p.pluginSettings),
  webStorage: !!p.webStorageUtilized,
  pages: typeof p.parsePage === 'function',
  suggestions: typeof p.getFilterSuggestions === 'function',
  image: {
    method: text(p.imageRequestInit.method),
    headers: headersOf(p.imageRequestInit.headers),
    body: maybe(p.imageRequestInit.body),
  },
  request: JSON.stringify(p.imageRequestInit),
});

const resolveUrl = (p, path, isNovel) => {
  if (isUrlAbsolute(path)) return path;
  try {
    if (p.resolveUrl) return p.resolveUrl(path, isNovel);
  } catch {
    return path;
  }
  return p.site + path;
};

const flows = {
  popular: async (p, page, latest, filters) =>
    list(
      await p.popularNovels(page, {
        showLatestNovels: latest,
        filters: filters ?? p.filters,
      }),
    ).map(novelItem),
  search: async (p, words, page) =>
    list(await p.searchNovels(words, page)).map(novelItem),
  novel: async (p, path) => novel(await p.parseNovel(path)),
  page: async (p, path, page) => {
    if (!p.parsePage) {
      throw new Error(`Could not fetch chapters for page ${page}`);
    }
    const got = await p.parsePage(path, page);
    return { chapters: chapters(got?.chapters) };
  },
  chapter: async (p, path) => text(await p.parseChapter(path)),
  suggestions: async (p, key, query) =>
    typeof p.getFilterSuggestions === 'function'
      ? list(await p.getFilterSuggestions(key, query)).map(o => ({
          label: text(o.label),
          value: text(o.value),
        }))
      : [],
  /**
   * The page LNReader's downloadChapter.ts writes for a chapter kept in `folder`, and the pictures it downloads.
   * `failed` are those that could not be downloaded, with the error LNReader then shows in their place.
   */
  saved: async (p, html, folder, failed) => {
    const page = cheerioLoad(html);
    const pictures = [];
    page('img')
      .toArray()
      .forEach((img, i) => {
        const elem = page(img);
        const src = elem.attr('src');
        if (!src) return;
        const file = `${i}.b64.png`;
        elem.attr('src', `file://${folder}/${file}`);
        try {
          pictures.push({ file, url: new URL(src, p.site).href });
        } catch (e) {
          elem.attr('alt', String(e));
        }
        const why = failed.find(f => f.file === file)?.error;
        if (why != null) elem.attr('alt', why);
      });
    return { html: page.html(), pictures };
  },
  resolve: async (p, path, isNovel) => text(resolveUrl(p, path, isNovel)),
  about: async p => about(p),
  /** Any function of the plugin, answered as it is. `"$filters"` stands for the plugin's own filters. */
  raw: async (p, name, args) =>
    p[name](
      ...args.map(a =>
        a?.filters === '$filters' ? { ...a, filters: p.filters } : a,
      ),
    ),
};

const why = e => {
  try {
    return e instanceof Error || (e && typeof e.message === 'string')
      ? text(e.message) || text(e.name)
      : text(e);
  } catch {
    return '';
  }
};

/** What LNReader goes by in a plugin error beside its message, as JSON. */
const marks = e => {
  try {
    const { code, status } = Object(e);
    return JSON.stringify({
      code: typeof code === 'string' ? code : null,
      status: Number.isSafeInteger(status) ? status : null,
    });
  } catch {
    return '';
  }
};

const start = (call, id, flow, args) => {
  const p = plugins[id];
  if (!p) {
    host.done(call, false, `Unknown plugin: ${id}`);
    return;
  }
  Promise.resolve()
    .then(() => flows[flow](p, ...JSON.parse(args)))
    .then(v =>
      flow === 'chapter' || flow === 'resolve'
        ? v
        : (JSON.stringify(v) ?? 'null'),
    )
    .then(
      v => host.done(call, true, v),
      e => host.done(call, false, why(e), marks(e)),
    );
};

globalThis.__runtime = {
  start,
  answer: (id, ok, head, bytes) =>
    answer(id, ok, head, bytes && new Uint8Array(bytes)),
  /** Answers what `about` tells, or an empty text when the code does not run. */
  load: (id, code) => {
    const p = initPlugin(id, code);
    if (!p) return '';
    plugins[id] = p;
    try {
      return JSON.stringify(about(p));
    } catch {
      return '';
    }
  },
  forget: id => {
    delete plugins[id];
  },
  store: pairs => fill(JSON.parse(pairs)),
  timer: runTimer,
  next: nextTimerIn,
};
