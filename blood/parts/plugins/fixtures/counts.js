// A made-up plugin that counts its calls and misbehaves on demand, for engine_tests.blood and rows_android.py.
let n = 0;
const all = [];
exports.default = {
  id: 'counts',
  name: 'Counts',
  site: '',
  version: '1',
  parseChapter: async what => {
    n++;
    if (what === 'loop') {
      for (;;) {
        try {
          n = n;
        } catch {}
      }
    }
    if (what === 'fill') {
      for (;;) {
        try {
          all.push(new Uint8Array(64 << 20));
        } catch {
          return 'caught';
        }
      }
    }
    if (what === 'never') await new Promise(() => {});
    return String(n);
  },
};
