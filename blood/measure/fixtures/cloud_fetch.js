// The WebDAV client keeps the fetch it finds when it is loaded, so the recorder's own stands there before that.
global.fetch = (...args) => global.recordedFetch(...args);
