#!/usr/bin/env python3
"""Runs the recorded rows of measure/baseline/rows.jsonl of the part plugins through the app itself.

  python3 rows_android.py <output .jsonl> --serial S

The debug build must be installed, on Android 14 or newer. Compare the result with measure/run_parity.py --part plugins --target-rows.
"""

import argparse
import json
import subprocess
import sys
import threading
import time
from pathlib import Path

from replay_android import APP, through_app

ROWS = Path(__file__).parents[3] / "measure/baseline/rows.jsonl"
FLOWS = Path(__file__).parents[1] / "fixtures/flows.js"
# What probe.blood's all_answers gives for FLOWS, typed from what LNReader's src/services/plugin/fetch.ts makes of
# that plugin. It proves the calls other parts make, as the recorded rows go around some of them.
ANSWERS = [
    [
        {"name": '[2,{"showLatestNovels":true,"filters":{"sort":{"value":"new"}}}]', "path": "n/1", "cover": "https://c/1.png"},
        {"name": "7", "path": "n/2"},
    ],
    [{"name": '["a \\"b\\" 第",3]', "path": "n/3"}],
    {
        "name": "Novel", "path": "n/1", "genres": "Drama, Comedy", "status": "Ongoing", "totalPages": 4,
        "chapters": [
            {"name": "One", "path": "c/1", "chapterNumber": 1.5, "releaseTime": "2026-01-02", "scanlator": "A, , B"},
            {"name": "Two", "path": "c/2", "page": "2", "scanlator": "C"},
        ],
    },
    {"chapters": [{"name": '["n/1","2"]', "path": "c/3"}]},
    "<p>c/1 第</p>",
    [{"label": '["tag","ro"]', "value": "5"}],
    "https://flows.example.com/true/n/1",
    {
        "html": '<html><head></head><body>a<img src="file:///n/0.b64.png" alt="Error: c"></body></html>',
        "pictures": [{"file": "0.b64.png", "url": "https://flows.example.com/b"}],
    },
    {
        "id": "flows", "name": "Flows", "site": "https://flows.example.com/", "version": "1.2.0", "lang": "Arabic",
        "filters": '{"sort":{"type":"Picker","value":"old"}}', "settings": '{"hide":{"type":"Switch","value":false}}',
        "webStorage": True, "pages": True, "suggestions": True,
        "image": {"method": "POST", "headers": [{"name": "Referer", "value": "r"}, {"name": "User-Agent"}], "body": "b"},
        "request": {"method": "POST", "headers": {"Referer": "r"}, "body": "b"},
    },
]
CHAPTER, ADDRESS = 4, 6
# Rows about the Plugins tab's lists, by what the app does with the lists. No plugin runs for them.
LISTS = {"PLG-01": "rows", "PLG-02": "offered", "PLG-13": "reconciled"}
# What fixtures/counts.js is asked for, and what a person sees. Its count starts afresh after each stop.
LIMITS = [
    ("a", "1"),
    ("loop", "The plugin ran too long and was stopped."),
    ("b", "1"),
    ("fill", "The plugin used too much memory and was stopped."),
    ("b", "1"),
    ("never", "The plugin stopped without an answer."),
    ("b", "3"),
]
# What the app hears of an error that the same plugin throws for "limited": its message, code and HTTP status.
LIMITED = ("Slow down", "Too many requests (429). Please try again later.", 429)
# A plugin that computes for some seconds and says how long that took by the clock.
BUSY = """exports.default = { id: 'busy', name: 'Busy', site: '', version: '1', parseChapter: async () => {
  const began = Date.now();
  let n = 0;
  for (let i = 0; i < 2.5e8; i++) n += i & 3;
  return String(Date.now() - began);
} };"""
# Longer than the 60 s a plugin may compute, so a limit that counted the time asleep would stop the plugin.
ASLEEP_S = 65
RESOLVE = {
    None: "",
    "prefix_n_or_c": "resolveUrl: (p, isNovel) => `https://custom.invalid/${isNovel ? 'n' : 'c'}/${p}`,",
    "throw_error": "resolveUrl: () => { throw new Error('boom'); },",
}
# The row's own steps, with the clock of the plugin's engine set as the recording set Node's.
STORAGE = """const { storage } = require('@libs/storage');
exports.default = { id: 'demo-plugin', run(start, steps) {
  const out = {};
  Date.now = () => start;
  for (const s of steps) {
    if (s.op === 'set') storage.set(s.key, s.value, s.expiresAtMs);
    if (s.op === 'delete') storage.delete(s.key);
    if (s.op === 'clearAll') storage.clearAll();
    if (s.op === 'keys') out[s.label] = storage.getAllKeys();
    if (s.op === 'snapshot') {
      Date.now = () => s.nowMs;
      out[s.label] = Object.fromEntries(s.getKeys.map(k => [k, storage.get(k) ?? null]));
      out[s.label].keys = storage.getAllKeys();
    }
  }
  return out;
} };"""


