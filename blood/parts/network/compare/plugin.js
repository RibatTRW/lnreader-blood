// The LNReader plugin that runs serve.py's calls through LNReader's own request functions.
const { fetchApi, fetchText, fetchViaWebview } = require('@libs/fetch');

const LETTERS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const base64 = b => {
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
    out += LETTERS[n >> 18] + LETTERS[(n >> 12) & 63];
    out += i + 1 < b.length ? LETTERS[(n >> 6) & 63] : '=';
    out += i + 2 < b.length ? LETTERS[n & 63] : '=';
  }
  return out;
};

const init = c => {
  const out = {};
  if (c.method) out.method = c.method;
  if (c.credentials) out.credentials = c.credentials;
  if (c.redirect) out.redirect = c.redirect;
  if (c.timeout_ms) {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), c.timeout_ms);
    out.signal = controller.signal;
  }
  if (c.headers) {
    out.headers = {};
    c.headers.forEach(h => (out.headers[h.name] = h.value));
    if (c.standard) out.headers = new Headers(out.headers);
  }
  if (c.body !== undefined) {
    out.body = c.blob ? new Blob([c.body], { type: c.blob }) : c.body;
  }
  if (c.bytes) {
    out.body = new Uint8Array(c.bytes.match(/../g).map(x => parseInt(x, 16)));
  }
  if (c.form) {
    out.body = new FormData();
    c.form.forEach(p =>
      p.file
        ? out.body.append(p.name, new Blob([p.text], { type: p.kind }), p.file)
        : out.body.append(p.name, p.text),
    );
  }
  return out;
};

const run = async c => {
  if (c.call === 'fetch_text') {
    return { text: await fetchText(c.url, init(c), c.encoding || undefined) };
  }
  if (c.call === 'fetch_via_webview') {
    plugin.site = c.site;
    const o = c.page;
    const options = {
      waitForSelector: o.selector,
      timeoutMs: o.timeout_ms,
      settleMs: o.settle_ms,
      userAgent: o.user_agent,
    };
    return { page: await fetchViaWebview(c.url, options) };
  }
  const r = await (c.call === 'fetch' ? fetch : fetchApi)(c.url, init(c));
  const headers = [];
  r.headers.forEach((value, name) => headers.push({ name, value }));
  const told = {
    status: r.status,
    status_text: r.statusText,
    url: r.url,
    ok: r.ok,
    redirected: r.redirected,
    headers,
  };
  told.body = base64(new Uint8Array(await r.arrayBuffer()));
  return told;
};

const probed = c =>
  Promise.race([
    run(c).catch(e => ({ error: String((e && e.message) || e) })),
    new Promise(done =>
      setTimeout(() => done({ error: 'no answer in 60 seconds' }), 60000),
    ),
  ]);

const runAll = async path => {
  const groups = await (await fetch('SITE' + path)).json();
  for (let g = 0; g < groups.length; g++) {
    const answers = await Promise.all(groups[g].map(probed));
    await fetch('SITE' + path, {
      method: 'POST',
      body: JSON.stringify({ group: g, answers }),
    });
  }
};

const plugin = {
  id: 'compare',
  name: 'Compare',
  version: '1.1.0',
  site: 'SITE',
  icon: '',
  webStorageUtilized: true,
  popularNovels: async page => {
    if (page > 1) return [];
    await runAll('/plan');
    return [{ name: 'Third', path: '/three?n=novel' }];
  },
  parseNovel: async path => ({
    name: 'Third',
    path,
    chapters: [{ name: 'One', path: '/two' }],
  }),
  parseChapter: async () => '',
  searchNovels: async (list, page) => {
    if (page === 1) await runAll('/' + list);
    return [];
  },
};
exports.default = plugin;
