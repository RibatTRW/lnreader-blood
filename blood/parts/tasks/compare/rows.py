#!/usr/bin/env python3
"""Turns what drive.py wrote into rows of the checklist: python3 rows.py <expected|actual> <steps.json>

`expected` with LNReader's steps gives the lines of measure/parts/tasks.jsonl, with the recordings of ../fixtures for the
rows that need no screen; `actual` with this app's steps gives the rows measure/run_parity.py compares with them. The
rows of the recordings are not among those: `blood test` compares them itself.
"""

import json
import sys
from pathlib import Path

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"
# Each row with the answers that show it: a step alone, or a step and the way to one of its answers. What differs on
# purpose is in parity/tasks.json with its reason.
ROWS = {
    "TASK-01": [("begin", "empty page"), ("pages", "paused", "page"), ("pages", "queue")],
    "TASK-02": [("cancel_one", "question"), ("cancel_one", "page"), ("pages", "question"), ("pages", "after back")],
    "TASK-03": [("pages", "menu"), ("pages", "toasts")],
    "TASK-04": [("pages", "paused", "page"), ("pages", "asked while paused"), ("pages", "resumed")],
    "BG-04": [("update", "asked"), ("update", "library")],
    "BG-06": [("migration",)],
    "BG-19": [("downloads", "most at once")],
    "BG-22": [("downloads", "toasts")],
    "BG-29": [("pages", "paused", "queue")],
    "BG-30": [("pages", "resumed")],
    "BG-31": [("cancel_one", "page"), ("cancel_one", "notifications"), ("pages", "toasts")],
    "BG-32": [("resumed", "first not fetched again")],
    "BG-40": [("launch",)],
    "BG-46": [("update", "toasts")],
    "BG-50": [("queue_new", "titles")],
}
# What a recorded row is about; the rest of a case's answer is in the fixture.
ABOUT = {"BG-41": ["asked", "progress"], "BG-42": ["asked"], "BG-43": ["asked"], "BG-44": ["asked", "toasts"], "BG-45": ["asked"], "BG-47": ["asked", "toasts"], "BG-48": ["tables"], "BG-49": ["asked", "tables"], "BG-51": ["queued"], "BG-52": ["asked", "queued", "tables"]}


# What only one app tells a screen reader: LNReader names the face of an empty page and its progress bars, this app the
# three dots.
UNNAMED = {"(o;)", "busy", "More options"}


def plain(said):
    """The words of a page, without what only one app names. A task's words come in an order that hangs on a pixel,
    on which it also hangs whether the reader of the screen leaves out words that stand there twice."""
    return sorted(set(said) - UNNAMED) if isinstance(said, list) and "Task Queue" in said else said


def recorded() -> dict:
    out = {}
    for line in (FIXTURES / "flows.jsonl").read_text().splitlines():
        case = json.loads(line)
        for row in set(case.get("rows", [])) & set(ABOUT):
            out.setdefault(row, {})[case["case"]] = {k: case["after"][k] for k in ABOUT[row]}
    for line in (FIXTURES / "queue.jsonl").read_text().splitlines():
        case = json.loads(line)
        if case["row"] in ("BG-18", "BG-20"):
            out.setdefault(case["row"], {})[case["case"]] = [s["after"] for s in case["steps"]]
        elif case["row"] == "BG-34":
            out["BG-34"] = {k: case[k] for k in ("left", "listed")}
    return out


def main() -> int:
    kind, steps = sys.argv[1], json.load(open(sys.argv[2]))
    rows = recorded() if kind == "expected" else {}
    for row, places in ROWS.items():
        for place in places:
            said = steps
            for key in [*place, None]:
                if isinstance(said, dict) and "failed" in said:
                    sys.exit(f"{row}: a step failed: {said['failed']}")
                if key is not None:
                    said = said[key]
            rows.setdefault(row, {})[" ".join(place)] = plain(said)
    for row, said in sorted(rows.items()):
        print(json.dumps({"id": row, kind: said}, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
