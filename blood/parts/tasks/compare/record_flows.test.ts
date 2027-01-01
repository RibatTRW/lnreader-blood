// Records what LNReader's own update, migration and queue code does, for flow_tests.blood to compare with.
//
//   node_modules/.bin/jest --config blood/parts/tasks/compare/jest.config.js
//
// It runs LNReader's functions on real databases against made-up sources, and writes one line per case into
// blood/parts/tasks/fixtures/flows.jsonl: what the databases, settings and sources held, what was run, and
// everything that came of it. Every case takes place at one fixed time.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import strings from '@i18n/languages/en/strings.json';

const NOW = Date.UTC(2026, 5, 15, 10, 0, 0);
const FROZEN = new Date(NOW).toISOString();
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...args: any[]) {
    // @ts-ignore
    super(...(args.length ? args : [NOW]));
  }
  static now() {
    return NOW;
  }
}
global.Date = FixedDate as DateConstructor;
// @ts-ignore
global.__DEV__ = false;

type Source = {
  pages?: boolean;
  novels?: Record<string, any>;
  /** By "path|page". */
  listed?: Record<string, any>;
  /** How long the source takes to answer. */
  ms?: number;
};

const mockState = {
  db: null as any,
  settings: new Map<string, string | number | boolean>(),
  sources: {} as Record<string, Source>,
  covers: {} as Record<string, string>,
  asked: [] as string[],
  toasts: [] as string[],
};

jest.mock('@database/db', () => ({
  __esModule: true,
  get db() {
    return mockState.db.sqlite;
  },
  get drizzleDb() {
    return mockState.db.drizzleDb;
  },
  get dbManager() {
    return mockState.db.dbManager;
  },
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'android', select: (all: any) => all.android },
  ToastAndroid: { show: jest.fn(), SHORT: 0 },
}));
jest.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => {
      const v = mockState.settings.get(key);
      return typeof v === 'string' ? v : undefined;
    },
    getNumber: (key: string) => {
      const v = mockState.settings.get(key);
      return typeof v === 'number' ? v : undefined;
    },
    getBoolean: (key: string) => mockState.settings.get(key) === true,
    set: (key: string, value: any) => mockState.settings.set(key, value),
    remove: (key: string) => mockState.settings.delete(key),
    contains: (key: string) => mockState.settings.has(key),
  }),
}));
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', languageCode: 'en' }],
}));
jest.mock('@utils/showToast', () => ({
  showToast: (text: string) => mockState.toasts.push(text),
}));
jest.mock('@utils/Storages', () => ({ NOVEL_STORAGE: '/files/Novels' }));
jest.mock('@utils/sleep', () => ({
  sleep: async (ms: number) => {
    mockState.asked.push(`rest ${ms}`);
    await new Promise(done => setTimeout(done, ms / 10));
  },
}));
jest.mock('@services/widgets', () => ({
  reportLibraryUpdateProgress: jest.fn(),
  syncWidgets: async () => undefined,
}));
jest.mock('@modules/native-file', () => ({
  __esModule: true,
  default: { exists: async () => true, mkdir: async () => undefined },
}));
jest.mock('@plugins/helpers/fetch', () => ({
  downloadFile: async (url: string) => {
    mockState.asked.push(`cover ${url}`);
    if (mockState.covers[url]) throw new Error(mockState.covers[url]);
  },
}));
jest.mock('@plugins/pluginManager', () => ({
  LOCAL_PLUGIN_ID: 'local',
  getPlugin: (id: string) => {
    const source = mockState.sources[id];
    if (!source) return undefined;
    const answer = async (asked: string, found: any) => {
      mockState.asked.push(asked);
      await new Promise(done => setTimeout(done, source.ms ?? 0));
      if (found === undefined) throw new Error('Not found');
      if (typeof found === 'string') throw new Error(found);
      return structuredClone(found);
    };
    return {
      id,
      parseNovel: (at: string) =>
        answer(`novel ${id} ${at}`, source.novels?.[at]),
      parsePage: source.pages
        ? (at: string, page: string) =>
            answer(`page ${id} ${at} ${page}`, source.listed?.[`${at}|${page}`])
        : undefined,
    };
  },
}));
jest.mock('expo-document-picker', () => ({}));
jest.mock('lodash-es', () => jest.requireActual('lodash'));

