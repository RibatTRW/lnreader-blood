// Records what LNReader's own code decides about the app lock, a new release and the widgets, for
// recorded_tests.blood to compare with.
//
//   node_modules/.bin/jest --config blood/parts/system/compare/jest.config.js
//
// It writes one line per case into blood/parts/system/fixtures/decisions.jsonl. The library's queries, GitHub and the
// phone's processors are made up here; the decisions are LNReader's.
import * as fs from 'node:fs';
import path from 'node:path';
import { renderHook, waitFor } from '@testing-library/react-native';
import DeviceInfo from 'react-native-device-info';

import { shouldRelock } from '@components/AppLock/AppLockGate';
import { useAppUpdateChecker } from '@components/AppUpdateChecker/useAppUpdateChecker';
import * as queries from '@database/queries/WidgetQueries';
import { buildWidgetSnapshot, computeReadingStreak } from '@services/widgets';
import { MMKVStorage } from '@utils/mmkv/mmkv';
import { version } from '../../../../package.json';

jest.mock('@modules/native-widgets', () => ({
  __esModule: true,
  default: null,
}));
jest.mock('@database/queries/WidgetQueries');
// The lock's page is not drawn here, and these bring the whole app with them.
jest.mock('@components', () => ({}));
jest.mock('@hooks/persisted', () => ({}));
jest.mock('@hooks/persisted/useSettings', () => ({
  APP_LOCK_ON_LAUNCH_ONLY: -1,
  LIBRARY_SETTINGS: 'LIBRARY_SETTINGS',
}));
jest.mock('@utils/deviceAuth', () => ({}));
jest.mock('react-native-device-info', () => ({
  __esModule: true,
  default: { supportedAbis: jest.fn(), getVersion: () => '' },
}));

const NOW = Date.UTC(2026, 2, 3, 12);
const DAY = 86_400_000;
const lines: string[] = [];
const record = (kind: string, given: object, said: unknown) =>
  lines.push(JSON.stringify({ kind, given, said }));

afterAll(() => {
  const file = path.resolve(__dirname, '../fixtures/decisions.jsonl');
  fs.writeFileSync(file, lines.join('\n') + '\n');
});

test('app lock', () => {
  for (const delay of [-1, 0, 30_000, 60_000, 300_000, 900_000]) {
    for (const gone of [
      0, 1, 29_999, 30_000, 59_999, 60_000, 299_999, 300_000, 900_001,
    ]) {
      record(
        'relock',
        { gone, delay },
        shouldRelock(1_000, 1_000 + gone, delay),
      );
    }
  }
});

const file = (
  name?: string,
  url: string | undefined = `https://files.example/${name}`,
) => ({ name, browser_download_url: url });
const all = [
  file('notes.txt'),
  file('app-v9.0.0-universal.apk'),
  file('app-v9.0.0-armeabi-v7a.apk'),
  file('app-v9.0.0-arm64-v8a.apk'),
];
const RELEASES: {
  release: any;
  abis?: string[] | null;
  last?: number;
  ignored?: string;
  status?: number;
}[] = [
  { release: { tag_name: 'v99.0.0', body: 'Notes', assets: all } },
  {
    release: { tag_name: 'v99.0.0', body: 'Notes', assets: all },
    abis: ['armeabi-v7a', 'arm64-v8a'],
  },
  { release: { tag_name: 'v99.0.0', assets: all }, abis: ['x86_64'] },
  { release: { tag_name: 'v99.0.0', assets: all }, abis: [] },
  { release: { tag_name: 'v99.0.0', assets: all }, abis: null },
  {
    release: { tag_name: 'v99.0.0', assets: [all[0], all[2]] },
    abis: ['x86_64'],
  },
  { release: { tag_name: 'v99.0.0', assets: [all[0]] } },
  {
    release: {
      tag_name: 'v99.0.0',
      assets: [
        { name: 'a-arm64-v8a.apk' },
        file(undefined, 'https://files.example/x'),
        all[1],
      ],
    },
  },
  { release: { tag_name: 'v99.0.0' } },
  { release: { tag_name: '99.0.0', assets: all } },
  { release: { tag_name: 'v0.0.1', assets: all } },
  { release: { tag_name: `v${version}`, assets: all } },
  { release: { tag_name: 'v99.0.0', assets: all }, ignored: 'v99.0.0' },
  { release: { tag_name: 'v99.0.0', assets: all }, ignored: 'v98.0.0' },
  { release: { tag_name: 'v99.0.0', assets: all }, last: NOW - DAY + 1 },
  { release: { tag_name: 'v99.0.0', assets: all }, last: NOW - DAY },
  { release: { tag_name: 'v99.0.0', assets: all }, last: NOW + DAY },
  { release: { message: 'Not Found' } },
  { release: { message: 'rate limit' }, status: 403 },
];