def jobs_of(row: dict) -> list[dict]:
    d = row["inputs"]
    if row["id"] in LISTS:
        return [{"id": "", "code": "", "flow": LISTS[row["id"]], "args": d}]
    if "pluginCode" in d:
        return [{"id": d["pluginId"], "code": d["pluginCode"], "args": ["run", []]}]
    if row["id"] == "PLG-41":
        return [{"id": d["pluginId"], "code": STORAGE, "args": ["run", [d["startMs"], d["operations"]]]}]
    if row["id"] == "PLG-45":
        code = f"exports.default = {{ id: '{d['pluginId']}', parseNovel: async () => ({json.dumps(d['sourceNovel'])}) }};"
        return [{"id": d["pluginId"], "code": code, "flow": "novel", "args": [d["novelPath"]]}]
    if row["id"] == "PLG-44":
        plugins = {p["id"]: p for p in d["plugins"]}
        out = []
        for c in d["cases"]:
            p = plugins.get(c["pluginId"])
            if p is None:
                out.append({"id": c["pluginId"], "code": "", "flow": "address", "args": c["path"], "label": c["label"]})
                continue
            code = f"exports.default = {{ id: '{p['id']}', site: '{p['site']}', {RESOLVE[p.get('resolveUrlBehavior')]} }};"
            out.append({"id": p["id"], "code": code, "flow": "resolve", "args": [c["path"], c["isNovel"]], "label": c["label"]})
        return out
    return []


def bare(value):
    """Without the fields the app keeps as null where LNReader leaves them out."""
    if isinstance(value, dict):
        return {k: bare(v) for k, v in value.items() if v is not None}
    return [bare(v) for v in value] if isinstance(value, list) else value


def as_plugin(item: dict) -> dict:
    """A plugin without the texts the app keeps empty where the list says nothing of them."""
    return {k: v for k, v in item.items() if v not in ("", None)}


def as_entry(shown: dict) -> dict:
    """A row of the Plugins tab with the key and action LNReader's own rows carry, which the app draws without."""
    kind, title = shown["kind"], shown["title"]
    if kind == "plugin":
        status, plugin = shown["status"].lower(), as_plugin(shown["plugin"])
        return {"key": f"{status}-{plugin['id']}", "plugin": plugin, "status": status, "type": "plugin"}
    key = {"updates": "updates-header", "installed": "installed-plugins-header", "language": f"available-language-{title}"}[kind]
    return {"key": key, "title": title, "type": "header"} | ({"action": "updateAll"} if kind == "updates" else {})


def flows_differ(told: dict) -> list[str]:
    """How the app's own calls answer FLOWS otherwise than ANSWERS says."""
    if not told["ok"]:
        return [told["said"]]
    said = json.loads(told["said"])
    got = [bare(t if n in (CHAPTER, ADDRESS) else json.loads(t)) for n, t in enumerate(said)]
    agent = got[-1]["image"]["headers"][-1].pop("value", "")
    wrong = [] if agent.startswith("Mozilla/5.0") else [f"the picture's user agent is {agent!r}"]
    got[-1]["request"] = json.loads(got[-1]["request"])
    if got[-1]["request"]["headers"].pop("User-Agent", "") != agent:
        wrong.append("the picture's request names another user agent")
    if len(got) != len(ANSWERS):
        wrong.append(f"{len(got)} answers")
    return wrong + [f"wanted {w!r}\n   got {g!r}" for w, g in zip(ANSWERS, got) if w != g]


