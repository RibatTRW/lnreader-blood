#!/usr/bin/env python3
"""Runs the recorded rows of measure/baseline/rows.jsonl that need a plugin through the app itself.

  python3 rows_android.py <output .jsonl> --serial S

The debug build must be installed. Compare the result with measure/run_parity.py --part plugins --target-rows.
"""

import argparse
import json
import sys
from pathlib import Path

from replay_android import through_app

ROWS = Path(__file__).parents[3] / "measure/baseline/rows.jsonl"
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


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("out"), p.add_argument("--serial", required=True)
    a = p.parse_args()
    rows = [r for r in map(json.loads, ROWS.read_text().splitlines()) if r["part"] == "plugins" and "inputs" in r]
    jobs = [{"row": r["id"], "reqs": [], **j} for r in rows for j in jobs_of(r)]
    board = through_app(a.serial, jobs)
    actual = {}
    for n, j in enumerate(jobs):
        told = board.done.get(n, {"ok": False, "said": "the app gave no answer"})
        if not told["ok"]:
            actual[j["row"]] = {"error": told["said"]}
        elif "label" in j:
            actual.setdefault(j["row"], {})[j["label"]] = told["said"]
        else:
            said = json.loads(told["said"])
            actual[j["row"]] = bare(said) if j["row"] == "PLG-45" else said
    Path(a.out).write_text("".join(json.dumps({"id": k, "actual": v}, ensure_ascii=False) + "\n" for k, v in actual.items()))
    print(f"{len(actual)} rows, {sum(isinstance(v, dict) and 'error' in v for v in actual.values())} failed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
