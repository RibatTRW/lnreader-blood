import fs from 'fs';
import os from 'os';
import path from 'path';
import * as babel from '@babel/core';
import { open } from '@op-engineering/op-sqlite';
import { drizzle } from 'drizzle-orm/op-sqlite';
import { schema } from '@database/schema';
import {
  __resetDbManagerForTests,
  createDbManager,
} from '@database/manager/manager';

let mockActiveFixtureDb: {
  sqlite: any;
  drizzleDb: any;
  dbManager: any;
} | null = null;

jest.mock('@database/db', () => ({
  __esModule: true,
  get db() {
    if (!mockActiveFixtureDb) {
      throw new Error('mockActiveFixtureDb not initialized');
    }
    return mockActiveFixtureDb.sqlite;
  },
  get drizzleDb() {
    if (!mockActiveFixtureDb) {
      throw new Error('mockActiveFixtureDb not initialized');
    }
    return mockActiveFixtureDb.drizzleDb;
  },
  get dbManager() {
    if (!mockActiveFixtureDb) {
      throw new Error('mockActiveFixtureDb not initialized');
    }
    return mockActiveFixtureDb.dbManager;
  },
  useInitDatabase: jest.fn(),
}));

import {
  deleteCategoryById,
  getCategoriesFromDb,
} from '@database/queries/CategoryQueries';
import {
  getLibraryNovelsFromDb,
  getUpcomingNovelsQuery,
} from '@database/queries/LibraryQueries';
import { getHistoryFromDb } from '@database/queries/HistoryQueries';
import {
  getAggregateStatsFromDb,
  getTopCategoriesByTimeSpentFromDb,
  getTopNovelsByTimeSpentFromDb,
} from '@database/queries/StatsQueries';
import { setNovelFetchInterval } from '@services/updates/novelSchedule';
import {
  buildLibraryGenres,
  filterNovelsByGenres,
} from '@screens/library/utils/genres';
import { deleteChapter } from '@database/queries/ChapterQueries';

/**
 * Execute LNReader's REAL database query modules against the synthetic fixture DB
 * (using the repository's existing @op-engineering/op-sqlite + drizzle-orm Jest db harness).
 *
 * Writes JSON keyed by exact parity-inventory row id to process.env.LNB_DB_ROWS_OUT.
 */
