// LNReader's `plugin_db`, as the copy Blood hands over before the engine runs. Changes go back to Blood,
// which stores them before anyone hears the call's answer.
import { host } from '../host.js';

let kept = new Map();
export const fill = pairs => {
  kept = new Map(pairs);
};

export const createMMKV = () => ({
  getString: key => kept.get(key),
  getAllKeys: () => [...kept.keys()],
  set: (key, value) => {
    kept.set(key, value);
    host.post('store', 0, JSON.stringify({ key, value }));
  },
  remove: key => {
    if (kept.delete(key)) host.post('store', 0, JSON.stringify({ key }));
  },
});
