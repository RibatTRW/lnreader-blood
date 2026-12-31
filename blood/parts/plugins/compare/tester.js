// The plugin of drive.py's made-up repository that tells the server what LNReader's modules give it.
const { fetchApi, fetchText, fetchProto } = require('@libs/fetch');
const { storage, localStorage, sessionStorage } = require('@libs/storage');

const settings = ['hide', 'order', 'groups', 'server'];
const tell = what =>
  fetchApi('SITE/told', { method: 'POST', body: JSON.stringify(what) });
const seen = async r => ({
  status: r.status,
  ok: r.ok,
  url: r.url,
  type: r.headers.get('content-type'),
  text: await r.text(),
});
const proto = {
  proto:
    'syntax = "proto3"; message Ask { string word = 1; int32 page = 2; } message Answer { string text = 1; int32 count = 2; }',
  requestType: 'Ask',
  responseType: 'Answer',
};
const caught = async work => {
  try {
    return await work();
  } catch (e) {
    return { error: e.message };
  }
};

exports.default = {
  id: 'tester',
  name: 'Tester',
  site: 'SITE/site/tester',
  version: '1.0.0',
  icon: 'icon.png',
  webStorageUtilized: true,
  imageRequestInit: { headers: { Referer: 'SITE/' } },
  pluginSettings: {
    hide: { type: 'Switch', label: 'Hide locked chapters', value: false },
    order: {
      type: 'Select',
      label: 'Chapter order',
      value: 'new',
      options: [
        { label: 'Newest first', value: 'new' },
        { label: 'Oldest first', value: 'old' },
      ],
    },
    groups: {
      type: 'CheckboxGroup',
      label: 'Groups',
      value: ['a'],
      options: [
        { label: 'Group A', value: 'a' },
        { label: 'Group B', value: 'b' },
      ],
    },
    server: { type: 'Text', label: 'Server name', value: 'main' },
  },
  async popularNovels() {
    await tell({
      settings: Object.fromEntries(
        settings.map(k => [k, storage.get(k) ?? null]),
      ),
      stored: storage.getAllKeys().sort(),
      local: localStorage.get() ?? null,
      session: sessionStorage.get() ?? null,
      echo: await seen(await fetchApi('SITE/echo?plain=1')),
      own: await seen(
        await fetchApi('SITE/echo?own=1', {
          method: 'POST',
          headers: { 'user-agent': 'own agent', 'X-Own': 'mine' },
          body: 'a=1&b=2',
        }),
      ),
      accent: await caught(async () =>
        seen(
          await fetchApi('SITE/echo?accent=1', { headers: { 'X-Own': 'é' } }),
        ),
      ),
      moved: await seen(await fetchApi('SITE/moved')),
      after: await seen(await fetchApi('SITE/echo?after=1')),
      gbk: await fetchText('SITE/gbk', {}, 'gbk'),
      sjis: await fetchText('SITE/sjis', {}, 'shift_jis'),
      wrong: await fetchText('SITE/gbk'),
      broken: await fetchText('SITE/broken-page'),
      proto: await fetchProto(
        { ...proto, requestData: { word: '第一章', page: 300 } },
        'SITE/proto',
      ),
      badProto: await caught(() =>
        fetchProto({ ...proto, requestData: { word: 5 } }, 'SITE/proto?bad=1'),
      ),
    });
    return [
      { name: 'Needs a Referer', path: 'novel/1', cover: 'SITE/cover.png' },
    ];
  },
  async parseNovel(path) {
    return { path, name: path, chapters: [] };
  },
  async parseChapter() {
    return '';
  },
  async searchNovels() {
    return [];
  },
};
