# LNReader Blood Parity Measure

Baseline recordings and full-diff parity runner for the LNReader Blood port.
The baseline is LNReader `40443a6c` (2.1.5).

No recorded novel text or covers from public sites are committed here. All fixture pages, covers, titles, and plugin shape fixtures in this folder are synthetic and made up with the same shape as real LNReader data.

## Contents

- `build_fixture.py`: builds one deterministic synthetic library (`lnreader.db`, `settings.json`, made-up cover PNGs, made-up chapter HTML pages) reading schema migrations directly from `drizzle/*/migration.sql`, triggers from `src/database/queryStrings/triggers.ts`, and page templates from `fixture_pages/`.
- `diff_utils.py`: full recursive diff engine for JSON values, SQL results (column names, rows, order, types, changes, errors), text/binary files, and PNG pixel diffs (never counts only).
- `sqllog_replay.py`: replays the 13,217 recorded database statements from `trial-kit.tar.zst` against SQLite (reference) and a target JSONL output, comparing full rows, column names, order, changes, and errors.
- `plugin_replay.py`: unpacks the external `plugin-recordings.tar.zst` archive (kept out of git) and compares every recorded plugin JSON file in full against a target directory, or compares `fixtures/synthetic_plugin.json` against a target file.
- `record_ts_rows.cjs`: executes real LNReader `40443a6c` TypeScript modules (`genres.ts`, `library/utils/genres.ts`, `library/utils/pinned.ts`, `library/constants/constants.ts`, `buildBrowseEntries.ts`, `pluginSelectors.ts`, `pluginManager.ts` `initPlugin`, `plugins/helpers/storage.ts`, `plugins/helpers/challengeVerification.ts`, `services/plugin/fetch.ts`, `migrateNovel.ts` `matchChapters`, `releaseSchedule.ts`, `backup/options.ts`, `backup/backupResult.ts`, `api/s3/signer.ts`, `epub/export.ts` `sanitizeEpubFileName`, `formatSnippet.ts`, `customCode.ts`, `saveImage.ts`, `ttsQueue.ts`, `sanitizeChapterText.ts`, `languages.ts`, `dateFormat.ts`, `translateEnum.ts`, `parseChapterNumber.ts`, `buildCrashReport.ts`, `resolveSharedUrl.ts`, `trackerMigration.ts`, `chapterListSync.ts`, `AppLockGate.tsx` `shouldRelock`, `useAppUpdateChecker.ts` `getReleaseDownloadUrl`, `GenreStatsScreen/utils.tsx`, `MyAnimeListScraper.ts`, `useTheme.ts` `findThemeById`/`transformThemeId`, and real `src/i18n/translations.ts` under `TZ=UTC`) via Node + `@babel/core` to produce `baseline/ts_rows.json` (61 rows, each storing both `inputs` and `expected`).
- `jest.measure.config.js` + `record_db_rows.test.ts`: pins `process.env.TZ = 'UTC'` after loading the root `jest.config.js` and executes LNReader's real database query modules (`CategoryQueries.ts`, `LibraryQueries.ts`, `StatsQueries.ts`), `services/updates/novelSchedule.ts`, `screens/library/utils/genres.ts`, real `useLibrary.ts:toExtendedCategories`, and real `LibraryScreen.tsx:matchingNovels` using the repository's existing `@op-engineering/op-sqlite` + `drizzle-orm` Jest `db` harness against the synthetic fixture DB to produce `baseline/db_rows.json` (21 rows: `LIB-02`, `LIB-07`, `LIB-12`–`LIB-17`, `LIB-21`–`LIB-27`, `LIB-55`, `STAT-02`, `STAT-12`, `UPD-17`, `CAT-06`, `BG-56`, each storing both `inputs` and `expected`).
- `jest.browse.config.js` + `record_browse_rows.test.tsx`: runs LNReader's real browse, search, suggestion and global search hooks, its filter sheet and `resolveSharedUrl.ts` through made-up steps to produce `parts/browse.jsonl` (17 rows). `parts/browse/recorded_tests.blood` plays the same steps. "Browse against real plugins" below does it with recorded answers.
- `jest.cloud.config.js` + `record_cloud_rows.test.ts`: runs LNReader's real WebDAV, S3, Google Drive and self-hosted clients against made-up answers to produce `parts/cloud_backup.jsonl` (17 rows). `parts/cloud_backup/recorded_tests.blood` checks the port's requests and answers against it.
- `record_baseline.py`: generates `baseline/rows.jsonl` (all 753 `same-input` and `same-flow` rows from `blood/parity/*.json`). The 91 rows whose full check ran (`DAT-02..10` schema/trigger checks, 21 real Jest DB rows from `record_db_rows.test.ts`, plus the 61 rows from `record_ts_rows.cjs`) carry `expected` values (and `inputs` for every TS and DB row, passed to `--play-cmd`) and `status: "recorded"`; the remaining 662 rows are honestly marked `status: "unrecorded"` with their owning `recorded_by` part and specific reason. Per-part recordings in `blood/measure/parts/*.jsonl` are loaded directly by `run_parity.py` (never merged into `rows.jsonl`).
- `record_novel_rows.sh`: records `NOV-24`, `NOV-46`, `NOV-47`, `NOV-55` and `NOV-68` into `parts/novel.jsonl`. `record_novel_rows.test.tsx` renders LNReader's own components under Jest (`jest.novel.config.js`), and `RecordChapterRows.kt` calls its native `ChapterRowFormatter`, compiled with the Kotlin compiler in a Gradle's `lib` folder. It needs `pnpm install`, a JDK, that folder and an `android.jar`. A date in the phone's short form is Android's own, so the row text marks its place with `<short DAY>`.
- `run_parity.py`: compares baseline and target results keyed by row id (`--target-rows` or `--play-cmd`, stripping `expected` from stdin and verifying returned `id`), directory fixtures (`--target`, requiring `fixture_queries.json`, `settings_baseline.json`, `i18n_full.json` verified key-by-key against hash-checked baseline language files, and `synthetic_plugin.json`), SQL replay (`--trial-kit` + `--sql-target`, with `--allow-known-sql-diffs` masking only the specific named clock/page-binding column on 13 statements, excusing statement 1302 when it succeeds with matching column names, and reporting `exact=... masked=... total=13217` separately), external plugin recordings (`--plugin-recordings` + `--plugin-target-dir`), and PNG screenshots (`--screenshots-baseline` + `--screenshots-target`). Fails on every missing or differing requested input, orphan target flag, or 0 recorded rows selected.
- `prove_runner.py`: runs the live TS and Jest DB recorders and breaks three checks through `--play-cmd` (`LIB-12` via `LNB_DB_MODE=break_lib12` without `OR isLocal = 1`, `DAT-08` dropped `update_novel_stats_on_update` trigger, `LIB-02` via `LNB_DB_MODE=break_lib02` without hiding empty `Default`), plus asserts missing `DAT-02`, 0-recorded-row parts (`--part foundation`), and orphan `--sql-target` fail with expected identifiers printed.
- `fixture_pages/`: committed made-up chapter HTML templates (Arabic with RTL `؟`, Chinese, Japanese, Korean, English with `؟` and `।`).
- `fixtures/settings.json`: initial MMKV settings objects from `src/hooks/persisted/useSettings.ts` (without read-time theme/locale fallbacks).
- `fixtures/synthetic_plugin.json`: made-up plugin shape fixture matching LNReader's plugin interface.

