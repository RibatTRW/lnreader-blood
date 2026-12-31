// What React Native's FileReader asks its native half for.
import { host } from '../host.js';
import { inCharset, UTF8 } from '../web.js';

/** The bytes behind each blob's `data`, which is all that FileReader hands over. */
export const dataBytes = new WeakMap();

/** The native half works on threads of its own, so its answer never comes before the caller goes on. */
const later = work => new Promise(go => setTimeout(go, 0)).then(work);

export default {
  readAsDataURL: data =>
    later(
      () =>
        `data:${data.type || 'application/octet-stream'};base64,${host.base64(dataBytes.get(data))}`,
    ),
  readAsText: (data, encoding) =>
    later(() => {
      const bytes = dataBytes.get(data);
      if (UTF8.includes(String(encoding).toLowerCase())) {
        return host.decode(bytes);
      }
      const text = inCharset(encoding, bytes);
      if (text === null) throw new Error(String(encoding));
      return text;
    }),
};