import {
  cleanupTestDb,
  createTestDb,
} from '@database/queries/__tests__/testDb';
import { migrateNovel } from '@services/migrate/migrateNovel';
import { updateLibrary } from '@services/updates';
import {
  updateNovel,
  updateNovelPage,
} from '@services/updates/LibraryUpdateQueries';
import { setNovelFetchInterval } from '@services/updates/novelSchedule';
import {
  allowsDuplicateTask,
  createBackgroundTaskMetadata,
  getBackgroundTaskQueueName,
  getDownloadIndex,
  willTaskWaitInQueue,
} from '@services/backgroundTasks/taskDefinitions';

// ---- the made-up library ----

const text = (v: any) =>
  v === null || v === undefined
    ? 'NULL'
    : typeof v === 'number'
      ? `${v}`
      : `'${String(v).replaceAll("'", "''")}'`;
const insert = (table: string, row: Record<string, any>) =>
  `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(text).join(', ')})`;

const novel = (
  id: number,
  pluginId: string,
  name: string,
  more: Record<string, any> = {},
) =>
  insert('Novel', {
    id,
    pluginId,
    name,
    path: `/${name.toLowerCase().replaceAll(' ', '-')}`,
    inLibrary: 1,
    status: 'Ongoing',
    ...more,
  });
const slug = (name: string) => `/${name.toLowerCase().replaceAll(' ', '-')}`;
const chapter = (
  id: number,
  novelId: number,
  n: number,
  more: Record<string, any> = {},
) =>
  insert('Chapter', {
    id,
    novelId,
    path: `/c${n}`,
    name: `Chapter ${n}`,
    chapterNumber: n,
    position: n - 1,
    releaseTime: '',
    ...more,
  });
const category = (id: number, name: string) =>
  insert('Category', { id, name, sort: id });
const link = (novelId: number, categoryId: number, pinned = 0) =>
  insert('NovelCategory', { novelId, categoryId, pinned });
const day = (n: number) => new RealDate(NOW + n * 86400000).toISOString();

const listed = (
  from: number,
  to: number,
  more: (n: number) => Record<string, any> = () => ({}),
) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    name: `Chapter ${from + i}`,
    path: `/c${from + i}`,
    ...more(from + i),
  }));
const answer = (
  name: string,
  chapters: any[],
  more: Record<string, any> = {},
) => ({ name, path: slug(name), chapters, ...more });

type Case = {
  name: string;
  /** The checklist rows it stands for. */
  rows?: string[];
  /** The sources' answers are far enough apart for everything to happen in one order. */
  ordered?: boolean;
  library?: string[];
  settings?: Record<string, any>;
  sources?: Record<string, Source>;
  covers?: Record<string, string>;
  run: {
    op: 'update' | 'novel' | 'page' | 'migrate' | 'interval';
    [key: string]: any;
  };
};

const APP = (settings: Record<string, any>) => ({
  APP_SETTINGS: JSON.stringify(settings),
});
const LIB = (settings: Record<string, any>) => ({
  LIBRARY_SETTINGS: JSON.stringify(settings),
});

// Three categories, with novels that are finished, never opened, half read and read to the end.
const shelf = [
  category(3, 'Reading'),
  category(4, 'Later'),
  category(5, 'Dropped'),
  novel(1, 'river', 'Amber Road', {
    nextUpdate: day(-1),
    lastReadAt: '2026-06-02 10:00:00',
  }),
  novel(2, 'river', 'Blue Lantern', {
    status: 'Completed',
    nextUpdate: day(0),
    lastReadAt: '2026-06-02 11:00:00',
  }),
  novel(3, 'forest', 'Copper Moon', {
    nextUpdate: day(3),
    lastReadAt: '2026-06-03 10:00:00',
  }),
  novel(4, 'forest', 'Dawn Harbor', { nextUpdate: day(30) }),
  novel(5, 'hill', 'Empty Throne', {}),
  novel(6, 'local', 'My Own Book', { isLocal: 1 }),
  novel(7, 'hill', 'Not In Library', { inLibrary: 0 }),
  link(1, 3),
  link(2, 3),
  link(3, 4),
  link(4, 5),
  link(4, 3),
  link(5, 1),
  link(6, 2),
  chapter(1, 1, 1, { unread: 0, readTime: '2026-06-01 10:00:00' }),
  chapter(2, 1, 2, { unread: 0, readTime: '2026-06-02 10:00:00' }),
  chapter(3, 2, 1, { unread: 0, readTime: '2026-06-02 11:00:00' }),
  chapter(4, 3, 1, { unread: 0, readTime: '2026-06-03 10:00:00' }),
  chapter(5, 3, 2),
  chapter(6, 4, 1),
  chapter(7, 5, 1, {
    unread: 0,
    readTime: '2026-06-04 10:00:00',
    progress: 100,
  }),
  chapter(8, 6, 1),
];
const shelfSources: Record<string, Source> = {
  river: {
    novels: {
      '/amber-road': answer('Amber Road', listed(1, 3)),
      '/blue-lantern': answer('Blue Lantern', listed(1, 1)),
    },
  },
  forest: {
    novels: {
      '/copper-moon': answer('Copper Moon', listed(1, 2)),
      '/dawn-harbor': answer('Dawn Harbor', listed(1, 2)),
    },
  },
  hill: { novels: { '/empty-throne': answer('Empty Throne', listed(1, 1)) } },
};
const shelved = (
  name: string,
  rows: string[],
  settings: Record<string, any>,
  data?: Record<string, any>,
): Case => ({
  name,
  rows,
  library: shelf,
  settings,
  sources: shelfSources,
  run: { op: 'update', data },
});

