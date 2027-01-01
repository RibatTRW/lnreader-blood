# Problems found in Blood

Faults and gaps in Blood itself that this port ran into, kept so they can be reported to Blood when the port is done. Nothing here has been reported yet.

Add yours when you hit it, not later: give the Blood version, what happened, how to reproduce it, and what this app does instead. Say so when you have not found the cause. A mistake of our own does not belong here.

**Blood** in each entry is the version it was seen on. Blood 0.0.30 was tried or read again only where the entry names it too. The rest may have changed since.

## The `jni` package cannot be used from a release

- **Blood:** 0.0.28 and 0.0.30, Linux x86_64
- **What happened:** `blood pkg lock` accepts `jni` as one of Blood's own packages, then `blood check` refuses 54 definitions inside it. The first reads: "`jni.JniEnv.from_raw` needs `std.Unsafe` (`.Unsafe`), which an external dependency may never hold".
- **Reproduce:** `blood new demo`, add `deps: [Dep { name: "jni", source: .Blood, allow_ffi: true }]` to `package.blood`, then run `blood pkg lock` and `blood check`.
- **What we do:** keep a copy in `jni/`, where it counts as a local package.

## The Android drawing host has to be copied by hand

- **Blood:** 0.0.28 and 0.0.30 (Blood's issue 5894, open)
- **What happened:** `ui.android` ships its C and Java host inside the package, but an app cannot name those files from the locked package. Its README tells the app to copy them. The copy must then be kept in step with the locked version.
- **Reproduce:** follow "Embedding in an Activity" in the `ui.android` README: `c_sources` has to point at your own copy of `host/`.
- **What we do:** `build.sh` reads the package's hash from `package.lock` and copies the files out of Blood's cache on every build.

## C sources cannot be limited to Android (solved in 0.0.30)

- **Blood:** 0.0.28, Linux x86_64. Solved in 0.0.30.
- **What happened:** `Ffi` had `common`, `macos`, `linux` and `windows` sections, but none for Android. The Android host had to go in `common`, and any test in the same package failed to build on a computer: "fatal error: 'android/choreographer.h' file not found".
- **Reproduce:** on 0.0.28, add a file with `test "one" { assert true }` to `app/` and run `blood test`. On 0.0.30, a small package whose C file includes that header fails the same way without a target and passes with one.
- **What we do:** `app/package.blood` lists the host under `links` with `target: "android"`. Blood's issue 5893, which asks for an `android` section, is still open.

## `BloodView` does not say when drawing fails or starts

- **Blood:** 0.0.28, and unchanged in the code of 0.0.30
- **What happened:** when the native window cannot be set up, or `blood_android_open` returns 0, no frame ever comes and the Activity is not told. We ran the second case and read the first in `BloodView.java`. There is no signal for the first frame either, and the view is black until then, also in light mode.
- **Reproduce:** return 0 from `blood_android_open` and open the app. For the black start, open a light app without a splash and record the screen.
- **What we do:** Blood code calls Java after its first shown frame. The splash stays until that call, or for ten seconds, and then a message says that nothing was drawn.

## No Android build for x86_64

- **Blood:** 0.0.28 and 0.0.30 (Blood's issue 335, open)
- **What happened:** `android-arm64` is the only Android target, and names such as `android-x86_64` and `x86_64-linux-android` are answered with "unrecognized target". Google's Android 9 emulator images run only Intel libraries on an Intel computer, so the oldest Android that Blood supports cannot be tested there.
- **Reproduce:** `blood build app.main --target android-x86_64 --emit cdylib -o libapp.so`
- **What we do:** test on newer emulators, which translate ARM code, and on a phone. `tools/api_floor.py` refuses Java calls that are too new.

## Making or removing a folder and writing a file fail under an emulator's ARM translation

- **Blood:** 0.0.28, Android 15 x86_64 emulator
- **What happened:** `std.sys.Fs.make_dir_all` fails with "File exists". The same APK passes on an ARM64 phone, so the cause may be the emulator's translation and not Blood. `std.sys.Fs.write` fails there too, with "Invalid argument", after the file is complete: a system call trace shows its last step, opening the folder, with `O_DIRECT` in place of `O_DIRECTORY`. That flag's number on ARM (0x4000) is `O_DIRECT` on Intel, so it seems to be passed on untranslated. A trace of `make_dir_all` for `Novels/harbor/22` in the app's shared folder shows it try the whole path, find its parent missing, try `/storage`, which exists, and give up there.
- **`std.sys.Fs.remove_tree` ends the app there.** Blood asks the running system for its processor (`getauxval`, then `uname`) to pick the number of `getdents64`: 61 on ARM, 217 on Intel. The translation passes calls on by their ARM numbers but the answer it gives makes Blood pick 217, which on ARM is `add_key`, and Android stops any app that makes that call. A trace shows it as Intel's 248. On a phone the answer and the numbers agree. `std.sys.Fs.list` makes the same call and ends the app in the same way (0.0.30). When the advanced settings deleted the files of read chapters, it answered "Invalid argument" there instead and removed nothing; we have not traced why the two differ.
- **Reproduce:** run the `folders` check from `README.md` on that emulator.
- **What we do:** prove file and folder behavior on a real ARM64 device, or on the emulator with a tracer that corrects the flag and the number; deleting a downloaded chapter, and backups and restores, were seen working that way. `parts/data` makes its folder only when it is not there yet, and `parts/plugins`, `parts/novel` and `parts/browse` make one folder at a time.

## The clock does not say what part of a zone's offset is summer time

- **Blood:** 0.0.28 and 0.0.30
- **What happened:** `std.sys.Clock.zone_offset` gives one number for a time. LNReader's engine Hermes uses the zone's present standard offset for every year and adds summer time to it, which needs the two apart.
- **Reproduce:** `blood show --docs std.sys.Clock` lists no call for either.
- **What we do:** `parts/words/c/zone.c` asks the C library for both.

## A control cannot tell which part of a pan it is answering

- **Blood:** 0.0.28, and unchanged in the code of 0.0.30
- **What happened:** a finger's pan reaches `on_input` as wheel events. The host event says whether the pan began, ended, was cancelled or coasts, and how fast it was; the event a control gets says none of that. A swiped page needs all four.
- **Reproduce:** log the event in an `on_input_masked` handler for `.Wheel` while panning, beside `ui.engine.wheel_phase` of the host event.
- **What we do:** `app/main.blood` reads the phase and speed first and keeps them in `kit.Look.pan`, where controls look them up.

## Dragging a control up or down scrolls the page instead

- **Blood:** 0.0.28, `BloodView`, unchanged in the code of 0.0.30
- **What happened:** `on_drag` gets the touch down, then `BloodView` turns a vertical movement into scrolling and the drag ends. Only the app's host can keep the touch, by answering the touch down with `REQ_CAPTURE`; the control itself has no way to ask.
- **Reproduce:** put a box with `on_drag` in a scrolling column and drag it up on Android.
- **What we do:** a handle sets `Look.grab` when it takes the touch, and `app/main.blood` answers `REQ_CAPTURE`.

## A slider's screen reader actions do nothing by themselves

- **Blood:** 0.0.28, `BloodView`, unchanged in the code of 0.0.30
- **What happened:** a box described with `describe_range` and `slider` offers TalkBack a step up, a step down and a set value. They arrive as host events that nothing handles. The actions are offered for a slider that is off, too, unless it is also marked disabled.
- **Reproduce:** describe a box with `describe_range`, turn TalkBack on and swipe up on it.
- **What we do:** `app/main.blood` turns a set value into a touch at that place and a step into a press of a hidden button of the slider's.

## A screen reader is not told when a switch, a choice or a slider changes

- **Blood:** 0.0.28, `BloodAccessibility`, unchanged in the code of 0.0.30
- **What happened:** the control in focus reports a change only when its value text changes. A new checked or selected flag, or a new position in a range, sends no such event, so TalkBack stays silent after a double tap that worked. Android's own switch speaks its new state. Below Android 11 a changed value text is not reported either.
- **Reproduce:** describe a box with `describe_switch`, turn TalkBack on, focus the box and double-tap it.
- **What we do:** `kit` gives each state a value text too, in Android's own words. A selected flag goes out only without them: TalkBack would read both, "selected, selected". Below Android 11 the controls still say their state when they are reached, but not when it changes.

## An animation of no length does not end one under way

- **Blood:** 0.0.28
- **What happened:** giving `spring` a curve of duration 0 leaves a spring that is already moving to the same target running to its end. Only `Scene.prefer(.Instant)` stops it.
- **Reproduce:** start `v.spring` towards 1 with a slow curve, then keep the target and pass duration 0.
- **What we do:** `Look.follow` tells the scene which motion is wanted before every step.

## A row that scrolls sideways hides the rest of itself from a screen reader

- **Blood:** 0.0.28
- **What happened:** `View.scroll` scrolls up and down only, so a sideways row is a clipped box whose content we shift ourselves. Blood leaves whatever lies outside the clip out of the tree TalkBack reads, and we found no way to offer TalkBack a scroll action for such a box. Swiping through the row ends at the last item in sight.
- **Reproduce:** put a shifted row wider than the screen in a box with `clip_children`, turn TalkBack on and swipe right past the last item in sight.
- **What we do:** with a screen reader on, `kit.across` puts a button at each end that moves the row.

## Right-to-left layout does not reach the native text field

- **Blood:** 0.0.28, `BloodEditor`, unchanged in the code of 0.0.30
- **What happened:** in a box with `direction: .RightToLeft`, the text field itself stands in the right place, but what is typed starts by the phone's language and the script typed: Latin letters at the left on an English phone. The field's gravity is `START`, and nothing gives it the box's direction. Read from the code and not seen on a phone: when the `BloodView` itself is turned around, as it is on a phone in Arabic when the manifest has `supportsRtl`, Android places the field from the right edge while `setX` counts from the left, so a field that changes its width lands beside its box until the next frame.
- **Reproduce:** put an `Editor` in a right-to-left box on an English phone and type a word.
- **What we do:** `look.direction` keeps the `BloodView` left to right on every phone, and gives the field inside it the app's direction and a text alignment to its start.

## A drawn line reads by its first letter, not by the box's direction

- **Blood:** 0.0.28, the Android host, unchanged in the code of 0.0.30
- **What happened:** each line of a text is drawn by itself, and Android takes its direction from its first strong letter. In a right-to-left box an English line stands at the right, but its full stop is at its right end, where Android's own texts in a right-to-left view have it at the left. A paragraph can mix both when only some lines start with a Latin word.
- **Reproduce:** draw "Hide the covers." in a box with `direction: .RightToLeft`.
- **What we do:** `kit.list_row` puts a hidden right-to-left mark (U+200F) before a line that fits its width. Longer texts stay as they are drawn.

## A named compiler cache opens only with the version that made it

- **Blood:** 0.0.28 and 0.0.30, Linux x86_64
- **What happened:** a cache named with `--db` that 0.0.28 wrote stops 0.0.30, and the other way around: "the store at ../db/k2 cannot be opened: store recovery failed: DiskFault.Corrupt". Nothing is corrupt. The text names neither version and does not say that removing the folder helps. Blood keeps its own default caches apart.
- **Reproduce:** `blood new demo`, then in `demo` run `BLOOD_TOOLCHAIN=0.0.28 blood --db ../db check` and `BLOOD_TOOLCHAIN=0.0.30 blood --db ../db check`.
- **What we do:** `experiments/sqlite/build.sh` puts the version in the names of its two caches.

## `bsqlite` cannot be built as a library from a release

- **Blood:** 0.0.28, Linux x86_64
- **What happened:** Blood's SQLite can stand in for `libsqlite3`, but the package inside a release leaves out the two folders that do it, `cabi/` and `compat/`. They exist only in Blood's own repository.
- **Reproduce:** look for `pkg/bsqlite/compat/build.sh` in the installed release.
- **What we do:** `experiments/sqlite/build.sh` downloads the package from the commit the release was made from.

## A layer cannot stand in for an `extern service`

- **Blood:** 0.0.28 and 0.0.30
- **What happened:** code written against an `extern service`, such as our `Sqlite`, cannot be given a version written in Blood. The compiler refuses the layer with `layer_service_mismatch`.
- **Reproduce:** declare an `extern service`, write a `layer` with the same functions and `provide` it.
- **What we do:** build Blood's SQLite as a C library and link that under the same C file.

## `bsqlite` refuses statements LNReader sends

- **Blood:** 0.0.28
- **What happened:** C SQLite 3.51.3 runs all of these. Blood's answers "unsupported SQLite feature" unless noted.
- **Reproduce:** start with `CREATE TABLE a(id INTEGER PRIMARY KEY, x text, n int)` and three rows.
  - A subquery in a trigger that reads a column of the row being updated. The trigger is created, then firing it is refused: `CREATE TABLE t(id INTEGER PRIMARY KEY, n)` and `CREATE TRIGGER g AFTER INSERT ON a BEGIN UPDATE t SET n = (SELECT count(*) FROM a WHERE a.n = t.id) WHERE id = NEW.n; END`. A subquery that reads only `NEW` works.
  - `CREATE TABLE b AS SELECT * FROM a`
  - `PRAGMA temp_store = MEMORY`
  - `SELECT group_concat(x, ',' ORDER BY x DESC) FROM a` (Blood's issue 1739)
  - `UPDATE a SET n = v.m FROM (SELECT 1 AS i, 9 AS m) v WHERE a.id = v.i`, answered with "not found" (Blood's issue 3066, closed as not planned)
  - `WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 3) SELECT i FROM c`
  - `WITH c(i) AS (SELECT 9) INSERT INTO a(id) SELECT i FROM c`
  - `UPDATE a SET n = 5 WHERE id IN (WITH m(i) AS (VALUES(?1)) SELECT i FROM m)`, answered with "usage error"
  - `ALTER TABLE a RENAME TO b` while any trigger exists, also one on another table
  - `SELECT n, (SELECT count(*) FROM a b WHERE b.n = a.n) FROM a GROUP BY n`
- **What we do:** the app keeps C SQLite. The patches in `experiments/sqlite/` make these work; its README lists the forms that are still refused.

## `bsqlite` answers some things differently from C SQLite

- **Blood:** 0.0.28
- **What happened:** the statement runs, but the answer is not the one C SQLite 3.51.3 gives.
- **Reproduce:** on the table above:
  - `PRAGMA table_info(a)` gives the type as `text`; C gives `TEXT`.
  - `SELECT datetime(0, 'unixepoch', 'localtime')` gives the time in UTC, whatever the computer's zone.
  - `INSERT INTO q(id) SELECT id FROM a WHERE 0` into an empty `AUTOINCREMENT` table leaves no row in `sqlite_sequence`; C leaves one with 0. `sqlite_master` also lists `sqlite_sequence` before the table that caused it instead of after.
  - Where two indexes fit a query equally well, Blood can choose the other one. Rows that no `ORDER BY` separates then come in another order.
- **What we do:** the patches make these the same, with two exceptions. `localtime` uses one offset for all dates, and rows that tie under a descending `ORDER BY` can still come in another order.

## `bsqlite` error texts say less than C SQLite's

- **Blood:** 0.0.28
- **What happened:** an app that shows or reads the text cannot tell which table or column was at fault, and the text a trigger gives to `RAISE` is lost.
- **Reproduce:**

| Statement                                    | C SQLite                                   | Blood                       |
| -------------------------------------------- | ------------------------------------------ | --------------------------- |
| a second row with `id` 1                     | `UNIQUE constraint failed: a.id`           | `constraint failed`         |
| `SELECT * FROM nope`                         | `no such table: nope`                      | `not found`                 |
| `COMMIT` with nothing open                   | `cannot commit - no transaction is active` | `invalid transaction state` |
| a trigger with `SELECT RAISE(ABORT, 'mine')` | `mine`                                     | `constraint failed`         |

- **What we do:** the patches give C SQLite's texts for these. A missing column is still "not found".

## `bsqlite`'s C library lacks functions and never calls the update hook

- **Blood:** 0.0.28
- **What happened:** `sqlite3_mprintf`, `sqlite3_vmprintf`, `sqlite3_str_new` and `sqlite3_str_append` are missing, so a program that uses them does not link. `sqlite3_update_hook` accepts a callback and never calls it.
- **Reproduce:** set an update hook and insert a row.
- **What we do:** the patches add the `sqlite3_str` functions and call the update and rollback hooks. They do not add `sqlite3_mprintf` and `sqlite3_vmprintf`, which our C file does not use.

## `bsqlite` sometimes refuses to open during a write

- **Blood:** 0.0.28
- **What happened:** while another connection wrote without a pause, 44 of 900 opens failed with "database is locked"; C SQLite refused none. Opening also reads the file: 64 MB took 17 ms, against 0.1 ms in C.
- **Reproduce:** one thread inserts rows in a loop in WAL mode, and three others each open the same file 300 times. Opening reads the file, so it can meet the other connection's commit.
- **What we do:** the patches make a refused open try again every millisecond for up to 5,000 times.

## `bsqlite` keeps a whole transaction in memory

- **Blood:** 0.0.28
- **What happened:** nothing reaches the log before the commit. C SQLite writes pages out once its cache is full. A very large transaction therefore needs as much memory as the pages it changes.
- **Reproduce:** write 60 MB in one transaction and look at the `-wal` file before the commit: it was 12 KB, against 15 MB in C.
- **What we do:** nothing. The library is sound either way.

## `bsqlite` refuses to open where a deleted database left its journal

- **Blood:** 0.0.28
- **What happened:** if a program is killed during a write and the database is then deleted without its `-journal` file, opening the same name fails with "unsupported SQLite feature". C SQLite removes the old journal and starts a new database. When the database file is still there, even empty, Blood recovers as C does.
- **Reproduce:** kill a writer in the default journal mode, delete only the main file and open it again.
- **What we do:** nothing. The app never deletes one without the other.

## `bsqlite` reads the whole schema again after each trigger change

- **Blood:** 0.0.28, Linux x86_64
- **What happened:** LNReader drops and makes its four triggers at every start. In our timing, such a step took 0.30 ms, against 0.13 in C, because each `CREATE TRIGGER` and `DROP TRIGGER` reads every table and index definition again.
- **Reproduce:** `python3 experiments/sqlite/compare.py speed` without the last patch, and look at its last task.
- **What we do:** the last patch in `experiments/sqlite/` reads only the views and triggers again, which brings it to 0.19 ms.

## `bsqlite` is slower than C SQLite at writing many rows

- **Blood:** 0.0.28, Linux x86_64
- **What happened:** both engines run the same prepared statements in WAL mode. The middle of five runs, in milliseconds:

| Task                                                           | C SQLite | Blood | Times |
| -------------------------------------------------------------- | -------- | ----- | ----- |
| mark 5,000 chapters read in one `UPDATE` (Blood's issue 12147) | 3.4      | 29.8  | 8.8   |
| add 1,000 novels                                               | 0.7      | 3.0   | 4.1   |
| add 5,000 chapters, each firing a trigger                      | 12.5     | 50.6  | 4.0   |
| list 5,000 chapters                                            | 1.1      | 3.2   | 3.0   |

- **Reproduce:** `python3 experiments/sqlite/compare.py speed`. It also times five tasks that take less than twice as long.
- **What we do:** nothing. [grierj/blood-sqlite](https://github.com/grierj/blood-sqlite), a version rebuilt for speed, is no faster at these: the figures are in `experiments/sqlite/README.md`. The patches do not change it either. They turn off Blood's prepared fast writes on a connection with an update hook, as this test has, so we also timed the unpatched engine, in turn with the patched one. The middle of seven runs was 32.8 ms unpatched and 32.3 ms patched for the first task, 2.5 and 2.9 for the second, 55.6 and 54.8 for the third, and 3.9 and 3.7 for the last.

## `std.sys.Fs.copy_file` cannot be used on Android before version 14

- **Blood:** 0.0.30
- **What happened:** an app that uses it does not link for Android 9, the oldest this app supports: `copy_file_range` is missing. Android's C library has that function only since API 34.
- **Reproduce:** call `std.sys.Fs.copy_file` from `parts/backup` and run `build.sh debug`.
- **What we do:** `zip.copy` in `parts/backup/zip.blood` copies a file in pieces. Tests on a computer may use `copy_file`.
