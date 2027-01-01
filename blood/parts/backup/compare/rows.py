#!/usr/bin/env python3
"""Writes LNReader's recorded answers for the checklist: python3 rows.py <steps.json> > ../../../measure/parts/backup.jsonl

`steps.json` is what drive.py wrote for LNReader on an emulator. The rest comes from ../fixtures/backups.jsonl, where the
whole of every case stands; `blood test` compares all of it.
"""

import json
import sys
from pathlib import Path

CASES = {c["case"]: c for c in map(json.loads, (Path(__file__).parent.parent / "fixtures/backups.jsonl").open())}
ALL, INTO, EMPTY = "back up everything", "restore into a library", "restore everything into an empty app"
OPTIONS = ["library", "settings", "plugins", "downloadedFiles"]
# Each row with the cases that show it and the part of their outcome it is about.
ROWS = {
    "BAK-01": [(f"back up {w} {o}", "names") for w in ("only", "all but") for o in OPTIONS],
    "BAK-03": [(ALL, "names"), (ALL, "Version.json")],
    "BAK-04": [(ALL, "NovelAndChapters/")],
    "BAK-05": [(ALL, "Covers/"), ("back up novels whose covers are gone", "names")],
    "BAK-06": [(ALL, "Category.json")],
    "BAK-07": [(ALL, "Setting.json")],
    "BAK-08": [(ALL, "Plugins.json"), (ALL, "plugins.zip")],
    "BAK-09": [(ALL, "novel-files.zip")],
    "BAK-10": [("back up empty folders", "plugins.zip"), ("back up empty folders", "novel-files.zip"), ("restore empty sections", "files")],
    "BAK-14": [("refuse format 3", "error"), ("refuse format 3", "tables")],
    "BAK-15": [("restore an old backup without a manifest", k) for k in ("said", "tables", "files")],
    "BAK-16": [(INTO, "Novel"), (INTO, "Chapter")],
    "BAK-17": [(INTO, "Category"), (INTO, "NovelCategory")],
    "BAK-18": [("restore the settings alone", "settings")],
    "BAK-19": [("restore the chapter read last by its path", "settings"), ("restore the chapter read last from the history", "settings")],
    "BAK-20": [(INTO, "files")],
    "BAK-21": [("restore with plugins that do not run", k) for k in ("said", "documents", "reloads")],
    "BAK-22": [("restore what is left of a broken backup", "said")],
    "BAK-24": [("restore 201 novels", "progress")],
    "BG-07": [(ALL, "said"), (ALL, "progress")],
    "BG-08": [(EMPTY, "said"), (EMPTY, "tables")],
}
# Each row with the steps of drive.py that show it.
STEPS = {
    "BAK-07": ["create"], "BAK-08": ["plugin"], "BAK-11": ["create"], "BAK-12": ["restore", "theirs", "paused"], "BAK-13": ["streamed"], "BAK-14": ["newer"],
    "BAK-15": ["legacy"], "BAK-16": ["merged"], "BAK-17": ["merged"], "BAK-19": ["resumed"], "BAK-20": ["resumed"], "BAK-22": ["broken"],
    "BAK-25": ["frequency"], "BAK-26": ["folder"], "BAK-27": ["some contents"], "BAK-28": ["some contents"],
    "BG-37": ["some contents", "frequency"], "BG-38": ["some contents", "folder"], "BG-39": ["some contents"],
}


def part(case: str, what: str):
    after = CASES[case]["after"]
    backup = after.get("backup") or {}
    if what == "names":
        return sorted(backup)
    if what in after:
        return after[what]
    if what in after["tables"]:
        return after["tables"][what]
    found = {k: v for k, v in backup.items() if k == what or (what.endswith("/") and k.startswith(what))}
    assert found, f"{case} has no {what}"
    return found


def main() -> None:
    steps = json.loads(Path(sys.argv[1]).read_text())
    for row in sorted({*ROWS, *STEPS}):
        said = {f"{case}: {what}": part(case, what) for case, what in ROWS.get(row, [])}
        said |= {step: steps[step] for step in STEPS.get(row, [])}
        print(json.dumps({"id": row, "expected": said}, ensure_ascii=False, sort_keys=True))


if __name__ == "__main__":
    main()