def limits_differ(told: dict) -> list[str]:
    """How the app stops a plugin that misbehaves, where it is not as LIMITS says."""
    said = json.loads(told["said"]) if told["ok"] else [told["said"]]
    wanted = [text for _, text in LIMITS]
    return [] if said == wanted else [f"wanted {wanted!r}\n   got {said!r}"]


def frozen_differs(serial: str) -> list[str]:
    """What goes wrong when Android freezes the app, as it does out of sight, while a plugin computes."""

    def freeze() -> None:
        time.sleep(3)
        subprocess.run(["adb", "-s", serial, "shell", f"am freeze --sticky {APP}; sleep {ASLEEP_S}; am unfreeze --sticky {APP}"], capture_output=True)

    sleeper = threading.Thread(target=freeze)
    sleeper.start()
    board = through_app(serial, [{"id": "busy", "code": BUSY, "flow": "chapters", "args": ["a"], "reqs": []}])
    sleeper.join()
    told = board.done.get(0, {"ok": False, "said": "the app gave no answer"})
    said = json.loads(told["said"])[0] if told["ok"] else told["said"]
    if not said.isdigit():
        return [f"a plugin the app froze: {said}"]
    return [] if int(said) > ASLEEP_S * 1000 else [f"the app was not frozen while the plugin ran, which took {said} ms"]


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("out"), p.add_argument("--serial", required=True)
    a = p.parse_args()
    rows = [r for r in map(json.loads, ROWS.read_text().splitlines()) if r["part"] == "plugins" and "inputs" in r]
    jobs = [{"row": r["id"], "reqs": [], **j} for r in rows for j in jobs_of(r)]
    own = [
        {"id": "counts", "code": FLOWS.with_name("counts.js").read_text(), "flow": "chapters", "args": [path for path, _ in LIMITS], "reqs": []},
        {"id": "flows", "code": FLOWS.read_text(), "flow": "app", "args": [], "reqs": []},
        {"id": "counts", "code": FLOWS.with_name("counts.js").read_text(), "flow": "chapter", "args": ["limited"], "reqs": []},
    ]
    board = through_app(a.serial, [*jobs, *own])
    silent = {"ok": False, "said": "the app gave no answer"}
    limits, flows, limited = (board.done.get(len(jobs) + n, silent) for n in range(3))
    wrong = limits_differ(limits) + flows_differ(flows)
    heard = limited["said"], limited.get("code"), limited.get("status")
    if heard != LIMITED:
        wrong.append(f"wanted {LIMITED!r}\n   got {heard!r}")
    print("\n".join(wrong) or f"the app's own calls: all 9 answers as wanted\nstopped plugins: as wanted in {limits['ms'] / 1000:.0f} s")
    frozen = frozen_differs(a.serial)
    print("\n".join(frozen) or f"a plugin frozen for {ASLEEP_S} s while it computed: answered")
    wrong += frozen
    actual = {}
    for n, j in enumerate(jobs):
        told = board.done.get(n, silent)
        if not told["ok"]:
            actual[j["row"]] = {"error": told["said"]}
        elif "label" in j:
            actual.setdefault(j["row"], {})[j["label"]] = told["said"]
        else:
            said = json.loads(told["said"])
            shape = {"PLG-45": bare, "PLG-01": lambda all: [as_entry(e) for e in all]}
            shape |= dict.fromkeys(("PLG-02", "PLG-13"), lambda all: [as_plugin(p) for p in all])
            actual[j["row"]] = shape.get(j["row"], lambda x: x)(said)
    Path(a.out).write_text("".join(json.dumps({"id": k, "actual": v}, ensure_ascii=False) + "\n" for k, v in actual.items()))
    print(f"{len(actual)} rows, {sum(isinstance(v, dict) and 'error' in v for v in actual.values())} failed")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
