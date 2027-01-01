# Comparing backups with LNReader

The reference is LNReader `40443a6c`. Run `pnpm install` in the repository's root first.

## On a computer

This runs LNReader's own code on real databases and files with made-up novels, and writes what the app held, the backup and everything that came of it into `../fixtures/backups.jsonl`. `blood test` does the same here and compares all of it.

```bash
node_modules/.bin/jest --config blood/parts/backup/compare/jest.config.js
```

Only Android's files and zip archives are replaced, by Node's and by Python's through `archive.py`.

## On an emulator

`drive.py` makes, schedules and restores backups on the screens of both apps. `make_backups.py` makes the backups it restores from the made-up library of `measure/`: 6 novels with 5,043 chapters, in both formats, one of a format that does not exist yet, one with a broken novel, categories and settings, one with a plugin and a long one of 200,000 chapters to pause. `streamer/` is an app that hands the first to Android's file picker through a pipe, as a cloud service does.

Use an emulator with Android 15 that allows `adb root`. The app's data and the zip files in Downloads are wiped, and the clock moves. On an x86_64 emulator this app stops at the first folder it lists, because of the ARM translation: see `BLOOD-ISSUES.md`.

```bash
python3 make_backups.py /tmp/backup/made
ANDROID_HOME=<sdk> streamer/build.sh /tmp/backup/made /tmp/backup/streamer.apk
adb install -r /tmp/backup/streamer.apk
python3 drive.py lnreader /tmp/backup/lnreader --serial emulator-5554
python3 drive.py blood /tmp/backup/blood --serial emulator-5554 --theirs /tmp/backup/lnreader/create.zip
python3 drive.py lnreader /tmp/backup/lnreader --serial emulator-5554 --only theirs --theirs /tmp/backup/blood/create.zip
diff /tmp/backup/lnreader/steps.json /tmp/backup/blood/steps.json
```

`steps.json` has only hashes of what is large. The whole stands beside it: each `*.held.json` is every table, file and last read chapter after a restore, and each `*.contents.json` everything in a backup.

`rows.py` turns the recordings of LNReader into the rows of the checklist:

```bash
python3 rows.py /tmp/backup/lnreader/steps.json > ../../../measure/parts/backup.jsonl
```