// Weekly releases of a novel whose source gives dates.
const weekly = (from: number, to: number) =>
  listed(from, to, n => ({
    releaseTime: day((n - 13) * 7 + 1),
    chapterNumber: n,
  }));

const long = (name: string) =>
  answer(
    name,
    Array.from({ length: 251 }, (_, i) => ({
      name: i % 50 === 7 ? '' : `Part ${i + 1}`,
      path: `/c${i + 1}`,
    })),
  );

const oldNovel = {
  id: 1,
  pluginId: 'river',
  path: '/amber-road',
  name: 'Amber Road',
  cover: 'file:///files/Novels/river/1/cover.png',
  summary: 'A long road.',
  author: 'Ann Writer',
  artist: null,
  status: 'Ongoing',
  genres: 'Fantasy,Travel',
  inLibrary: 1,
};
const moving = [
  category(3, 'Reading'),
  category(4, 'Later'),
  insert('Novel', oldNovel),
  link(1, 3, 1),
  link(1, 4),
  chapter(1, 1, 1, {
    unread: 0,
    readTime: '2026-06-01 10:00:00',
    timeSpent: 300,
    bookmark: 1,
    isDownloaded: 1,
    progress: 100,
  }),
  chapter(2, 1, 2, {
    unread: 0,
    readTime: '2026-06-02 10:00:00',
    timeSpent: 200,
    isDownloaded: 1,
  }),
  chapter(3, 1, 3, {
    progress: 40,
    readTime: '2026-06-03 10:00:00',
    timeSpent: 90,
  }),
  chapter(4, 1, 4, {
    name: 'Chapter 4.5: Between',
    chapterNumber: null,
    unread: 0,
  }),
  chapter(5, 1, 5, { name: 'Author note', chapterNumber: null, unread: 0 }),
  chapter(6, 1, 6, { isDownloaded: 1 }),
];
const lastRead = (n: number) =>
  JSON.stringify({
    id: n,
    novelId: 1,
    path: `/c${n}`,
    name: `Chapter ${n}`,
    chapterNumber: n,
    position: n - 1,
    page: '1',
    releaseTime: '',
    updatedTime: null,
    unread: true,
    bookmark: false,
    isDownloaded: false,
    readTime: null,
    progress: null,
    scanlator: null,
    timeSpent: 0,
  });
const target = answer(
  'Amber Road',
  [1, 2, 3, 4.5, 7].map(n => ({
    name: `Chapter ${n}`,
    path: `/to/${n}`,
    chapterNumber: n,
  })),
  {
    cover: 'https://hill.example/amber.jpg',
    summary: 'The same road, elsewhere.',
    author: 'A. Writer',
    artist: 'Ben Painter',
    status: 'Completed',
    genres: 'Adventure',
    path: '/amber',
  },
);
const move = (more: Record<string, any> = {}) => ({
  pluginId: 'hill',
  fromNovel: oldNovel,
  toNovelPath: '/amber',
  ...more,
});

