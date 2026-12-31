// What parts/plugins/c/engine.c offers. It is taken off the global object, so that a plugin cannot reach it.
export const host = globalThis.__host;
delete globalThis.__host;

let nextAsk = 1;
const waiting = new Map();

/** Asks Blood for something that takes time. `bytes` go beside the JSON. */
export const ask = (op, what, bytes) =>
  new Promise((resolve, reject) => {
    const id = nextAsk++;
    waiting.set(id, { resolve, reject });
    host.post(op, id, JSON.stringify(what), bytes);
  });

export const answer = (id, ok, head, bytes) => {
  const w = waiting.get(id);
  waiting.delete(id);
  if (!w) return;
  if (ok) w.resolve({ head, bytes });
  else w.reject(head);
};