test('new releases', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  for (const {
    release,
    abis = ['arm64-v8a', 'armeabi-v7a'],
    last,
    ignored,
    status = 200,
  } of RELEASES) {
    MMKVStorage.clearAll();
    if (last !== undefined) MMKVStorage.set('LAST_UPDATE_CHECK', last);
    if (ignored !== undefined)
      {MMKVStorage.set('IGNORED_UPDATE_VERSION', ignored);}
    const abiCall = DeviceInfo.supportedAbis as jest.Mock;
    if (abis) abiCall.mockResolvedValue(abis);
    else abiCall.mockRejectedValue(new Error('no processors'));
    const fetched = jest
      .fn()
      .mockResolvedValue({ ok: status === 200, json: async () => release });
    global.fetch = fetched as any;
    const { result, unmount } = renderHook(() => useAppUpdateChecker());
    await waitFor(() =>
      expect(fetched.mock.calls.length > 0 || last !== undefined).toBe(true),
    );
    await new Promise(done => setTimeout(done, 5));
    const r = result.current;
    record(
      'release',
      {
        release: JSON.stringify(release),
        abis: abis ?? [],
        last: last ?? null,
        ignored: ignored ?? '',
        status,
        version,
        now: NOW,
      },
      {
        asked: fetched.mock.calls.length > 0,
        offer: r.isNewVersion
          ? {
              tag: r.latestRelease!.tag_name,
              body: r.latestRelease!.body,
              url: r.latestRelease!.downloadUrl ?? '',
            }
          : null,
      },
    );
    unmount();
  }
  jest.restoreAllMocks();
});

test('streaks', () => {
  const day = (back: number) =>
    new Date(NOW - back * DAY).toISOString().slice(0, 10);
  const today = day(0);
  for (const backs of [
    [],
    [0],
    [1],
    [2],
    [0, 1, 2],
    [1, 2, 3, 5],
    [0, 2],
    [2, 3, 4],
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [-1, 0, 1],
  ]) {
    const dates = backs.map(day);
    const streak = computeReadingStreak(dates);
    // ReadingStatsWidget.kt: still alive when its last day is today or yesterday.
    const alive =
      streak && (streak.lastDay === today || streak.lastDay === day(1));
    record('streak', { dates, now: NOW }, alive ? streak.days : 0);
  }
});

test('rows of Continue Reading', async () => {
  const rows: [
    string,
    number | null,
    number | null,
    number | null,
    number | null,
  ][] = [
    ['Chapter 7 - The Gate', null, 7, 24, 40],
    ['Chapter 412', 412, 29, 100, 5],
    ['Epilogue', null, null, null, 55],
    ['Side 2.5', 2.5, 300, 200, null],
    ['Chapter 1,234', 1234, 1234, 2000, 120],
    ['Chapter 3.14', 3.14, 3, 9, -5],
    ['Volume 2 Chapter 10', null, 29, 50, 0],
    ['Prologue', 0, 1, 3, 100],
    ['Notice', -1, 2, 3, 10],
  ];
  const all = queries as jest.Mocked<typeof queries>;
  all.getWidgetUpdatesFromDb.mockResolvedValue([]);
  all.getWidgetUpdatesCountFromDb.mockResolvedValue(0);
  all.getWidgetReadDaysFromDb.mockResolvedValue([]);
  all.getWidgetReadDatesFromDb.mockResolvedValue([]);
  for (const [
    chapterName,
    chapterNumber,
    chapterPosition,
    totalChapters,
    progress,
  ] of rows) {
    all.getWidgetReadingFromDb.mockResolvedValue([
      {
        novelId: 1,
        novelName: 'Salt Road',
        novelCover: null,
        chapterId: 2,
        chapterName,
        chapterNumber,
        chapterPosition,
        totalChapters,
        progress,
      } as any,
    ]);
    const [r] = (await buildWidgetSnapshot()).reading;
    record(
      'reading',
      { chapterName, chapterNumber, chapterPosition, totalChapters, progress },
      {
        number: r.chapterNumber,
        novelProgress: r.novelProgress,
        showTotal: r.showTotal,
        chapterProgress: r.chapterProgress,
      },
    );
  }
});
