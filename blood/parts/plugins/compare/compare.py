#!/usr/bin/env python3
"""Compares two result folders in full: python3 compare.py <reference folder> <other folder> [all-200|as-recorded]

Two failures count as equal when they carry the same words, or when both are the JavaScript engine's own
errors: V8 and QuickJS word those differently, and no plugin reads them.
"""

import json
import re
import sys
from pathlib import Path

ENGINE = re.compile(r"not a function|undefined|null|not defined|JSON|not iterable|Invalid URL|unexpected|Unexpected|invalid|not an object", re.I)


def same(a: dict, b: dict) -> bool:
    if "err" in a and "err" in b:
        return a["err"] == b["err"] or bool(ENGINE.search(a["err"]) and ENGINE.search(b["err"]))
    return a == b


def main() -> int:
    ref, got = Path(sys.argv[1]), Path(sys.argv[2])
    folder = sys.argv[3] if len(sys.argv) > 3 else "all-200"
    wrong = 0
    a, b = (json.loads((x / "loads.json").read_text()) for x in (ref, got))
    for url in sorted(a.keys() | b.keys()):
        # The engine adds the user agent that LNReader adds; reference.mjs reads the plugin before that.
        left, right = a.get(url), b.get(url)
        if left and "values" in left:
            left["values"].pop("imageRequestInit", None)
        if left != right:
            wrong += 1
            print("load", url.split("/")[-1], str(left)[:200], "\n   ", str(right)[:200])
    print(f"{len(a)} plugins loaded, {wrong} different")
    calls = bad = failures = 0
    names = {f.name for x in (ref, got) for f in (x / folder).glob("*.json")}
    for name in sorted(names):
        left, right = (json.loads((x / folder / name).read_text())["log"] if (x / folder / name).exists() else [] for x in (ref, got))
        for i in range(max(len(left), len(right))):
            calls += 1
            l, r = (x[i] if i < len(x) else {"out": "null", "method": "?"} for x in (left, right))
            lo, ro = json.loads(l["out"]) or {}, json.loads(r["out"]) or {}
            failures += "err" in lo
            if not same(lo, ro) or sorted(l.get("unseen", [])) != sorted(r.get("unseen", [])):
                bad += 1
                lt, rt = l["out"], r["out"]
                at = next((k for k in range(min(len(lt), len(rt))) if lt[k] != rt[k]), min(len(lt), len(rt)))
                at = max(at - 60, 0)
                print(f"{name} {l['method']}\n   ref {lt[at:at + 220]}\n   got {rt[at:at + 220]}\n   unseen {l.get('unseen')} {r.get('unseen')}"[:1500])
    print(f"{calls} calls, {failures} of them failing in the reference, {bad} different")
    return 1 if wrong or bad else 0


if __name__ == "__main__":
    sys.exit(main())