const cases: Case[] = [
  // Five sources, of which three may be asked at once, each for one novel at a time.
  {
    name: 'an update asks three sources at a time and rests after each novel',
    rows: ['BG-04', 'BG-41'],
    ordered: true,
    library: [
      novel(1, 'a', 'A One'),
      novel(2, 'a', 'A Two'),
      novel(3, 'b', 'B One'),
      novel(4, 'c', 'C One'),
      novel(5, 'd', 'D One'),
      novel(6, 'e', 'E One'),
      novel(7, 'e', 'E Two'),
      ...[1, 2, 3, 4, 5, 6, 7].map(n => chapter(n, n, 1)),
    ],
    sources: Object.fromEntries(
      (['a', 'b', 'c', 'd', 'e'] as const).map((id, i) => [
        id,
        {
          ms: [290, 40, 90, 100, 320][i],
          novels: Object.fromEntries(
            ['One', 'Two'].map(n => [
              slug(`${id} ${n}`),
              answer(`${id.toUpperCase()} ${n}`, listed(1, 1)),
            ]),
          ),
        },
      ]),
    ),
    run: { op: 'update' },
  },
  shelved(
    'an update looks at the whole library but not at imported novels',
    ['BG-04', 'BG-47'],
    {},
  ),
  shelved(
    'only the chosen categories are updated',
    ['BG-42'],
    LIB({ globalUpdateIncludeCategoryIds: [3] }),
  ),
  shelved(
    'left out categories are not updated',
    ['BG-42'],
    LIB({ globalUpdateExcludeCategoryIds: [5] }),
  ),
  shelved(
    'a category that is left out wins over a chosen one',
    ['BG-42'],
    LIB({
      globalUpdateIncludeCategoryIds: [3, 4],
      globalUpdateExcludeCategoryIds: [5],
    }),
  ),
  shelved(
    'category filters that are no IDs are ignored',
    ['BG-42'],
    LIB({ globalUpdateIncludeCategoryIds: ['3', 0, -4, 4, 4, 1.5] }),
  ),
  shelved(
    'finished novels are skipped',
    ['BG-43'],
    APP({ smartUpdateSkipCompleted: true }),
  ),
  shelved(
    'novels that were never opened are skipped',
    ['BG-43'],
    APP({ smartUpdateSkipUnstarted: true }),
  ),
  shelved(
    'novels with unread chapters are skipped',
    ['BG-43'],
    APP({ smartUpdateSkipWithUnread: true }),
  ),
  shelved(
    'all three skips together',
    ['BG-43'],
    APP({
      smartUpdateSkipCompleted: true,
      smartUpdateSkipUnstarted: true,
      smartUpdateSkipWithUnread: true,
    }),
  ),
  shelved(
    'novels that are not due are skipped and counted',
    ['BG-44'],
    APP({ smartUpdateSkipNotDue: true }),
  ),
  shelved('one novel that is not due is counted alone', ['BG-44'], {
    ...APP({ smartUpdateSkipNotDue: true }),
    ...LIB({ globalUpdateIncludeCategoryIds: [4] }),
  }),
  shelved(
    'a single category is updated whole, whatever is to be skipped',
    ['BG-45', 'BG-04'],
    {
      ...APP({
        smartUpdateSkipCompleted: true,
        smartUpdateSkipUnstarted: true,
        smartUpdateSkipWithUnread: true,
        smartUpdateSkipNotDue: true,
      }),
      ...LIB({ globalUpdateExcludeCategoryIds: [3] }),
    },
    { categoryId: 3, categoryName: 'Reading' },
  ),
  shelved(
    'a category of imported novels has nothing to update',
    ['BG-47'],
    {},
    { categoryId: 2, categoryName: 'Local' },
  ),
  {
    name: 'an empty library says that there is nothing to update',
    library: [],
    run: { op: 'update' },
  },
  {
    name: 'a source that fails says so and the others go on',
    rows: ['BG-46'],
    library: shelf,
    ordered: true,
    sources: {
      forest: { ...shelfSources.forest, ms: 410 },
      river: {
        ms: 310,
        novels: {
          '/amber-road': 'Could not reach site (503)',
          '/blue-lantern': answer('Blue Lantern', listed(1, 2)),
        },
      },
      hill: { ms: 40, novels: {} },
    },
    run: { op: 'update' },
  },
  {
    name: 'only new chapters are queued for download, by novel',
    rows: ['BG-50'],
    library: shelf,
    settings: APP({ downloadNewChapters: true }),
    sources: shelfSources,
    run: { op: 'update' },
  },
  {
    name: 'automatic downloads are queued a hundred chapters at a time',
    rows: ['BG-51'],
    library: [novel(1, 'river', 'Long One'), chapter(1, 1, 1)],
    settings: APP({ downloadNewChapters: true }),
    sources: { river: { novels: { '/long-one': long('Long One') } } },
    run: { op: 'update' },
  },
  // One novel.
  {
    name: 'renamed chapters count as updated and others only change',
    rows: ['BG-48'],
    library: [
      novel(1, 'river', 'Amber Road', { totalPages: 1 }),
      chapter(1, 1, 1, {
        unread: 0,
        releaseTime: '2026-05-01',
        updatedTime: '2026-05-01T08:00:00.000Z',
      }),
      chapter(2, 1, 2, {
        name: '[Locked] Chapter 2',
        releaseTime: '2026-05-08',
      }),
      chapter(3, 1, 3, { scanlator: 'Old Team' }),
      chapter(4, 1, 9, { name: 'Gone at the source' }),
    ],
    sources: {
      river: {
        novels: {
          '/amber-road': answer('Amber Road', [
            { name: 'Chapter 1', path: '/c1' },
            { name: 'Chapter 2', path: '/c2', releaseTime: '2026-05-09' },
            {
              name: 'Chapter 3',
              path: '/c3',
              scanlator: ['Team One', 'Team Two'],
              page: '2',
            },
            { name: '', path: '/c4', chapterNumber: 3.5 },
            {
              name: 'Chapter 5',
              path: '/c5',
              releaseTime: '2026-06-10',
              scanlator: 'Solo',
            },
            { name: 'Chapter 5 again', path: '/c5' },
          ]),
        },
      },
    },
    run: {
      op: 'novel',
      id: 1,
      plugin: 'river',
      path: '/amber-road',
      options: {},
    },
  },
  ...[true, false].map(refreshNovelMetadata => ({
    name: `details are ${refreshNovelMetadata ? 'refreshed with the cover' : 'left as they are'}`,
    rows: ['BG-49'],
    library: [
      insert('Novel', { ...oldNovel, totalPages: 0 }),
      chapter(1, 1, 1),
    ],
    sources: {
      river: {
        novels: {
          '/amber-road': answer('Amber Road Reborn', listed(1, 1), {
            cover: 'https://river.example/new.jpg',
            summary: 'Changed.',
            author: '',
            artist: 'Cy',
            status: 'Completed',
            genres: 'Drama',
            totalPages: 1,
          }),
        },
      },
    },
    run: {
      op: 'novel' as const,
      id: 1,
      plugin: 'river',
      path: '/amber-road',
      options: { refreshNovelMetadata },
    },
  })),
  {
    name: 'a cover that does not load is taken away, as are details the source no longer gives',
    rows: ['BG-49'],
    library: [
      insert('Novel', { ...oldNovel, totalPages: 4 }),
      chapter(1, 1, 1),
    ],
    covers: { 'https://river.example/new.jpg': 'Failed to download: 404' },
    sources: {
      river: {
        novels: {
          '/amber-road': answer('Amber Road', listed(1, 1), {
            cover: 'https://river.example/new.jpg',
          }),
        },
      },
    },
    run: {
      op: 'novel',
      id: 1,
      plugin: 'river',
      path: '/amber-road',
      options: { refreshNovelMetadata: true },
    },
  },
  {
    name: 'a novel in pages asks for its last known page and the new ones',
    rows: ['BG-52'],
    library: [
      novel(1, 'river', 'Paged One', { totalPages: 3 }),
      ...[1, 2, 3].map(n => chapter(n, 1, n, { page: `${n}`, position: 0 })),
    ],
    sources: {
      river: {
        pages: true,
        novels: {
          '/paged-one': answer('Paged One', listed(1, 1), { totalPages: 6 }),
        },
        listed: {
          '/paged-one|3': { chapters: listed(3, 4) },
          '/paged-one|4': { chapters: listed(5, 6) },
          '/paged-one|5': 'Timed out',
          '/paged-one|6': { chapters: listed(9, 9) },
        },
      },
    },
    run: {
      op: 'novel',
      id: 1,
      plugin: 'river',
      path: '/paged-one',
      options: { downloadNewChapters: true },
    },
  },
  {
    name: 'a novel whose pages were never counted asks for all of them',
    rows: ['BG-52'],
    library: [novel(1, 'river', 'Paged One')],
    sources: {
      river: {
        pages: true,
        novels: { '/paged-one': answer('Paged One', [], { totalPages: 2 }) },
        listed: {
          '/paged-one|1': { chapters: listed(1, 2) },
          '/paged-one|2': { chapters: listed(3, 3) },
        },
      },
    },
    run: {
      op: 'novel',
      id: 1,
      plugin: 'river',
      path: '/paged-one',
      options: {},
    },
  },
  {
    name: 'a source without pages is not asked for them',
    rows: ['BG-52'],
    library: [novel(1, 'river', 'Paged One', { totalPages: 2 })],
    sources: {
      river: {
        novels: {
          '/paged-one': answer('Paged One', listed(1, 1), { totalPages: 4 }),
        },
      },
    },
    run: {
      op: 'novel',
      id: 1,
      plugin: 'river',
      path: '/paged-one',
      options: {},
    },
  },
  {
    name: 'one page of a novel is fetched again',
    library: [
      novel(1, 'river', 'Paged One', { totalPages: 2 }),
      chapter(1, 1, 1),
    ],
    sources: {
      river: {
        pages: true,
        listed: { '/paged-one|2': { chapters: listed(2, 3) } },
      },
    },
    run: {
      op: 'page',
      id: 1,
      plugin: 'river',
      name: 'Paged One',
      path: '/paged-one',
      page: '2',
      options: { downloadNewChapters: true },
    },
  },
  ...[{}, { manual: true }].map(options => ({
    name: `a release ${options.manual ? 'found by hand' : 'that was found'} plans the next one`,
    library: [
      novel(1, 'river', 'Weekly One', { nextUpdate: day(4), fetchInterval: 7 }),
      ...weekly(1, 12).map((c, i) =>
        insert('Chapter', { id: i + 1, novelId: 1, position: i, ...c }),
      ),
    ],
    sources: {
      river: {
        novels: {
          '/weekly-one': answer(
            'Weekly One',
            weekly(1, options.manual ? 12 : 13),
          ),
        },
      },
    },
    run: {
      op: 'novel' as const,
      id: 1,
      plugin: 'river',
      path: '/weekly-one',
      options,
    },
  })),
  {
    name: 'the first chapters of a novel are no release',
    library: [novel(1, 'river', 'Weekly One')],
    sources: {
      river: { novels: { '/weekly-one': answer('Weekly One', weekly(1, 12)) } },
    },
    run: {
      op: 'novel',
      id: 1,
      plugin: 'river',
      path: '/weekly-one',
      options: {},
    },
  },
  ...[7, 1, 0, -3].map(days => ({
    name: `a novel is checked every ${days} days`,
    rows: ['BG-56'],
    library: [
      novel(1, 'river', 'Weekly One', {
        nextUpdate: day(4),
        fetchInterval: 7,
        lastUpdatedAt: day(-6),
      }),
      ...weekly(1, 12).map((c, i) =>
        insert('Chapter', { id: i + 1, novelId: 1, position: i, ...c }),
      ),
    ],
    run: { op: 'interval' as const, id: 1, days },
  })),
  {
    name: 'an imported novel has no interval',
    rows: ['BG-56'],
    library: [novel(1, 'local', 'My Own Book', { isLocal: 1 })],
    run: { op: 'interval', id: 1, days: 7 },
  },
  // Migration.
  {
    name: 'a novel moves to a source that was never opened',
    rows: ['BG-06'],
    library: moving,
    sources: { hill: { novels: { '/amber': target } } },
    settings: {
      'NOVEL_SETTINGS_river_/amber-road':
        '{"showChapterTitles":false,"filter":["unread"],"sort":"positionDesc","excludedScanlators":["Solo"]}',
      'LAST_READ_PREFIX_river_/amber-road': lastRead(3),
    },
    run: { op: 'migrate', data: move() },
  },
  {
    name: 'the new source may give the cover and the details',
    rows: ['BG-06'],
    library: moving,
    sources: { hill: { novels: { '/amber': { ...target, summary: '' } } } },
    settings: {
      'NOVEL_SETTINGS_river_/amber-road': '{"filter":"unread"}',
      'LAST_READ_PREFIX_river_/amber-road': lastRead(5),
    },
    run: {
      op: 'migrate',
      data: move({
        options: {
          cover: 'destination',
          metadata: 'destination',
          redownloadChapters: false,
        },
      }),
    },
  },
  {
    name: 'a novel moves onto one that is there, in some of the same categories',
    rows: ['BG-06'],
    library: [
      ...moving,
      insert('Novel', {
        id: 2,
        pluginId: 'hill',
        path: '/amber',
        name: 'Amber Road',
        cover: 'c',
        author: 'Someone',
        inLibrary: 0,
        totalPages: 1,
      }),
      link(2, 3),
      link(2, 1),
      ...[1, 2, 3, 6].map((n, i) => chapter(20 + i, 2, n, { timeSpent: 10 })),
    ],
    sources: {},
    run: {
      op: 'migrate',
      data: move({
        options: {
          cover: 'current',
          metadata: 'current',
          redownloadChapters: true,
        },
      }),
    },
  },
  {
    name: 'pages that were never opened are loaded before a move',
    rows: ['BG-06'],
    library: moving,
    sources: {
      hill: {
        pages: true,
        novels: {
          '/amber': {
            ...target,
            totalPages: 3,
            chapters: target.chapters.slice(0, 2),
          },
        },
        listed: {
          '/amber|2': { chapters: target.chapters.slice(2, 4) },
          '/amber|3': { chapters: target.chapters.slice(4) },
        },
      },
    },
    run: { op: 'migrate', data: move() },
  },
  {
    name: 'a page that fails leaves the old novel as it was',
    rows: ['BG-06'],
    library: moving,
    sources: {
      hill: {
        pages: true,
        novels: { '/amber': { ...target, totalPages: 2 } },
        listed: { '/amber|2': 'Timed out' },
      },
    },
    run: { op: 'migrate', data: move() },
  },
  {
    name: 'a source that does not answer leaves the old novel as it was',
    rows: ['BG-06'],
    library: moving,
    sources: { hill: { novels: { '/amber': 'Could not reach site (500)' } } },
    run: { op: 'migrate', data: move() },
  },
  {
    name: 'a cover that does not load is said and does not stop a move',
    rows: ['BG-06'],
    library: moving,
    covers: { 'https://hill.example/amber.jpg': 'Failed to download: 403' },
    sources: { hill: { novels: { '/amber': target } } },
    run: { op: 'migrate', data: move() },
  },
  {
    name: 'a novel that is gone is not moved',
    rows: ['BG-06'],
    library: [category(3, 'Reading')],
    sources: { hill: { novels: { '/amber': target } } },
    run: { op: 'migrate', data: move() },
  },
];

