// A made-up plugin whose answers tell what each call was given, for engine_tests.blood and rows_android.py.
const say = (...given) => JSON.stringify(given);
exports.default = {
  id: 'flows',
  name: 'Flows',
  site: 'https://flows.example.com/',
  version: '1.2.0',
  webStorageUtilized: true,
  filters: { sort: { type: 'Picker', value: 'old' } },
  pluginSettings: { hide: { type: 'Switch', value: false } },
  lang: 'Arabic',
  imageRequestInit: { method: 'POST', headers: { Referer: 'r' }, body: 'b' },
  popularNovels: async (page, options) => [
    { name: say(page, options), path: 'n/1', cover: 'https://c/1.png' },
    null,
    { name: 7, path: 'n/2', cover: undefined },
  ],
  searchNovels: async (words, page) => [
    { name: say(words, page), path: 'n/3' },
  ],
  parseNovel: async path => ({
    path,
    name: 'Novel',
    genres: 'Drama, Comedy',
    status: 'Ongoing',
    author: null,
    totalPages: '4',
    chapters: [
      {
        name: 'One',
        path: 'c/1',
        chapterNumber: 1.5,
        releaseTime: '2026-01-02',
        scanlator: ['A', '', 'B'],
      },
      { name: 'Two', path: 'c/2', chapterNumber: 'x', page: 2, scanlator: 'C' },
    ],
  }),
  parsePage: async (path, page) => ({
    chapters: [{ name: say(path, page), path: 'c/3' }],
  }),
  parseChapter: async path => `<p>${path} 第</p>`,
  getFilterSuggestions: async (key, query) => [
    { label: say(key, query), value: 5 },
  ],
  resolveUrl: (path, isNovel) => `https://flows.example.com/${isNovel}/${path}`,
};
