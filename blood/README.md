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

```bash
cd blood
blood check && blood lint && blood test
python3 tools/checklist.py
```

On a device, the app's first screen runs the checks `folders`, `wal`, `https` and `refused_https`, and can schedule `job`. With adb, one check at a time:

```bash
adb shell am broadcast -n io.github.ribattrw.lnreaderblood/io.github.ribattrw.lnreaderblood.CheckReceiver --es name wal
adb logcat -s LNReaderBlood
```

Three checks run only this way:

- `http` sends an unencrypted request to example.com. Run it on an emulator.
- `endless` commits rows until you kill the app. Then run `after_kill` with `--es arg` and the last commit number in the log.

`jni/jni_tests.blood` came with the copied package. It covers values, constants and the guards that run before Java is touched, not calls into Java. The app uses four of its calls, all for byte arrays, and every check on a device runs those. The others are untested.

Prove file and folder behavior on a real ARM64 device. The x86_64 emulator's ARM translation reports false errors for some file calls.

## Read next

- `MODULES.md`: which folder each part of the port owns.
- `CONTRACT.md`: how parts call each other, Java and SQLite.
- `BLOOD-ISSUES.md`: problems found in Blood itself.