## Common commands

```bash
# 1. Build the deterministic synthetic library into a temp directory
python3 blood/measure/build_fixture.py --out /tmp/lnb-fixture

# 2. Record baseline outputs into blood/measure/baseline/
python3 blood/measure/record_baseline.py

# 3. Run the runner against per-row target results keyed by id
python3 blood/measure/run_parity.py --target-rows /path/to/target_rows.jsonl

# 4. Run full comparisons against a Blood target directory, SQL replay, plugin dir, and screenshots
python3 blood/measure/run_parity.py \
  --target /path/to/blood-output \
  --trial-kit /path/to/trial-kit.tar.zst \
  --sql-target /path/to/blood-sql-replay.jsonl \
  --plugin-recordings /path/to/plugin-recordings.tar.zst \
  --plugin-target-dir /path/to/blood-plugin-outputs \
  --screenshots-baseline /path/to/baseline-shots \
  --screenshots-target /path/to/blood-shots

# 5. Prove the runner catches three broken producer functions and missing inputs
python3 blood/measure/prove_runner.py
```

## Browse against real plugins

`LNB_REAL_SOURCES` names the folder that `parts/plugins/compare/reference.mjs` wrote. With it the recorder also takes each plugin's list and filters through LNReader's hook and sheet, and `LNB_PART=1/4` takes a quarter of the plugins so that four runs can share the work. Blood then compares every novel, field and value:

```bash
LNB_REAL_SOURCES=/path/to/answers LNB_BROWSE_ROWS=/tmp/rows.jsonl npx jest -c blood/measure/jest.browse.config.js
cd blood
LNB_BROWSE_ROWS=/tmp/rows.jsonl TZ=UTC blood test browse -k "list is shown whole"
LNB_BROWSE_ROWS=/tmp/rows.jsonl TZ=UTC blood test browse -k "each filter shows"
```

Keep both files outside git: they hold what real sites answered.

## Rules

- Keep `plugin-recordings.tar.zst` and any real-site HTML or covers outside git.
- Never open or use a real user backup file.
- Every comparison prints full values (expected vs actual) and never reports only counts.
