// A plugin that gives up a wait and reads a blob, as it can in LNReader.
exports.default = {
  id: 'events',
  name: 'Events',
  site: 'https://example.com',
  version: '1.0.0',
  async parseChapter() {
    const heard = [];
    const wait = new AbortController();
    wait.signal.onabort = e => heard.push(`on${e.type}`);
    wait.signal.addEventListener('abort', e => heard.push(e instanceof Event));
    const both = AbortSignal.any([wait.signal, new AbortController().signal]);
    wait.abort();
    heard.push(both.aborted, both.reason.name);

    const reader = new FileReader();
    for (const name of ['readystatechange', 'loadstart', 'load', 'loadend']) {
      reader.addEventListener(name, e => heard.push(e.type));
    }
    await new Promise(done => {
      reader.onloadend = done;
      reader.readAsDataURL(new Blob(['第一章'], { type: 'text/plain' }));
      heard.push('goes on');
    });
    heard.push(reader.result);
    return heard.join(' ');
  },
};