// ---- running them ----

const TABLES = ['Category', 'Novel', 'NovelCategory', 'Chapter'];

/** SQLite's own clock cannot be set, so times it writes during a case become the fixed one. Blood's test does the same. */
const FREEZE = [
  `CREATE TRIGGER frozen_insert AFTER INSERT ON Chapter WHEN NEW.updatedTime > '${FROZEN}' BEGIN UPDATE Chapter SET updatedTime = '${FROZEN}' WHERE id = NEW.id; END`,
  `CREATE TRIGGER frozen_update AFTER UPDATE OF updatedTime ON Chapter WHEN NEW.updatedTime > '${FROZEN}' BEGIN UPDATE Chapter SET updatedTime = '${FROZEN}' WHERE id = NEW.id; END`,
  `CREATE TRIGGER frozen_novel AFTER UPDATE OF lastUpdatedAt ON Novel WHEN NEW.lastUpdatedAt > '${FROZEN}' BEGIN UPDATE Novel SET lastUpdatedAt = '${FROZEN}' WHERE id = NEW.id; END`,
];

const lines: any[] = [];

describe('LNReader', () => {
  test.each(cases)('$name', async c => {
    const db = createTestDb();
    const library = [...(c.library ?? []), ...FREEZE];
    for (const sql of library) db.sqlite.executeSync(sql);
    Object.assign(mockState, {
      db,
      settings: new Map(Object.entries(c.settings ?? {})),
      sources: c.sources ?? {},
      covers: c.covers ?? {},
      asked: [],
      toasts: [],
    });
    const queued: any[] = [];
    const progress: any[] = [];
    let meta: any = {
      name: '',
      isRunning: false,
      progress: undefined,
      progressText: undefined,
    };
    const setMeta = (change: (m: any) => any) => {
      meta = change(meta);
      progress.push([meta.progress ?? null, meta.progressText ?? null]);
    };
    const enqueue = (tasks: any) =>
      queued.push(...(Array.isArray(tasks) ? tasks : [tasks]));
    const { op, id, plugin, path: at, options, data } = c.run;
    let error: string | null = null;
    let result: any = null;
    try {
      if (op === 'update') await updateLibrary(data ?? {}, setMeta, enqueue);
      if (op === 'novel')
        {await updateNovel(plugin, at, id, { ...options, enqueue });}
      if (op === 'page')
        {await updateNovelPage(plugin, c.run.name, at, id, c.run.page, {
          ...options,
          enqueue,
        });}
      if (op === 'interval')
        {result = await setNovelFetchInterval(id, c.run.days);}
      if (op === 'migrate') await migrateNovel(data, setMeta, enqueue);
    } catch (e) {
      error = (e as Error).message;
    }
    const tables = Object.fromEntries(
      TABLES.map(t => [
        t,
        db.sqlite.executeSync(`SELECT * FROM ${t} ORDER BY id`).rows,
      ]),
    );
    lines.push(
      JSON.parse(
        JSON.stringify({
          case: c.name,
          rows: c.rows ?? [],
          ordered: c.ordered ?? false,
          library,
          settings: c.settings ?? {},
          sources: c.sources ?? {},
          covers: c.covers ?? {},
          run: c.run,
          after: {
            error,
            result,
            said: meta.completionText ?? null,
            tables,
            settings: Object.fromEntries(mockState.settings),
            asked: mockState.asked,
            toasts: mockState.toasts,
            queued,
            progress,
          },
        }),
      ),
    );
    cleanupTestDb(db);
  });

  test('task kinds', () => {
    const chapters = [
      { chapterId: 11, chapterName: 'Chapter 1' },
      { chapterId: 12, chapterName: 'Chapter 2', novelId: 8 },
    ];
    const tasks: any[] = [
      {
        name: 'IMPORT_EPUB',
        data: { files: [{ filename: 'one.epub', uri: 'content://1' }] },
      },
      {
        name: 'IMPORT_EPUB',
        data: {
          files: [
            { filename: 'one.epub', uri: 'content://1' },
            { filename: 'two.epub', uri: 'content://2' },
          ],
        },
      },
      { name: 'EXPORT_EPUB', data: { novelName: 'Amber Road', novelId: 1 } },
      { name: 'UPDATE_LIBRARY' },
      {
        name: 'UPDATE_LIBRARY',
        data: { categoryId: 3, categoryName: 'Reading' },
      },
      { name: 'MIGRATE_NOVEL', data: move() },
      {
        name: 'DOWNLOAD_CHAPTER',
        data: {
          novelName: 'Amber Road',
          novelId: 7,
          pluginId: 'river',
          chapters,
        },
      },
      {
        name: 'DOWNLOAD_CHAPTER',
        data: {
          novelName: 'Copper Moon',
          pluginId: 'forest',
          chapters: chapters.slice(1),
        },
      },
      {
        name: 'DOWNLOAD_CHAPTER',
        data: {
          novelName: 'Empty Throne',
          pluginId: 'hill',
          chapters: chapters.slice(0, 1),
        },
      },
      {
        name: 'DOWNLOAD_CHAPTER',
        data: {
          novelName: 'Dawn Harbor',
          novelId: 9,
          chapters: chapters.slice(0, 1),
        },
      },
      ...['LOCAL', 'DRIVE', 'SELF_HOST', 'WEBDAV', 'S3'].flatMap(place =>
        ['BACKUP', 'RESTORE'].map(what => ({
          name: `${place}_${what}`,
          data: {},
        })),
      ),
    ];
    const queued = (task: any, state: string, progress?: number): any => ({
      id: '1',
      task,
      state,
      meta: { ...createBackgroundTaskMetadata(task, false), progress },
    });
    lines.push(
      JSON.parse(
        JSON.stringify({
          kinds: tasks.map(task => {
            const { name: title, progressText } = createBackgroundTaskMetadata(
              task,
              false,
            );
            return {
              payload: JSON.stringify(task),
              title,
              first: progressText ?? strings.common.preparing,
              queue: getBackgroundTaskQueueName(task),
              many: allowsDuplicateTask(task),
            };
          }),
          // For each task that is active, in each state, whether each new one has to wait.
          waits: ['queued', 'running', 'paused'].map(state =>
            tasks.map(there =>
              tasks.map(task =>
                willTaskWaitInQueue(task, [queued(there, state)]),
              ),
            ),
          ),
          lanes: [2, 3].map(n =>
            tasks.map(task =>
              willTaskWaitInQueue(
                task,
                tasks.slice(6, 6 + n).map(t => queued(t, 'running')),
              ),
            ),
          ),
          downloading: [undefined, 0, 0.5, 1].map(progress => {
            const { chapterIds, novelIds } = getDownloadIndex([
              queued(tasks[6], 'running', progress),
              queued(tasks[7], 'queued'),
              queued(tasks[3], 'running', 0.5),
            ]);
            return {
              progress: progress ?? null,
              chapters: [...chapterIds].sort(),
              novels: [...novelIds].sort(),
            };
          }),
        }),
      ),
    );
  });

  afterAll(() => {
    const out =
      process.env.LNB_FLOWS ?? path.join(__dirname, '../fixtures/flows.jsonl');
    writeFileSync(out, lines.map(l => `${JSON.stringify(l)}\n`).join(''));
  });
});
