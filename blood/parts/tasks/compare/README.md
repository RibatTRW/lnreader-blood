# Comparing background work with LNReader

The reference is LNReader `40443a6c`. Run `pnpm install` in the repository's root first.

## On a computer

These run LNReader's own code and write what it answered into `../fixtures/`, and those of the release prediction into `../../novel/fixtures/`. `blood test` gives the same inputs to this app's code and compares every answer, table, request, message and state.

```bash
TZ=UTC node blood/parts/tasks/compare/record_release.mjs                                # release prediction
node_modules/.bin/jest --config blood/parts/tasks/compare/jest.config.js                # updates, migrations, kinds
python3 blood/parts/tasks/compare/record_queue.py > blood/parts/tasks/fixtures/queue.jsonl   # order and lanes
```

LNReader's queue is Kotlin on Android's WorkManager. `record_queue.py` runs the SQL it finds in LNReader's `BackgroundTaskDao.kt`, and says which rules around it are rewritten.

## On an emulator

`drive.py` queues the same work in both apps, then pauses, cancels, kills, swipes away, cuts the network and moves the clock. The site is made up and runs on the computer. Use an emulator that allows `adb root`; the app's data is wiped.

```bash
python3 drive.py lnreader /tmp/tasks/lnreader --serial emulator-5554
python3 drive.py blood /tmp/tasks/blood --serial emulator-5554
diff /tmp/tasks/lnreader/steps.json /tmp/tasks/blood/steps.json
```

`rows.py` turns the recordings and the steps into rows of the checklist. LNReader's are kept in `measure/parts/tasks.jsonl`:

```bash
python3 rows.py expected /tmp/tasks/lnreader/steps.json > ../../../measure/parts/tasks.jsonl
python3 rows.py actual /tmp/tasks/blood/steps.json > /tmp/rows.jsonl   # without the rows blood test compares
python3 ../../../measure/run_parity.py --part tasks --target-rows /tmp/rows.jsonl
```

## Steering the queue with adb

Only a debug build has this receiver. Every call logs the whole queue.

```bash
P=io.github.ribattrw.lnreaderblood
probe() { adb shell am broadcast -n $P.debug/$P.tasks.ProbeReceiver "$@"; }
probe --es add "$(echo '["{\"name\":\"UPDATE_LIBRARY\"}"]' | base64 -w0)"   # payloads, as LNReader writes them
probe --es act pause                    # or resume or cancel, with --es id <task> for one of them
probe --ei hours 12                     # updates by the clock; 0 for none
probe --ez stand_in true                # a stand-in does the work of parts that do not exist yet
adb logcat -s LNReaderBlood
```

The stand-in takes a second for each chapter, or as many as `"seconds"` beside the payload's `"name"` says, and keeps a checkpoint. A chapter called `Fail` ends its task so, and one called `Warn` shows a warning.
