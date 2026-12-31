# Comparing plugins with Node and LNReader

The reference is LNReader `40443a6c`. Run `pnpm install` in the repository's root first.

## Every public plugin and recorded call

`<plugins>` is a checkout of [lnreader-plugins](https://github.com/lnreader/lnreader-plugins) with its `.dist/plugins.min.json`, and `<recordings>` a folder of recorded calls: one JSON file per plugin, with each call's arguments and the pages the site gave. Pages of real sites are never committed.

```bash
cd blood/parts/plugins/compare
TZ=UTC node reference.mjs <plugins> <recordings> /tmp/node   # LNReader's modules in Node
python3 replay.py <plugins> <recordings> /tmp/here           # the app's engine on this computer
python3 replay_android.py <plugins> <recordings> /tmp/phone --serial emulator-5554
python3 compare.py /tmp/node /tmp/phone
```

The answers in `measure/parts/plugins.jsonl` come from the 393 plugins of its commit `fc1190c`. The first replay is quick but leaves out the Blood code around the engine. The second goes through the installed debug build: its receiver installs each plugin, calls it, and gets every page from the computer. `compare.py` compares what each plugin says of itself and every answer or error in full. V8 and QuickJS word two errors differently; it lists every such pair it accepts.

`rows_android.py` runs the rows of `measure/baseline/rows.jsonl` of this part in the same way. It also makes each call other parts make, on the made-up plugin of `fixtures/flows.js`, and checks the answers. Last, it asks `fixtures/counts.js` to loop for ever, to fill the memory and to wait for nothing, and checks that each is stopped and the plugin answers again:

```bash
python3 rows_android.py /tmp/rows.jsonl --serial emulator-5554
python3 ../../../measure/run_parity.py --part plugins --target-rows /tmp/rows.jsonl
```

Set the emulator to UTC first (`adb shell cmd alarm set-timezone UTC`), for the replay too: some of the answers are local dates.

## The Plugins page

`drive.py` does the same steps in both apps: installing, updating, a repository that is away, settings, the site's storage, uninstalling, missing code and more. `shop.py` is the repository and the site, with made-up plugins. Use an emulator that allows `adb root`; the app's data is wiped.

```bash
python3 drive.py lnreader /tmp/steps/lnreader --serial emulator-5554
python3 drive.py blood /tmp/steps/blood --serial emulator-5554
diff /tmp/steps/lnreader/steps.json /tmp/steps/blood/steps.json
```

`step_rows.py` turns the steps into rows of the checklist. LNReader's are kept in `measure/parts/plugins.jsonl`; compare Blood's with them, after the rows `rows_android.py` wrote:

```bash
python3 step_rows.py /tmp/steps/lnreader/steps.json expected
python3 step_rows.py /tmp/steps/blood/steps.json actual >> /tmp/rows.jsonl
python3 ../../../measure/run_parity.py --part plugins --target-rows /tmp/rows.jsonl
```
