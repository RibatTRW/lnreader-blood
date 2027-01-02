# LNReader Blood

LNReader rewritten in [Blood](https://github.com/anomalyco/blood), as an Android app that installs beside the original.
It is under construction: `parity/` lists all 847 LNReader functions and which of them work here. Today it opens onboarding, the five tabs, the library with its categories, the updates, what is upcoming, the history, the task queue, the plugins of the Browse tab, the sources with their filters, the search through all of them, the choice of a novel to migrate, a novel's page, the chapter reader with its settings and custom code, the settings, backup to a file, WebDAV, S3 or one's own server and restore from there, the statistics, About, the four trackers, the two Discover pages and the Downloads page. It downloads chapters to read offline, has the home-screen widgets, opens links and shared addresses, can lock itself and block screenshots, shows a report after a crash, and offers its own new releases. Signing in to AniList and MyAnimeList, and backup to Google Drive, wait for the app's registration there. A page whose part is not built yet says so.

The original source stays in this repository, unchanged from LNReader `40443a6c`, as the reference to port from.

## Build

```bash
blood/build.sh [release|preview|debug]   # preview when absent
```

The APK lands in `blood/out/`.

| Kind      | Package ID                                 | Signed with                               |
| --------- | ------------------------------------------ | ----------------------------------------- |
| `release` | `io.github.ribattrw.lnreaderblood`         | the private release key                   |
| `preview` | `io.github.ribattrw.lnreaderblood.preview` | `shell/debug.keystore`, public on purpose |
| `debug`   | `io.github.ribattrw.lnreaderblood.debug`   | the same public key                       |

The three install together. A preview build is not proof of who made it, because anyone can sign with its key.

Every change to `main` builds a preview APK: open the run of the `Blood app` workflow and download `lnreader-blood-preview`.

You need Linux with Python 3, curl, zip, unzip, JDK 17 or newer, Blood at the version in `versions.env`, and the Android platform, build tools and NDK named there. `ANDROID_HOME` says where they are. Gradle, Node.js and pnpm are not needed for the build.

The release key is never in the repository. `build.sh release` reads `release.jks` and `release.pass` from `~/.config/lnreader-blood`, or from the folder `LNREADER_BLOOD_KEYS` names. Android accepts updates only from the same key.

The app needs Android 9 or newer and a 64-bit ARM processor. LNReader supports Android 7; Blood's Android host does not. `build.sh` refuses Java code here that calls anything newer than Android 9.

## Check

Build once first: the build fetches the packages, SQLite and QuickJS that these need, and writes the texts of all languages to `parts/words/strings.blood`.

```bash
blood/build.sh preview
cd blood
blood check && blood lint && TZ=UTC blood test
python3 tools/checklist_test.py && python3 tools/checklist.py
```

`parts/data/fixtures/` holds what LNReader's own code answered and stored: 481 query calls, 37 old or interrupted databases and 1,000 chapter names. The tests in `parts/data` run the same inputs through Blood and compare every answer, table and row. Where LNReader leaves the order of rows to SQLite, any order passes, and where a limit cuts such rows off, any of them that the tables hold. Some answers are local days, so the calls were recorded in UTC and the test fails in another time zone.

`parts/reader/fixtures/` holds chapters that LNReader's own code cleaned and whole reader pages it built. The tests in `parts/reader` make the same ones and compare them to the byte.

`measure/parts/trackers.jsonl` holds the requests LNReader's own code sent to made-up tracker services and what it made of their answers. `parts/trackers` asks the port the same. To record it again, run this in the repository's root after `pnpm install`:

```bash
LNB_TRACKER_ROWS=blood/measure/parts/trackers.jsonl npx jest -c blood/measure/jest.trackers.config.js
```

`measure/parts/novel.jsonl` holds what LNReader's own screens and row text answered for the novel page. `measure/record_novel_rows.sh` records it again, and `parts/novel/recorded_tests.blood` asks the port the same.

`parts/reader_settings/fixtures/flows.jsonl` holds what LNReader's own settings and custom code screens stored, and the page each showed, after every change a person can make there. `sample.txt` beside it is the chapter those pages hold. `npx jest -c blood/parts/reader_settings/tools/jest.config.js` in the repository's root records both again. The tests in `parts/reader_settings` make the same changes and compare both to the byte.

In a preview or debug build, More offers three pages a release build does not have there. "Task Queue" shows the background work; the More page itself will offer it later. "Controls" shows every shared control, and "Phone checks" tries what the app needs from Android and shows a few labels and dates in the app's language. There, "Run the phone checks" runs `folders`, `wal`, `https` and `refused_https`, and "Schedule a background job" runs `job`. With adb, one check at a time, here in the preview build:

```bash
adb install -r out/lnreader-blood-preview.apk
adb shell am broadcast -n io.github.ribattrw.lnreaderblood.preview/io.github.ribattrw.lnreaderblood.CheckReceiver --es name wal
adb logcat -s LNReaderBlood
```

For another kind, put its package ID from the table above before the slash.

Five checks run only this way:

- `http` sends an unencrypted request to example.com. Run it on an emulator.
- `endless` commits rows until you kill the app. Then run `after_kill` with `--es arg` and the last commit number in the log.
- `language` saves the app's language, such as `--es arg ar`, and an empty `--es arg ''` follows the phone again. The whole app shows it from the next start.
- `short_dates` writes six days in the short form of the language in `--es arg`.

In the debug build only, one more broadcast opens the reader at a chapter of the library, by the chapter's ID:

```bash
adb shell am broadcast -n io.github.ribattrw.lnreaderblood.debug/io.github.ribattrw.lnreaderblood.reader.OpenReceiver --el chapter 1
```

`jni/jni_tests.blood` came with the copied package. It covers values, constants and the guards that run before Java is touched, not calls into Java. The app uses four of its calls, all for byte arrays, and every check on a device runs those. The others are untested.

Prove file and folder behavior on a real ARM64 device. The x86_64 emulator's ARM translation reports false errors for some file calls.

## Languages

The texts come from LNReader's own files in `src/i18n/languages`, which Crowdin updates. Every build reads them again, so new, changed and missing texts and new languages need no work here. The build stops, and says why, when a text and a group of plural forms change places or a name can no longer be told apart.

`parts/words/date_words.blood` holds the day, month and time words of the dayjs version LNReader uses. Run `node parts/words/tools/import_dates.mjs` after LNReader takes a new dayjs or loads another of its languages; until then a new language's dates read in English.

To ask LNReader's code and the port the same questions and see every answer that differs, run `pnpm install` in the repository's root, download the `hermes` program at the version in `versions.env`, and then:

```bash
HERMES=<program> node parts/words/tools/compare.mjs
python3 parts/words/tools/compare_phone.py <adb serial> <LNReader APK>   # the short dates, which Android writes
```

The first also runs for every pull request. It asks in nine time zones, because LNReader's engine uses a zone's present offset for past years too, and the port has to be off by the same hour.

## Plugins

`parts/plugins/runtime/` bundles LNReader's own plugin modules for QuickJS into one file, which the repository holds. After a change there, in LNReader's `src/plugins` or in one of the packages, run `pnpm install` in the repository's root and `node blood/parts/plugins/runtime/build.mjs`. Every pull request checks that the file is up to date.

`parts/plugins/compare/README.md` says how every public plugin and recorded call is compared with Node, and the Plugins page with LNReader.

## Background work

`parts/tasks/fixtures/` holds what LNReader's own update, migration and queue code answered, and the tests in `parts/tasks` compare everything that comes of the same inputs here. Like those of `parts/data`, they need `TZ=UTC`. `parts/tasks/compare/README.md` says how to record them again, how to fill and steer the queue with adb, and how the two apps are compared on an emulator.

## Offline chapters

`parts/downloads` saves chapters for reading without a connection. A row's download icon queues one chapter. The download menu queues the next 1, 5 or 10 undownloaded chapters, all undownloaded chapters, all unread undownloaded chapters, or a number you choose of the next unread ones. Each queued download is a `DOWNLOAD_CHAPTER` task of the queue, and `downloads.work` runs it. A library update splits its downloads into tasks of at most a hundred chapters. Up to three sources download at once.

Each chapter is fetched through its plugin and saved as `index.html`, with its pictures beside it, and its folder gets a `.nomedia` file. A chapter already downloaded is skipped. After each chapter it saves, the task waits the cooldown in the app's settings, `chapterDownloadCooldownMs`, which is 1000 ms when unset; a skipped or failed chapter goes straight on. When the source answers 429, the chapter waits at least 3.5 seconds and is tried once more. Only the task's first failed chapter posts a warning, and the task reports every failure at its end.

The Downloads page, opened from More, lists downloaded chapters grouped by novel. A chapter opens in the reader, a cover opens its novel, and one chapter or all downloads can be deleted after confirmation. Deleting never touches imported local novels.

An interrupted download goes on from the last chapter it saved. `parity/downloads.json` keeps row DL-20 blocked until a phone has shown it.

## Reading aloud

`parts/speech/fixtures/queues.jsonl` holds the paragraphs that LNReader's own code makes of chapters, and the progress at each. In the repository's root, after `pnpm install`:

```bash
node blood/parts/speech/tools/import_letters.mjs
node blood/parts/speech/tools/record_queue.mjs > blood/parts/speech/fixtures/queues.jsonl
```

The first writes the table of letters in `letters.blood` again. With a count and a seed the second makes up chapters instead, and `LNB_QUEUES` names such a file for `blood test -k speech`.

The debug build brings a silent speech engine for the emulator. It writes what it was asked to speak to the log under `SilentEngine`, whichever app asked, and its voice `test-broken` fails.

## Backup

A backup made here restores in LNReader, and LNReader's restores here, also one in its first format. `parts/backup/fixtures/` holds 54 backups and restores done by LNReader's own code: what the app held, the backup, and every table, file, setting and message that came of it. The tests in `parts/backup` do the same and compare all of it. They need `TZ=UTC`. `parts/backup/compare/README.md` says how to record them again and how the two apps are compared on an emulator.

## Backup to a server

`parts/cloud_backup` backs up to Google Drive, a WebDAV server, S3-compatible storage and LNReader's companion server, and restores from them. `measure/parts/cloud_backup.jsonl` holds the requests LNReader's own code sent to made-up servers and what it made of their answers, and the tests in the part ask the port the same. To record it again, run this in the repository's root after `pnpm install`:

```bash
LNB_CLOUD_ROWS=blood/measure/parts/cloud_backup.jsonl npx jest -c blood/measure/jest.cloud.config.js
```

`parts/cloud_backup/compare/README.md` says how the two apps are compared on an emulator with an Apache and a MinIO server.

Google lets an app into Drive by its package name and the fingerprint of its signing key, both registered in a Google Cloud project. The app holds no ID or key for this. A build signed with another key needs its own registration, or the sign-in fails. Google shows each app only the files it made itself, so a backup that LNReader put into Drive does not appear here: carry it over as a backup file.

## Widgets, links, lock and updates

`parts/system/fixtures/decisions.jsonl` holds what LNReader's own code decides about the app lock, a new release, the reading streak and the rows of Continue Reading. The tests in `parts/system` ask the port the same. To record it again, run this in the repository's root after `pnpm install`:

```bash
npx jest -c blood/parts/system/compare/jest.config.js
```

With adb, a link opens as a widget would open it: `adb shell am start -a android.intent.action.VIEW -d lnreader://widget/updates io.github.ribattrw.lnreaderblood.preview`.

## Custom code

`parts/reader_settings/tools/code/` bundles what the snippet editor needs, Prettier and the highlighter of LNReader, into one file that the hidden page `code_tools` runs. After a change there or of one of those packages, run `pnpm install` in the repository's root and then:

```bash
node blood/parts/reader_settings/tools/code/build.mjs
node blood/parts/reader_settings/tools/code/compare.mjs
```

The second asks the bundle and LNReader's own code to format, colour and check the same snippets, and shows every answer that differs. Every pull request runs it and checks that the file is up to date.

## Read next

- `MODULES.md`: which folder each part of the port owns.
- `parts/network/compare/README.md`: how requests are compared with LNReader.
- `experiments/sqlite/README.md`: how Blood's own SQLite is compared with C SQLite, which the app uses.
- `CONTRACT.md`: how parts call each other, Java and SQLite.
- `BLOOD-ISSUES.md`: problems found in Blood itself.
