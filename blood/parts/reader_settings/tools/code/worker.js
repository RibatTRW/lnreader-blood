import { beautify, check, highlight } from './main';

const kinds = { beautify, check, highlight };

self.onmessage = ({ data: { id, kind, args } }) => {
  try {
    self.postMessage({ id, out: kinds[kind](...args) });
  } catch (e) {
    self.postMessage({ id, failed: String(e?.message ?? e) });
  }
};