function openFixtureDb(srcDbPath: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lnb-jest-db-'));
  const copyPath = path.join(dir, 'lnreader.db');
  fs.copyFileSync(srcDbPath, copyPath);
  const sqlite = open({ name: 'lnreader.db', location: dir });
  (sqlite as any).executeAsync ??= async (q: string, p?: any[]) =>
    sqlite.executeSync(q, p);
  (sqlite as any).executeRawAsync ??= async (q: string, p?: any[]) => {
    if (typeof (sqlite as any).executeRaw === 'function') {
      return (sqlite as any).executeRaw(q, p);
    }
    const res = sqlite.executeSync(q, p);
    return (res.rows ?? []).map((r: any) => Object.values(r));
  };
  sqlite.executeSync('PRAGMA foreign_keys = ON');
  const orm = drizzle(sqlite, { schema });
  __resetDbManagerForTests();
  const dbManager = createDbManager(orm);
  mockActiveFixtureDb = { sqlite, drizzleDb: orm, dbManager };
  return {
    sqlite,
    orm,
    dbManager,
    cleanup() {
      mockActiveFixtureDb = null;
      try {
        sqlite.close();
      } catch {
        // ignore
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

// Load the REAL top-level `toExtendedCategories` directly from useLibrary.ts in memory
// (zero edits to src/). When mode === 'break_lib02', flip its `if (cat.id !== 1)` guard
// to `if (true)` in memory so the deliberate break executes against LNReader's real code.
function loadRealToExtendedCategories(
  breakGuard: boolean,
): (rows: any[]) => any[] {
  const filePath = path.resolve(
    __dirname,
    '../../src/screens/library/hooks/useLibrary.ts',
  );
  let src = fs.readFileSync(filePath, 'utf8');
  if (breakGuard) {
    const target = 'if (cat.id !== 1) {';
    if (!src.includes(target)) {
      throw new Error('Could not find LIB-02 guard in useLibrary.ts');
    }
    src = src.replace(target, 'if (true) {');
  }
  src += '\nexport { toExtendedCategories as __toExtendedCategories };\n';
  const transformed = babel.transformSync(src, {
    filename: filePath,
    babelrc: false,
    configFile: false,
    presets: [
      [
        '@babel/preset-env',
        { targets: { node: 'current' }, modules: 'commonjs' },
      ],
      '@babel/preset-typescript',
    ],
  });
  if (!transformed?.code) {
    throw new Error('Failed to transform useLibrary.ts');
  }
  const mod = { exports: {} as any };
  const stubRequire = () => ({});
  const fn = new Function('exports', 'require', 'module', transformed.code);
  fn(mod.exports, stubRequire, mod);
  return mod.exports.__toExtendedCategories;
}

function visibleCategoryTabs(
  rows: Awaited<ReturnType<typeof getCategoriesFromDb>>,
  toExtendedCategoriesFn: (rows: any[]) => any[],
) {
  return toExtendedCategoriesFn(rows).map((c: any) => ({
    id: c.id,
    name: c.name,
    novel_count:
      c.novelIds.length > 0 && c.novelIds[0] !== 0 ? c.novelIds.length : 0,
  }));
}

// Load the REAL `matchingNovels` expression directly from LibraryScreen.tsx using
// @babel/core's AST parser in memory (zero edits to src/, no hand-copied filter).
function loadRealLibrarySearchFilter(): (
  unfilteredNovels: Awaited<ReturnType<typeof getLibraryNovelsFromDb>>,
  searchText: string,
) => { id: number; name: string }[] {
  const filePath = path.resolve(
    __dirname,
    '../../src/screens/library/LibraryScreen.tsx',
  );
  const src = fs.readFileSync(filePath, 'utf8');
  const ast = babel.parseSync(src, {
    filename: filePath,
    babelrc: false,
    configFile: false,
    presets: ['@babel/preset-typescript'],
    parserOpts: { plugins: ['jsx', 'typescript'] },
  });
  let exprCode: string | null = null;
  function walk(node: any) {
    if (!node || typeof node !== 'object' || exprCode) return;
    if (
      node.type === 'VariableDeclarator' &&
      node.id?.type === 'Identifier' &&
      node.id.name === 'matchingNovels' &&
      node.init
    ) {
      exprCode = src.slice(node.init.start, node.init.end);
      return;
    }
    for (const key of Object.keys(node)) {
      const val = node[key];
      if (Array.isArray(val)) val.forEach(walk);
      else if (val && typeof val === 'object') walk(val);
    }
  }
  walk(ast);
  if (!exprCode) {
    throw new Error('Could not find matchingNovels in LibraryScreen.tsx');
  }
  const transformed = babel.transformSync(`const result = (${exprCode});`, {
    filename: 'matchingNovels.ts',
    babelrc: false,
    configFile: false,
    presets: [
      [
        '@babel/preset-env',
        { targets: { node: 'current' }, modules: 'commonjs' },
      ],
      '@babel/preset-typescript',
    ],
  });
  if (!transformed?.code) {
    throw new Error('Failed to transform matchingNovels expression');
  }
  const evalFn = new Function(
    'unfilteredNovels',
    'searchLower',
    `${transformed.code}\nreturn result;`,
  );
  return (unfilteredNovels, searchText) =>
    evalFn(unfilteredNovels, searchText.toLowerCase())
      .map((n: any) => ({ id: n.id, name: n.name }))
      .sort((a: any, b: any) => a.id - b.id);
}

const filterBySearch = loadRealLibrarySearchFilter();

test('record LNReader DB query baseline rows from fixture DB', async () => {
  const fixtureDb = process.env.LNB_FIXTURE_DB;
  const outPath = process.env.LNB_DB_ROWS_OUT;
  if (!fixtureDb || !outPath) {
    throw new Error('LNB_FIXTURE_DB and LNB_DB_ROWS_OUT env vars are required');
  }

  // Optional deliberate break modes used by prove_runner.py
  const mode = process.env.LNB_DB_MODE || 'clean';

  const db = openFixtureDb(fixtureDb);
  try {
    // 1. LIB-02: empty and non-empty Default category tabs using REAL useLibrary.ts:toExtendedCategories
    const toExtendedCategoriesFn = loadRealToExtendedCategories(
      mode === 'break_lib02',
    );
    const emptyRows = await getCategoriesFromDb();
    const emptyVisible = visibleCategoryTabs(emptyRows, toExtendedCategoriesFn);
    db.sqlite.executeSync('SAVEPOINT lib02_non_empty');
    db.sqlite.executeSync(
      'INSERT OR IGNORE INTO NovelCategory (novelId, categoryId, pinned) VALUES (1, 1, 0)',
    );
    const nonEmptyRows = await getCategoriesFromDb();
    const nonEmptyVisible = visibleCategoryTabs(
      nonEmptyRows,
      toExtendedCategoriesFn,
    );
    db.sqlite.executeSync('ROLLBACK TO SAVEPOINT lib02_non_empty');
    db.sqlite.executeSync('RELEASE SAVEPOINT lib02_non_empty');

    // 2. LIB-07: Library search (name or author, case-insensitive)
    const allLib = await getLibraryNovelsFromDb('id ASC');
    const searchInputs = {
      ar: 'الفانوس',
      zh: '山间',
      ja: '時計店',
      ko: '도서관',
      '5000_author': 'fixture author',
    };
    const searchExpected = Object.fromEntries(
      Object.entries(searchInputs).map(([k, q]) => [
        k,
        filterBySearch(allLib, q),
      ]),
    );

    // 3. LIB-12: Downloaded filter (include & exclude)
    const mapIdName = (
      rows: Awaited<ReturnType<typeof getLibraryNovelsFromDb>>,
    ) => rows.map(r => ({ id: r.id, name: r.name }));
    let dlInclude = mapIdName(
      await getLibraryNovelsFromDb('id ASC', { downloaded: 'include' }),
    );
    let dlExclude = mapIdName(
      await getLibraryNovelsFromDb('id ASC', { downloaded: 'exclude' }),
    );
    if (mode === 'break_lib12') {
      // Drop OR isLocal = 1 by using raw query matching the broken filter
      dlInclude = allLib
        .filter(n => (n.chaptersDownloaded ?? 0) > 0)
        .map(n => ({ id: n.id, name: n.name }));
      dlExclude = allLib
        .filter(n => (n.chaptersDownloaded ?? 0) === 0)
        .map(n => ({ id: n.id, name: n.name }));
    }

    // 4. LIB-13: Unread filter (include & exclude)
    const unreadInclude = mapIdName(
      await getLibraryNovelsFromDb('id ASC', { unread: 'include' }),
    );
    const unreadExclude = mapIdName(
      await getLibraryNovelsFromDb('id ASC', { unread: 'exclude' }),
    );

    // 5. LIB-55: Downloaded-only mode
    const downloadedOnly = mapIdName(
      await getLibraryNovelsFromDb('id ASC', {}, undefined, true),
    );

    // 6. UPD-17: Upcoming novels ordered by nextUpdate (cutoff sits between novel 3 and novels 1/5)
    const upcomingStart = '2026-12-31T00:00:00.000Z';
    const upcoming = await getUpcomingNovelsQuery(
      { includedCategoryIds: [], excludedCategoryIds: [] },
      upcomingStart,
    ).all();

    // 7. LIB-14..LIB-16: started, completed, customUpdateFrequency filters
    const startedInclude = mapIdName(
      await getLibraryNovelsFromDb('id ASC', { started: 'include' }),
    );
    const startedExclude = mapIdName(
      await getLibraryNovelsFromDb('id ASC', { started: 'exclude' }),
    );
    const completedInclude = mapIdName(
      await getLibraryNovelsFromDb('id ASC', { completed: 'include' }),
    );
    const completedExclude = mapIdName(
      await getLibraryNovelsFromDb('id ASC', { completed: 'exclude' }),
    );
    db.sqlite.executeSync('SAVEPOINT lib16_custom_freq');
    db.sqlite.executeSync('UPDATE Novel SET fetchInterval = -7 WHERE id = 1');
    const customFreqInclude = mapIdName(
      await getLibraryNovelsFromDb('id ASC', {
        customUpdateFrequency: 'include',
      }),
    );
    const customFreqExclude = mapIdName(
      await getLibraryNovelsFromDb('id ASC', {
        customUpdateFrequency: 'exclude',
      }),
    );
    db.sqlite.executeSync('ROLLBACK TO SAVEPOINT lib16_custom_freq');
    db.sqlite.executeSync('RELEASE SAVEPOINT lib16_custom_freq');

    // 8. LIB-21..LIB-27: all 7 sort orders (ASC & DESC)
    const sortOrderRows: Record<string, { asc: string; desc: string }> = {
      'LIB-21': { asc: 'name ASC', desc: 'name DESC' },
      'LIB-22': { asc: 'lastReadAt ASC', desc: 'lastReadAt DESC' },
      'LIB-23': { asc: 'lastUpdatedAt ASC', desc: 'lastUpdatedAt DESC' },
      'LIB-24': {
        asc: 'chaptersDownloaded ASC',
        desc: 'chaptersDownloaded DESC',
      },
      'LIB-25': { asc: 'totalChapters ASC', desc: 'totalChapters DESC' },
      'LIB-26': { asc: 'chaptersUnread ASC', desc: 'chaptersUnread DESC' },
      'LIB-27': { asc: 'id ASC', desc: 'id DESC' },
    };
    const sortResults: Record<string, any> = {};
    for (const [rid, orders] of Object.entries(sortOrderRows)) {
      sortResults[rid] = {
        inputs: orders,
        expected: {
          asc: (await getLibraryNovelsFromDb(orders.asc)).map(r => r.id),
          desc: (await getLibraryNovelsFromDb(orders.desc)).map(r => r.id),
        },
      };
    }

    // 9. HIS-01: Reading history query
    const history = (await getHistoryFromDb()).map(h => ({
      chapterId: h.id,
      novelId: h.novelId,
      novelName: h.novelName,
      chapterName: h.name,
      readTime: h.readTime,
    }));

    // 10. STAT-02 & STAT-12: Aggregate stats and time-spent rankings
    const aggregateStats = await getAggregateStatsFromDb();
    const topNovelsTime = await getTopNovelsByTimeSpentFromDb();
    const topCategoriesTime = await getTopCategoriesByTimeSpentFromDb();

    const out = {
      'LIB-02': {
        inputs: {
          fixture_db: 'lnreader.db',
          non_empty_insert: { novelId: 1, categoryId: 1, pinned: 0 },
        },
        expected: {
          empty_default: emptyVisible,
          non_empty_default: nonEmptyVisible,
        },
      },
      'LIB-07': {
        inputs: searchInputs,
        expected: searchExpected,
      },
      'LIB-12': {
        inputs: { downloaded: ['include', 'exclude'] },
        expected: {
          include: dlInclude,
          exclude: dlExclude,
        },
      },
      'LIB-13': {
        inputs: { unread: ['include', 'exclude'] },
        expected: {
          include: unreadInclude,
          exclude: unreadExclude,
        },
      },
      'LIB-14': {
        inputs: { started: ['include', 'exclude'] },
        expected: {
          include: startedInclude,
          exclude: startedExclude,
        },
      },
      'LIB-15': {
        inputs: { completed: ['include', 'exclude'] },
        expected: {
          include: completedInclude,
          exclude: completedExclude,
        },
      },
      'LIB-16': {
        inputs: {
          customUpdateFrequency: ['include', 'exclude'],
          mutation: { novelId: 1, fetchInterval: -7 },
        },
        expected: {
          include: customFreqInclude,
          exclude: customFreqExclude,
        },
      },
      ...sortResults,
      'LIB-55': {
        inputs: { downloadedOnlyMode: true },
        expected: downloadedOnly,
      },
      'HIS-01': {
        inputs: { fixture_db: 'lnreader.db' },
        expected: history,
      },
      'STAT-02': {
        inputs: { fixture_db: 'lnreader.db' },
        expected: aggregateStats,
      },
      'STAT-12': {
        inputs: { fixture_db: 'lnreader.db' },
        expected: {
          topNovelsByTimeSpent: topNovelsTime.topNovelsByTimeSpent,
          topCategoriesByTimeSpent: topCategoriesTime.topCategoriesByTimeSpent,
        },
      },
      'UPD-17': {
        inputs: {
          categoryFilters: { includedCategoryIds: [], excludedCategoryIds: [] },
          startOfToday: upcomingStart,
        },
        expected: upcoming,
      },
    };

    // 11. LIB-17: filterNovelsByGenres + buildLibraryGenres on real library novels
    const lib17GenreList = buildLibraryGenres(allLib);
    const lib17FilterInput =
      lib17GenreList.length >= 2
        ? {
            included: [lib17GenreList[0].name],
            excluded: [lib17GenreList[1].name],
          }
        : { included: [], excluded: [] };
    const lib17Included =
      lib17GenreList.length >= 1
        ? filterNovelsByGenres(allLib, {
            included: [lib17GenreList[0].name],
          }).map(n => n.id)
        : [];
    const lib17Excluded =
      lib17GenreList.length >= 1
        ? filterNovelsByGenres(allLib, {
            excluded: [lib17GenreList[0].name],
          }).map(n => n.id)
        : [];
    const lib17Combined = filterNovelsByGenres(allLib, lib17FilterInput).map(
      n => n.id,
    );
    (out as any)['LIB-17'] = {
      inputs: {
        fixture_db: 'lnreader.db',
        included_only: lib17GenreList[0]?.name ?? null,
        excluded_only: lib17GenreList[0]?.name ?? null,
        combined: lib17FilterInput,
      },
      expected: {
        genre_list: lib17GenreList,
        included_only: lib17Included,
        excluded_only: lib17Excluded,
        combined: lib17Combined,
      },
    };

    // 12. DL-10: deleteChapter on a local novel leaves DB row untouched (isDownloaded stays true)
    const dl10Db = openFixtureDb(fixtureDb);
    try {
      const localNovel = dl10Db.sqlite.executeSync(
        'SELECT id, pluginId FROM Novel WHERE isLocal = 1 LIMIT 1',
      ).rows?.[0];
      if (!localNovel) {
        throw new Error('Expected a local novel in fixture DB for DL-10');
      }
      const chBefore = dl10Db.sqlite.executeSync(
        'SELECT id, isDownloaded FROM Chapter WHERE novelId = ? LIMIT 1',
        [localNovel.id],
      ).rows?.[0];
      if (!chBefore) {
        throw new Error('Expected a chapter on local novel for DL-10');
      }
      dl10Db.sqlite.executeSync(
        'UPDATE Chapter SET isDownloaded = 1 WHERE id = ?',
        [chBefore.id],
      );
      await deleteChapter(
        String(localNovel.pluginId),
        Number(localNovel.id),
        Number(chBefore.id),
      );
      const chAfter = dl10Db.sqlite.executeSync(
        'SELECT id, isDownloaded FROM Chapter WHERE id = ?',
        [chBefore.id],
      ).rows?.[0];
      (out as any)['DL-10'] = {
        inputs: {
          pluginId: localNovel.pluginId,
          novelId: localNovel.id,
          chapterId: chBefore.id,
        },
        expected: {
          isDownloadedBefore: 1,
          isDownloadedAfter: chAfter?.isDownloaded ?? null,
        },
      };
    } finally {
      dl10Db.cleanup();
    }

    // 13. BG-56: setNovelFetchInterval on scratch copy (pins interval & recomputes nextUpdate)
    const schedDb = openFixtureDb(fixtureDb);
    try {
      const fixedNow = new Date('2026-03-15T12:00:00.000Z');
      jest.useFakeTimers();
      jest.setSystemTime(fixedNow);
      const pinned5 = await setNovelFetchInterval(1, 5);
      const resetAuto = await setNovelFetchInterval(1, 0);
      jest.useRealTimers();
      (out as any)['BG-56'] = {
        inputs: {
          novelId: 1,
          fixedNowIso: fixedNow.toISOString(),
          days: [5, 0],
        },
        expected: {
          pinned_5_days: pinned5,
          reset_auto: resetAuto,
        },
      };
    } finally {
      jest.useRealTimers();
      schedDb.cleanup();
    }

    // 7. CAT-06: Deleting a category moves exclusive novels to Default (runs on scratch copy)
    const catDb = openFixtureDb(fixtureDb);
    try {
      // Create a scratch category with one novel exclusively in it (novel 6 is not in any library category).
      catDb.sqlite.executeSync(
        "INSERT INTO Category (id, name, sort) VALUES (99, 'Scratch Exclusive', 99)",
      );
      catDb.sqlite.executeSync(
        'INSERT INTO NovelCategory (novelId, categoryId, pinned) VALUES (6, 99, 0)',
      );
      const before = await getCategoriesFromDb();
      const targetCat = before.find(c => c.id === 99);
      if (!targetCat) {
        throw new Error('Expected scratch category id=99');
      }
      await deleteCategoryById({
        id: targetCat.id,
        name: targetCat.name,
        sort: targetCat.sort ?? 99,
      });
      const after = await getCategoriesFromDb();
      (out as any)['CAT-06'] = {
        inputs: {
          scratch_category: { id: 99, name: 'Scratch Exclusive', sort: 99 },
          exclusive_novel_id: 6,
          deleted_category_id: 99,
        },
        expected: {
          before: before.map(c => ({
            id: c.id,
            name: c.name,
            novelIds: c.novelIds,
          })),
          after: after.map(c => ({
            id: c.id,
            name: c.name,
            novelIds: c.novelIds,
          })),
        },
      };
    } finally {
      catDb.cleanup();
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
  } finally {
    db.cleanup();
  }
});
