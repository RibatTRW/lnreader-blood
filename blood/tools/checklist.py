"""Counts the parity checklist and refuses one that lost, repeated or half-filled a row.

usage: python3 tools/checklist.py
"""
import collections
import json
import pathlib
import sys

ROWS = 847  # The functions inventoried in LNReader 40443a6c. A row is never dropped, only marked.
# A fault of LNReader that loses or changes data is fixed here, so its row differs on purpose.
NEEDS = {"open": None, "passed": "evidence", "blocked": "reason", "differs": "reason"}

here = pathlib.Path(__file__).resolve().parent.parent
wrong, owner, total = [], {}, collections.Counter()
for path in sorted((here / "parity").glob("*.json")):
    count = collections.Counter()
    for row in json.loads(path.read_text(encoding="utf-8")):
        at = f"{path.name} {row['id']}"
        if row["id"] in owner:
            wrong.append(f"{at}: also in {owner[row['id']]}")
        owner[row["id"]] = path.name
        status = row.get("status")
        if status not in NEEDS:
            wrong.append(f"{at}: status is {status!r}, not one of {', '.join(NEEDS)}")
        elif NEEDS[status] and not row.get(NEEDS[status], "").strip():
            wrong.append(f"{at}: {status} needs {NEEDS[status]!r}")
        count[status] += 1
    total += count
    print(f"{path.stem:16}", ", ".join(f"{n} {s}" for s, n in sorted(count.items(), key=str)))
if len(owner) != ROWS:
    wrong.append(f"{len(owner)} rows, not {ROWS}")
print(f"{'all':16}", ", ".join(f"{n} {s}" for s, n in sorted(total.items(), key=str)))
sys.exit("\n".join(wrong) if wrong else 0)
