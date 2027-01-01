// Records what LNReader's own backup and restore code does, for backup_tests.blood to compare with.
//
//   node_modules/.bin/jest --config blood/parts/backup/compare/jest.config.js
//
// It runs LNReader's functions on real databases and real files with made-up novels, and writes one line per case
// into blood/parts/backup/fixtures/backups.jsonl: what the app held, the backup, and everything that came of it.
// Only Android's files and zip archives are replaced, by Node's and Python's. `$ROOT` stands for the folder of a case.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import path from 'node:path';

const NOW = Date.UTC(2026, 5, 15, 10, 0, 0);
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

// Made by jest.config.js: LNReader asks for its folders before this file's own lines run.
const mockRoot = process.env.LNB_ROOT!;
const mockState = {
  db: null as any,
  settings: new Map<string, string | number | boolean>(),
  /** What a reload of the plugins answers. */
  broken: [] as string[],
  reloads: 0,
  /** The picked backup can only be read from its start to its end. */
  stream: false,
  archives: [] as string[],
};
const mockArchive = (act: string, from: string, to: string) =>
  execFileSync('python3', [
    '-I',
    path.join(__dirname, 'archive.py'),
    act,
    from,
    to,
  ]);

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
    getAllKeys: () => [...mockState.settings.keys()],
    set: (key: string, value: any) => {
      // MMKV takes nothing else, and says so.
      if (!['string', 'number', 'boolean'].includes(typeof value)) {
        throw new Error('Value type is not supported');
      }
      mockState.settings.set(key, value);
    },
    remove: (key: string) => mockState.settings.delete(key),
    contains: (key: string) => mockState.settings.has(key),
  }),
  useMMKVObject: () => [undefined, jest.fn()],
  useMMKVString: () => [undefined, jest.fn()],
}));
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US', languageCode: 'en' }],
}));
jest.mock('@hooks/persisted/useSelfHost', () => ({
  SELF_HOST_BACKUP: 'SELF_HOST_BACKUP',
}));
jest.mock('@hooks/persisted/useWebDavBackup', () => ({
  WEBDAV_BACKUP_CONFIG: 'WEBDAV_BACKUP_CONFIG',
}));
jest.mock('@hooks/persisted/useS3Backup', () => ({
  S3_BACKUP_CONFIG: 'S3_BACKUP_CONFIG',
}));
jest.mock('@hooks/persisted/migrations/trackerMigration', () => ({
  OLD_TRACKED_NOVEL_PREFIX: 'TRACKED_NOVEL_PREFIX',
}));
jest.mock('@hooks/persisted/useUpdates', () => ({
  LAST_UPDATE_TIME: 'LAST_UPDATE_TIME',
}));
jest.mock('@utils/sleep', () => ({ sleep: async () => undefined }));
jest.mock('@utils/showToast', () => ({ showToast: jest.fn() }));
jest.mock('@plugins/helpers/fetch', () => ({ downloadFile: jest.fn() }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('@plugins/pluginManager', () => ({
  LOCAL_PLUGIN_ID: 'local',
  INSTALLED_PLUGINS_KEY: 'INSTALL_PLUGINS',
  reloadInstalledPlugins: async () => {
    mockState.reloads++;
    return mockState.broken;
  },
}));
jest.mock('@modules/native-file', () => {
  const real = jest.requireActual('node:fs');
  const at = (p: string) => p.replace(/^file:\/\//, '');
  const list = (p: string) =>
    real
      .readdirSync(at(p), { withFileTypes: true })
      .sort((a: any, b: any) => (a.name < b.name ? -1 : 1))
      .map((e: any) => ({
        name: e.name,
        path: `${at(p)}/${e.name}`,
        isDirectory: e.isDirectory(),
      }));
  return {
    __esModule: true,
    default: {
      DocumentDirectoryPath: `${process.env.LNB_ROOT}/documents`,
      ExternalDirectoryPath: `${process.env.LNB_ROOT}/files`,
      ExternalCachesDirectoryPath: `${process.env.LNB_ROOT}/cache`,
      writeFile: async (p: string, s: string) => real.writeFileSync(at(p), s),
      readFile: async (p: string) => real.readFileSync(at(p), 'utf8'),
      fileSize: async (p: string) => real.statSync(at(p)).size,
      copyFile: async (a: string, b: string) => real.copyFileSync(at(a), at(b)),
      moveFile: async (a: string, b: string) => real.renameSync(at(a), at(b)),
      exists: async (p: string) => real.existsSync(at(p)),
      mkdir: async (p: string) =>
        void real.mkdirSync(at(p), { recursive: true }),
      unlink: async (p: string) => real.rmSync(at(p), { recursive: true }),
      readDir: async (p: string) => list(p),
    },
  };
});
jest.mock('@modules/native-zip-archive', () => {
  const real = jest.requireActual('node:fs');
  const node = jest.requireActual('node:path');
  const inside = (handle: number, p: string) =>
    node.join(mockState.archives[handle], p);
  const open = (from: string) => {
    const to = real.mkdtempSync(`${mockRoot}/open-`);
    mockArchive('unpack', from.replace(/^file:\/\//, ''), to);
    return to;
  };
  const refused = (from: string) => {
    if (mockState.stream && from.endsWith('picked.zip')) {
      throw Object.assign(new Error('not seekable'), { code: 'NOT_SEEKABLE' });
    }
  };
  return {
    __esModule: true,
    default: {
      unzip: async (from: string, to: string) =>
        mockArchive('unpack', from, to),
      zip: async (from: string, to: string) => mockArchive('pack', from, to),
      readEntry: async (from: string, name: string) => {
        refused(from);
        const file = node.join(open(from), name);
        if (real.existsSync(file) && real.statSync(file).size > 1024 * 1024) {
          throw Object.assign(new Error('too large'), {
            code: 'ENTRY_TOO_LARGE',
          });
        }
        return real.existsSync(file) ? real.readFileSync(file, 'utf8') : null;
      },
      openArchive: async (from: string) => {
        refused(from);
        return mockState.archives.push(open(from)) - 1;
      },
      closeArchive: async () => undefined,
      archiveEntryExists: async (h: number, p: string) =>
        real.existsSync(inside(h, p)),
      archiveEntrySize: async (h: number, p: string) =>
        real.statSync(inside(h, p)).size,
      readArchiveDir: async (h: number, p: string) =>
        real
          .readdirSync(inside(h, p), { withFileTypes: true })
          .sort((a: any, b: any) => (a.name < b.name ? -1 : 1))
          .map((e: any) => ({
            name: e.name,
            path: `${p}/${e.name}`,
            isDirectory: e.isDirectory(),
          })),
      readArchiveFile: async (h: number, p: string) =>
        real.readFileSync(inside(h, p), 'utf8'),
      extractArchiveFile: async (h: number, p: string, to: string) =>
        real.copyFileSync(inside(h, p), to),
    },
  };
});

import {
  cleanupTestDb,
  createTestDb,
} from '@database/queries/__tests__/testDb';
import { createBackup, restoreBackup } from '@services/backup/local';

const ROOT = '$ROOT';
const real = (s: string) => s.replaceAll(ROOT, mockRoot);
const made = (s: string) => s.replaceAll(mockRoot, ROOT);

/** Files by their path. An object is a zip with files of its own. */
type Files = { [path: string]: string | Files };

// ---- the made-up library ----

const text = (v: any) =>
  v === null || v === undefined
    ? 'NULL'
    : typeof v === 'number'
      ? `${v}`
      : `'${String(v).replaceAll("'", "''")}'`;
const insert = (table: string, row: Record<string, any>) =>
  `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(text).join(', ')})`;

const novelRow = (id: number, pluginId: string, name: string, more = {}) => ({
  id,
  pluginId,
  path: `/${name.toLowerCase().replaceAll(' ', '-')}`,
  name,
  inLibrary: 1,
  status: 'Ongoing',
  ...more,
});
const novel = (id: number, pluginId: string, name: string, more = {}) =>
  insert('Novel', novelRow(id, pluginId, name, more));
const chapter = (id: number, novelId: number, n: number, more = {}) =>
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
const category = (id: number, name: string, sort = id) =>
  insert('Category', { id, name, sort });
const link = (novelId: number, categoryId: number, pinned = 0) =>
  insert('NovelCategory', { novelId, categoryId, pinned });

const plugin = (id: string, version = '1.0.0') => ({
  id,
  name: `Source ${id}`,
  version,
  lang: 'English',
  site: `https://${id}.example`,
});
const registry = (...all: any[]) => JSON.stringify(all);

const library = [
  category(3, 'Reading'),
  category(4, 'Später — 後で', 9),
  novel(1, 'river', 'Amber Road', {
    cover: `file://${ROOT}/files/Novels/river/1/cover.png?17`,
    summary: 'A "quoted" line\nand a second with \\ and é漢字🙂',
    author: 'A. Writer',
    genres: 'Fantasy,Drama',
    totalPages: 3,
    lastReadAt: '2026-06-02 10:00:00',
    nextUpdate: '2026-06-20T10:00:00.000Z',
  }),
  novel(2, 'river', 'Blue Lantern', {
    status: 'Completed',
    cover: 'https://river.example/blue.png',
  }),
  novel(3, 'forest', 'Copper Moon', {
    cover: `file://${ROOT}/files/Novels/forest/3/cover.png`,
  }),
  novel(5, 'local', 'My Own Book', { isLocal: 1 }),
  novel(6, 'hill', 'Not In Library', { inLibrary: 0 }),
  link(1, 3, 1),
  link(1, 4),
  link(2, 1),
  link(3, 4, 1),
  link(5, 2),
  chapter(1, 1, 1, {
    unread: 0,
    readTime: '2026-06-01 10:00:00',
    isDownloaded: 1,
    bookmark: 1,
    progress: 100,
  }),
  chapter(2, 1, 2, {
    unread: 0,
    readTime: '2026-06-02 10:00:00',
    progress: 40,
    page: '2',
  }),
  chapter(3, 1, 3, { chapterNumber: 2.5 }),
  chapter(4, 2, 1),
  chapter(7, 3, 1, { isDownloaded: 1, releaseTime: 'June 1, 2026' }),
  chapter(8, 5, 1, { isDownloaded: 1 }),
  chapter(9, 6, 1, { unread: 0, readTime: '2026-06-03 10:00:00' }),
];
const libraryFiles: Files = {
  'files/Novels/river/1/cover.png': 'cover of Amber Road',
  'files/Novels/river/1/1/index.html': '<p>Chapter one — é漢字</p>',
  'files/Novels/river/1/1/0.b64.png': 'picture',
  'files/Novels/forest/3/cover.png': 'cover of Copper Moon',
  'files/Novels/forest/3/7/index.html': '<p>Copper</p>',
  'files/Novels/local/5/8/index.html': '<p>Own</p>',
  'documents/Plugins/river/index.js': 'river code',
  'documents/Plugins/river/plugin.css': 'river style',
  'documents/Plugins/forest/index.js': 'forest code',
};
const librarySettings = {
  APP_SETTINGS: '{"disableHapticFeedback":true}',
  CHAPTER_GENERAL_SETTINGS: '{"pageReader":false}',
  'LAST_READ_PREFIX_river_/amber-road':
    '{"id":2,"novelId":1,"path":"/c2","name":"Chapter 2"}',
  IS_ONBOARDED: true,
  SELF_HOST_BACKUP: '{"host":"https://host.example"}',
  WEBDAV_BACKUP_CONFIG: '{"url":"https://dav.example","password":"made up"}',
  S3_BACKUP_CONFIG: '{"bucket":"made-up"}',
  LAST_UPDATE_TIME: '2026-06-14',
  TRACKED_NOVEL_PREFIX: '[]',
  APP_SERVICE: '[]',
  INSTALL_PLUGINS: registry(plugin('river'), plugin('forest')),
};

type Case = {
  name: string;
  /** The checklist rows it stands for. */
  rows?: string[];
  library?: string[];
  settings?: Record<string, any>;
  files?: Files;
  broken?: string[];
  stream?: boolean;
  /** Where the picked backup lies. */
  at?: string;
} & ({ create: Record<string, any> } | { restore: Files });

const ALL = {
  library: true,
  settings: true,
  plugins: true,
  downloadedFiles: true,
};
const manifest = (sections: any = ALL, more = {}) =>
  JSON.stringify({ appVersion: '2.0.0', formatVersion: 2, sections, ...more });

const savedChapter = (id: number, novelId: number, n: number, more = {}) => ({
  id,
  novelId,
  path: `/c${n}`,
  name: `Chapter ${n}`,
  releaseTime: '',
  bookmark: false,
  unread: true,
  readTime: null,
  isDownloaded: false,
  updatedTime: null,
  chapterNumber: n,
  page: '1',
  position: n - 1,
  progress: null,
  ...more,
});
const savedNovel = (
  id: number,
  pluginId: string,
  name: string,
  chapters: any[] = [savedChapter(id * 10, id, 1)],
  more = {},
) => ({
  chapters,
  id,
  path: `/${name.toLowerCase().replaceAll(' ', '-')}`,
  pluginId,
  name,
  cover: null,
  summary: null,
  author: null,
  artist: null,
  status: 'Ongoing',
  genres: null,
  inLibrary: true,
  isLocal: false,
  totalPages: 0,
  ...more,
});
const novels = (...all: any[]): Files =>
  Object.fromEntries(
    all.map(n => [`NovelAndChapters/${n.id}.json`, JSON.stringify(n)]),
  );
const savedCategory = (
  id: number,
  name: string,
  novelIds: any = [],
  pinnedNovelIds: any = [],
) => ({ id, name, sort: id, novelIds, pinnedNovelIds });
const categories = (...all: any[]): Files => ({
  'Category.json': JSON.stringify(all),
});

const read = (id: number, novelId: number, n: number, when: string) =>
  savedChapter(id, novelId, n, { unread: false, readTime: when, progress: 30 });

const whole: Files = {
  'Version.json': manifest(),
  ...novels(
    savedNovel(
      11,
      'river',
      'Amber Road',
      [
        read(101, 11, 1, '2026-05-01 10:00:00'),
        read(102, 11, 2, '2026-05-02 10:00:00'),
        savedChapter(103, 11, 3, { isDownloaded: true }),
      ],
      { cover: '/Novels/river/11/cover.png?5' },
    ),
    savedNovel(12, 'river', 'Blue Lantern', undefined, {
      cover: 'https://river.example/blue.png',
    }),
    savedNovel(13, 'forest', 'Copper Moon', undefined, {
      cover: '/Novels/forest/13/cover.png',
    }),
    savedNovel(14, 'hill', 'Dawn Harbor'),
    savedNovel(15, 'local', 'My Own Book', undefined, { isLocal: true }),
  ),
  'Covers/11': 'saved cover of Amber Road',
  ...categories(
    savedCategory(1, 'Default', [12, 14]),
    savedCategory(2, 'Local', [15]),
    savedCategory(3, 'Reading', [11, 13, 99], [11, 99]),
    savedCategory(7, 'Später — 後で', [13], [13]),
  ),
  'Setting.json': JSON.stringify({
    APP_SETTINGS: '{"disableHapticFeedback":true}',
    IS_ONBOARDED: true,
    SOME_NUMBER: 3.5,
    SOME_FLAG: false,
    EMPTY: '',
    LAST_UPDATE_TIME: 'never restored',
    WEBDAV_BACKUP_CONFIG: 'never restored',
    'LAST_READ_PREFIX_river_/amber-road':
      '{"id":102,"novelId":11,"path":"/c2","name":"Chapter 2"}',
    'LAST_READ_PREFIX_gone_/nowhere': '{"path":"/c9"}',
  }),
  'Plugins.json': registry(plugin('river', '2.0.0'), plugin('forest')),
  'plugins.zip': {
    'river/index.js': 'restored river code',
    'forest/index.js': 'restored forest code',
  },
  'novel-files.zip': {
    'river/11/cover.png': 'cover among the files',
    'river/11/103/index.html': '<p>three</p>',
    'river/11/103/images/0.png': 'picture',
    'river/11/999/index.html': '<p>of no chapter</p>',
    'river/99/1/index.html': '<p>of no novel</p>',
    'forest/13/130/index.html': '<p>Copper</p>',
  },
};
const without = (files: Files, ...names: string[]): Files =>
  Object.fromEntries(
    Object.entries(files).filter(
      ([name]) => !names.some(n => name === n || name.startsWith(`${n}/`)),
    ),
  );
const only = (sections: Partial<typeof ALL>, ...names: string[]): Files => ({
  'Version.json': manifest({
    library: false,
    settings: false,
    plugins: false,
    downloadedFiles: false,
    ...sections,
  }),
  ...Object.fromEntries(
    Object.entries(whole).filter(([name]) =>
      names.some(n => name === n || name.startsWith(`${n}/`)),
    ),
  ),
});
const EMPTY = { '.lnreader-empty-section': '' };
const LIBRARY = ['NovelAndChapters', 'Covers', 'Category.json'];
const lastRead = (settings: Record<string, any>, ...all: any[]): Files => ({
  ...only({ library: true, settings: true }),
  ...novels(...all),
  ...categories(),
  'Setting.json': JSON.stringify(settings),
});
const existing = {
  library,
  settings: librarySettings,
  files: libraryFiles,
};

const cases: Case[] = [
  { name: 'back up everything', ...existing, create: { options: ALL } },
  { name: 'back up without options', ...existing, create: {} },
  ...(['library', 'settings', 'plugins', 'downloadedFiles'] as const).flatMap(
    (key): Case[] => [
      {
        name: `back up all but ${key}`,
        ...existing,
        create: { options: { ...ALL, [key]: false } },
      },
      {
        name: `back up only ${key}`,
        ...existing,
        create: {
          options: {
            library: false,
            settings: false,
            plugins: false,
            downloadedFiles: false,
            [key]: true,
          },
        },
      },
    ],
  ),
  { name: 'back up an empty app', create: { options: ALL } },
  {
    name: 'back up novels whose covers are gone',
    library,
    create: { options: ALL },
  },
  {
    name: 'back up novels whose covers are gone, without files',
    library,
    create: { options: { ...ALL, downloadedFiles: false } },
  },
  {
    name: 'back up empty folders',
    ...existing,
    files: { 'files/Novels/river/1/': '', 'documents/Plugins/river/': '' },
    create: { options: ALL },
  },

  { name: 'restore everything into an empty app', restore: whole },
  { name: 'restore into a library', ...existing, restore: whole },
  {
    name: 'restore a stream',
    stream: true,
    restore: whole,
  },
  {
    name: 'restore the copy an earlier restore left',
    at: 'cache/BackupData-source.zip',
    restore: whole,
  },
  {
    name: 'restore a backup among the working files',
    at: 'cache/BackupData/kept.zip',
    restore: whole,
  },
  {
    name: 'restore beside what a killed restore left',
    files: {
      'cache/BackupData/old.txt': 'old',
      'cache/BackupData-source.zip': 'old',
    },
    restore: whole,
  },
  {
    name: 'restore with plugins that do not run',
    broken: ['forest', 'hill'],
    restore: whole,
  },
  {
    name: 'restore the library alone',
    ...existing,
    restore: only({ library: true }, ...LIBRARY),
  },
  {
    name: 'restore the library with its files',
    restore: only(
      { library: true, downloadedFiles: true },
      ...LIBRARY,
      'novel-files.zip',
    ),
  },
  {
    name: 'restore the settings alone',
    ...existing,
    restore: only({ settings: true }, 'Setting.json'),
  },
  {
    name: 'restore the plugins alone',
    ...existing,
    restore: only({ plugins: true }, 'Plugins.json', 'plugins.zip'),
  },
  {
    name: 'restore files without their library',
    ...existing,
    restore: {
      'Version.json': manifest({ ...ALL, library: false }),
      ...without(whole, 'Version.json', ...LIBRARY),
    },
  },
  {
    name: 'restore sections that are not named',
    restore: { ...whole, 'Version.json': manifest({ settings: false }) },
  },
  {
    name: 'restore empty sections',
    restore: { ...whole, 'plugins.zip': EMPTY, 'novel-files.zip': EMPTY },
  },
  {
    name: 'restore a backup of an empty app',
    ...existing,
    restore: {
      'Version.json': manifest(),
      ...categories(savedCategory(1, 'Default'), savedCategory(2, 'Local')),
      'Setting.json': '{}',
      'Plugins.json': '[]',
      'plugins.zip': EMPTY,
      'novel-files.zip': EMPTY,
    },
  },

  ...[3, 2.5, 99].map((formatVersion): Case => ({
    name: `refuse format ${formatVersion}`,
    ...existing,
    restore: { ...whole, 'Version.json': manifest(ALL, { formatVersion }) },
  })),
  {
    name: 'refuse a manifest that is too long',
    ...existing,
    restore: {
      ...without(whole, ...LIBRARY),
      'Version.json': manifest(ALL, { more: 'x'.repeat(1024 * 1024) }),
    },
  },

  ...Object.entries({
    'with its version': '{"version":"1.1.19"}',
    'without a manifest': undefined,
    'with a broken manifest': '{"formatVersion":',
    'with an array for a manifest': '[]',
    'with format 2 in words': manifest(ALL, { formatVersion: '3' }),
    'with format 2 and no sections': manifest(null),
  }).map(([how, version]): Case => ({
    name: `restore an old backup ${how}`,
    ...existing,
    restore: {
      ...without(
        whole,
        'Version.json',
        'Plugins.json',
        'plugins.zip',
        'novel-files.zip',
      ),
      ...(version === undefined ? {} : { 'Version.json': version }),
      'Setting.json': JSON.stringify({
        APP_SETTINGS: '{}',
        INSTALL_PLUGINS: registry(plugin('river', '1.5.0'), plugin('sea')),
      }),
      'download.zip': {
        'Plugins/river/index.js': 'old river code',
        'Plugins/sea/index.js': 'old sea code',
        'Novels/river/11/101/index.html': '<p>one</p>',
        'Novels/river/11/cover.png': 'old cover',
        'Novels/forest/13/130/index.html': '<p>Copper</p>',
        'other.txt': 'of nothing',
      },
    },
  })),
  {
    name: 'restore an old backup with its plugins as a list',
    restore: {
      'Version.json': '{"version":"1.1.19"}',
      ...categories(),
      'Setting.json': JSON.stringify({ INSTALL_PLUGINS: [plugin('sea')] }),
      'download.zip': { 'Plugins/sea/index.js': 'old sea code' },
    },
  },
  {
    name: 'restore an old backup without its files',
    ...existing,
    restore: {
      'Version.json': '{"version":"1.1.19"}',
      ...novels(savedNovel(11, 'river', 'Amber Road')),
      ...categories(),
      'Setting.json': '{}',
    },
  },

  {
    name: 'restore what is left of a broken backup',
    ...existing,
    restore: {
      ...whole,
      'NovelAndChapters/20.json': '{"id":20,',
      'NovelAndChapters/21.json': '[]',
      'NovelAndChapters/22.json': 'null',
      'NovelAndChapters/23.json': '{"id":23,"pluginId":"sea","path":"/x"}',
      'NovelAndChapters/24.json':
        '{"id":24,"pluginId":5,"path":"/x","chapters":[]}',
      ...novels(
        savedNovel(25, 'sea', 'Numbered Cover', undefined, { cover: 7 }),
        savedNovel(26, 'sea', 'No Name', undefined, { name: null }),
      ),
      ...categories(
        savedCategory(3, 'Reading', [11]),
        savedCategory(5, 'No List', null),
        savedCategory(6, 'Loose', [12], null),
        null,
      ),
      'Setting.json': '{"A":',
      'Plugins.json': '{}',
    },
  },
  {
    name: 'restore a backup with parts missing',
    ...existing,
    restore: without(whole, ...LIBRARY, 'Setting.json', 'Plugins.json'),
  },
  {
    name: 'restore categories that are no list',
    restore: { ...whole, 'Category.json': '{"a":1}' },
  },
  ...['plugins.zip', 'novel-files.zip'].map((name): Case => ({
    name: `restore a backup without ${name}`,
    restore: without(whole, name),
  })),
  {
    name: 'restore settings up to one that cannot be kept',
    ...existing,
    restore: {
      ...only({ settings: true }),
      'Setting.json': '{"FIRST":"1","BAD":null,"LAST":"2"}',
    },
  },
  {
    name: 'restore settings with a broken list of plugins',
    ...existing,
    restore: {
      ...only({ settings: true }),
      'Setting.json': '{"FIRST":"1","INSTALL_PLUGINS":"{}"}',
    },
  },

  {
    name: 'restore one novel that the backup has twice',
    restore: {
      'Version.json': manifest({ ...ALL, plugins: false }),
      ...novels(
        savedNovel(1, 'river', 'Amber Road', [savedChapter(1, 1, 1)], {
          cover: '/Novels/river/1/cover.png',
        }),
        savedNovel(
          2,
          'river',
          'Amber Road',
          [read(2, 2, 1, '2026-05-01 10:00:00'), savedChapter(3, 2, 2)],
          { cover: '/Novels/river/2/cover.png' },
        ),
      ),
      'Covers/1': 'first cover',
      'Covers/2': 'second cover',
      ...categories(
        savedCategory(1, 'Default', [1]),
        savedCategory(3, 'Two', [1, 2], [2]),
      ),
      'Setting.json': '{}',
      'novel-files.zip': {
        'river/1/1/index.html': '<p>first</p>',
        'river/2/3/index.html': '<p>second</p>',
      },
    },
  },
  {
    name: 'restore 201 novels',
    restore: {
      ...only({ library: true }),
      ...novels(
        ...Array.from({ length: 201 }, (_, i) =>
          savedNovel(i + 1, 'river', `Novel ${i + 1}`),
        ),
      ),
      ...categories(savedCategory(3, 'Many', [1, 201])),
    },
  },
  {
    name: 'restore 200 novels',
    restore: {
      ...only({ library: true }),
      ...novels(
        ...Array.from({ length: 200 }, (_, i) =>
          savedNovel(i + 1, 'river', `Novel ${i + 1}`, []),
        ),
      ),
      ...categories(),
    },
  },

  {
    name: 'restore the chapter read last by its path',
    ...existing,
    restore: lastRead(
      { 'LAST_READ_PREFIX_river_/amber-road': '{"id":5,"path":"/c1"}' },
      savedNovel(11, 'river', 'Amber Road', [
        read(101, 11, 1, '2026-05-01 10:00:00'),
        read(102, 11, 2, '2026-05-02 10:00:00'),
      ]),
    ),
  },
  {
    name: 'restore the chapter read last from the history',
    ...existing,
    restore: lastRead(
      { 'LAST_READ_PREFIX_river_/amber-road': '{"id":5,"path":"/gone"}' },
      savedNovel(11, 'river', 'Amber Road', [
        read(101, 11, 1, '2026-05-01 10:00:00'),
        read(102, 11, 2, '2026-07-02 10:00:00'),
      ]),
      savedNovel(12, 'river', 'Blue Lantern', [
        read(103, 12, 1, '2026-05-01 10:00:00'),
      ]),
    ),
  },
  {
    name: 'forget a chapter read last that nobody read',
    ...existing,
    restore: lastRead(
      {
        'LAST_READ_PREFIX_river_/blue-lantern': 'not JSON',
        'LAST_READ_PREFIX_forest_/copper-moon': '{"path":"/c1"}',
        'LAST_READ_PREFIX_hill_/not-in-library': '{"path":"/gone"}',
        'LAST_READ_PREFIX_number': 4,
      },
      savedNovel(11, 'river', 'Amber Road'),
      savedNovel(12, 'river', 'Blue Lantern'),
    ),
  },
];

const fill = (files: Files, folder: string) => {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(folder, name);
    if (name.endsWith('/')) {
      fs.mkdirSync(file, { recursive: true });
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (typeof content === 'string') fs.writeFileSync(file, real(content));
    else pack(content, file);
  }
};
const pack = (files: Files, to: string) => {
  const from = fs.mkdtempSync(`${mockRoot}/pack-`);
  fill(files, from);
  mockArchive('pack', from, to);
  fs.rmSync(from, { recursive: true });
};
/** Every file in `folder`, and what is in the zips there. */
const found = (folder: string, deep = true): Files => {
  const out: Files = {};
  const walk = (at: string) => {
    if (!fs.existsSync(path.join(folder, at))) return;
    for (const e of fs.readdirSync(path.join(folder, at), {
      withFileTypes: true,
    })) {
      const name = path.join(at, e.name);
      if (e.isDirectory()) {walk(name);}
      else if (!deep) {out[name] = '';}
      else if (name.endsWith('.zip'))
        {out[name] = unpack(path.join(folder, name));}
      else {out[name] = made(fs.readFileSync(path.join(folder, name), 'utf8'));}
    }
  };
  walk('');
  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
};
const unpack = (file: string): Files => {
  const to = fs.mkdtempSync(`${mockRoot}/look-`);
  mockArchive('unpack', file, to);
  const all = found(to);
  fs.rmSync(to, { recursive: true });
  return all;
};

const TABLES = ['Novel', 'Chapter', 'Category', 'NovelCategory'];
const lines: any[] = [];

describe('backups', () => {
  test.each(cases.map(c => [c.name, c] as const))('%s', async (_, c) => {
    for (const name of fs.readdirSync(mockRoot)) {
      fs.rmSync(path.join(mockRoot, name), { recursive: true });
    }
    for (const name of ['files', 'documents', 'cache']) {
      fs.mkdirSync(path.join(mockRoot, name));
    }
    const db = createTestDb();
    for (const sql of c.library ?? []) db.sqlite.executeSync(real(sql));
    fill(c.files ?? {}, mockRoot);
    Object.assign(mockState, {
      db,
      settings: new Map(Object.entries(c.settings ?? {})),
      broken: c.broken ?? [],
      stream: c.stream ?? false,
      reloads: 0,
      archives: [],
    });
    const picked = path.join(mockRoot, c.at ?? 'picked.zip');
    let bytes: string | undefined;
    if ('restore' in c) {
      fs.mkdirSync(path.dirname(picked), { recursive: true });
      pack(c.restore, picked);
      bytes = fs.readFileSync(picked).toString('base64');
    }

    const progress: [number | null, string | null][] = [];
    let meta: any = {};
    const setMeta = (change: (m: any) => any) => {
      meta = change(meta);
      progress.push([meta.progress ?? null, meta.progressText ?? null]);
    };
    let error: string | null = null;
    try {
      if ('create' in c) {
        await createBackup({ destinationUri: picked, ...c.create }, setMeta);
      } else {
        await restoreBackup({ sourceUri: picked }, setMeta);
      }
    } catch (e: any) {
      error = made(e.message);
    }
    const backup =
      'create' in c && fs.existsSync(picked) ? unpack(picked) : undefined;
    // A backup's working files stay in LNReader's cache until the next one; this app removes them.
    const files = found(path.join(mockRoot, 'files'));
    const documents = found(path.join(mockRoot, 'documents'));
    lines.push({
      case: c.name,
      library: c.library ?? [],
      settings: c.settings ?? {},
      files: c.files ?? {},
      broken: c.broken ?? [],
      stream: c.stream ?? false,
      at: c.at ?? 'picked.zip',
      ...('create' in c ? { create: c.create } : { restore: bytes }),
      after: {
        error,
        progress,
        said:
          error === null ? (meta.completionText ?? meta.progressText) : null,
        backup,
        settings: JSON.parse(
          made(JSON.stringify(Object.fromEntries(mockState.settings))),
        ),
        files,
        documents,
        reloads: mockState.reloads,
        left:
          'restore' in c
            ? Object.keys(found(path.join(mockRoot, 'cache'), false))
            : undefined,
        tables: Object.fromEntries(
          TABLES.map(t => [
            t,
            JSON.parse(
              made(
                JSON.stringify(
                  db.sqlite.executeSync(`SELECT * FROM ${t} ORDER BY id`).rows,
                ),
              ),
            ),
          ]),
        ),
      },
    });
    cleanupTestDb(db);
  });

  afterAll(() => {
    fs.rmSync(mockRoot, { recursive: true });
    const out =
      process.env.LNB_BACKUPS ??
      path.join(__dirname, '../fixtures/backups.jsonl');
    fs.writeFileSync(out, lines.map(l => `${JSON.stringify(l)}\n`).join(''));
  });
});
