# LNReader Blood

LNReader rewritten in [Blood](https://github.com/anomalyco/blood), as an Android app that installs beside the original.
It is under construction: `parity/` lists all 847 LNReader functions and which of them work here. Today the app opens a screen of phone checks.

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

You need Linux with Python 3, curl, zip, unzip, JDK 17 or newer, Blood at the version in `versions.env`, and the Android platform, build tools and NDK named there. `ANDROID_HOME` says where they are. Gradle, Node.js and pnpm are not needed.

The release key is never in the repository. `build.sh release` reads `release.jks` and `release.pass` from `~/.config/lnreader-blood`, or from the folder `LNREADER_BLOOD_KEYS` names. Android accepts updates only from the same key.

The app needs Android 9 or newer and a 64-bit ARM processor. LNReader supports Android 7; Blood's Android host does not. `build.sh` refuses Java code here that calls anything newer than Android 9.

## Check

Build once first: the build fetches the packages and SQLite that these need.

```bash
blood/build.sh preview
cd blood
blood check && blood lint && TZ=UTC blood test
python3 tools/checklist_test.py && python3 tools/checklist.py
```

`parts/data/fixtures/` holds what LNReader's own code answered and stored: 481 query calls, 37 old or interrupted databases and 1,000 chapter names. The tests in `parts/data` run the same inputs through Blood and compare every answer, table and row. Where LNReader leaves the order of rows to SQLite, any order passes, and where a limit cuts such rows off, any of them that the tables hold. Some answers are local days, so the calls were recorded in UTC and the test fails in another time zone.

On a device, open the app. "Run the phone checks" runs `folders`, `wal`, `https` and `refused_https`, and "Schedule a background job" runs `job`. With adb, one check at a time, here in the preview build:

```bash
adb install -r out/lnreader-blood-preview.apk
adb shell am broadcast -n io.github.ribattrw.lnreaderblood.preview/io.github.ribattrw.lnreaderblood.CheckReceiver --es name wal
adb logcat -s LNReaderBlood
```

For another kind, put its package ID from the table above before the slash.

Three checks run only this way:

- `http` sends an unencrypted request to example.com. Run it on an emulator.
- `endless` commits rows until you kill the app. Then run `after_kill` with `--es arg` and the last commit number in the log.

`jni/jni_tests.blood` came with the copied package. It covers values, constants and the guards that run before Java is touched, not calls into Java. The app uses four of its calls, all for byte arrays, and every check on a device runs those. The others are untested.

Prove file and folder behavior on a real ARM64 device. The x86_64 emulator's ARM translation reports false errors for some file calls.

## Read next

- `MODULES.md`: which folder each part of the port owns.
- `CONTRACT.md`: how parts call each other, Java and SQLite.
- `BLOOD-ISSUES.md`: problems found in Blood itself.
