// Records what LNReader's own release prediction answers, for schedule_recorded_tests.blood to compare with.
//
//   TZ=UTC node blood/parts/tasks/compare/record_release.mjs > blood/parts/novel/fixtures/release.jsonl
//   TZ=America/New_York node blood/parts/tasks/compare/record_release.mjs --random 3000 > /tmp/more.jsonl
//
// It runs LNReader's releaseSchedule.test.ts and writes down every call the tests make, then the inputs of the
// prediction rows in measure/baseline/rows.jsonl. `--random` records made-up histories instead, for a wider
// comparison through LNB_REPLAY that is not kept.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '../../../..');
const require = createRequire(path.join(root, 'package.json'));
const esbuild = require('esbuild');
const updates = path.join(root, 'src/services/updates');

const load = (entry, globals = {}, external = []) => {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [entry], bundle: true, write: false, format: 'cjs', platform: 'node', external,
  });
  const module = { exports: {} };
  const own = id => (id === '../releaseSchedule' ? globals.release : require(id));
  vm.runInThisContext(`(function (module, exports, require, describe, it, expect) {${outputFiles[0].text}\n})`)(
    module, module.exports, own, globals.describe, globals.it, globals.expect,
  );
  return module.exports;
};

const release = load(path.join(updates, 'releaseSchedule.ts'));
const RECORDED = [
  'estimateSchedule', 'computeNovelSchedule', 'isDueForUpdate', 'shouldRecomputeSchedule', 'daysUntilNextUpdate',
  'detectPattern', 'nextCheck', 'nextCheckAfterRelease', 'startOfLocalDay',
];
const recorded = { ...release };
for (const name of RECORDED) {
  recorded[name] = (...args) => {
    const answer = release[name](...args);
    console.log(JSON.stringify({ fn: name, args, answer }));
    return answer;
  };
}

const random = process.argv.indexOf('--random');
if (random < 0) {
  const nothing = new Proxy(() => nothing, { get: () => nothing });
  const run = (_name, body) => body();
  load(path.join(updates, '__tests__/releaseSchedule.test.ts'), {
    release: recorded, describe: run, it: run, expect: nothing,
  }, ['../releaseSchedule']);

  const rows = readFileSync(path.join(root, 'blood/measure/baseline/rows.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  const inputs = id => rows.find(row => row.id === id).inputs;
  const { today: day, ...histories } = inputs('BG-53');
  const today = release.parseDay(day);
  for (const chapters of Object.values(histories)) recorded.nextCheck(recorded.estimateSchedule(chapters, today), today);
  for (const { recent, all, median } of Object.values(inputs('BG-54'))) {
    recorded.detectPattern(recent.map(release.parseDay), all.map(release.parseDay), median);
  }
  const silent = inputs('BG-55');
  recorded.nextCheck(recorded.estimateSchedule(silent.silent_60_days_chapters, today), today);
  recorded.nextCheck(release.fixedSchedule(silent.fixed_interval_days, release.parseDay(silent.fixed_last_release)), today);
  for (const status of ['Completed', 'Ongoing', null]) {
    for (const nextUpdate of ['2026-03-20T00:00:00.000Z', '2026-03-01T00:00:00.000Z', null]) {
      recorded.daysUntilNextUpdate({ nextUpdate, status }, today);
    }
  }
} else {
  let seed = 20_260_315;
  const below = n => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const steps = [1, 1, 2, 3, 5, 7, 7, 10, 14, 15, 21, 28, 30, 31, 45];
  for (let i = 0; i < Number(process.argv[random + 1]); i++) {
    const today = release.parseDay('2019-01-01') + below(3000);
    const step = steps[below(steps.length)];
    const shake = below(3);
    const runs = 1 + below(4);
    let at = today - below(120);
    const chapters = [];
    for (let n = below(60); n > 0; n--) {
      const time = new Date(at * 86_400_000 + below(86_400_000)).toISOString();
      const shapes = [release.formatDay(at), time, time.slice(0, 19), null, '3 days ago', ''];
      chapters.push({ releaseTime: shapes[below(8) < 7 ? below(3) : below(6)], updatedTime: time });
      at -= n % runs ? 1 : Math.max(0, step + below(2 * shake + 1) - shake) + (below(25) ? 0 : below(150));
    }
    const novel = {
      fetchInterval: below(4) ? below(8) : -1 - below(28),
      nextUpdate: below(3) ? release.startOfLocalDay(today + below(7) - 3).toISOString() : null,
      lastUpdatedAt: below(3) ? release.startOfLocalDay(today - below(40)).toISOString() : null,
    };
    recorded.computeNovelSchedule(novel, chapters, today, below(3) === 0);
    recorded.shouldRecomputeSchedule(novel, today, { foundRelease: false, manual: false });
    recorded.isDueForUpdate(novel.nextUpdate, today);
  }
}
