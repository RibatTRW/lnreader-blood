// Run before a plugin on both sides, so that dates like "2 hours ago" and random choices come out the same.
(() => {
  const at = Date.UTC(2026, 11, 30, 4, 5, 6);
  const Real = Date;
  globalThis.Date = class Date extends Real {
    constructor(...args) {
      if (args.length) super(...args);
      else super(at);
    }
    static now() {
      return at;
    }
  };
  let seed = 7;
  Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
})();
