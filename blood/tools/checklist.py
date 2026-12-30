"""Counts the parity checklist and refuses one that lost, repeated or half-filled a row.

usage: python3 tools/checklist.py
parity/ids.txt names the functions inventoried in LNReader 40443a6c. A row is never dropped, only
marked, so change that file by hand only when the inventory itself was wrong.
"""
import collections
import json
import pathlib
import sys

# A fault of LNReader that loses or changes data is fixed here, so its row differs on purpose.
NEEDS = {"open": None, "passed": "evidence", "blocked": "reason", "differs": "reason"}

# Without these a row no longer says what LNReader does, where, or how to compare it.
BASELINE = ("function", "source", "check")

here = pathlib.Path(__file__).resolve().parent.parent
listed = (here / "parity" / "ids.txt").read_text(encoding="utf-8").split()
wrong, owner, total = [], {}, collections.Counter()
for path in sorted((here / "parity").glob("*.json")):
    count = collections.Counter()
    for row in json.loads(path.read_text(encoding="utf-8")):
        at = f"{path.name} {row['id']}"
        if row["id"] in owner:
            wrong.append(f"{at}: also in {owner[row['id']]}")
        owner[row["id"]] = path.name
        wrong += [f"{at}: has no {field!r}" for field in BASELINE if not row.get(field, "").strip()]
        status = row.get("status")
        if status not in NEEDS:
            wrong.append(f"{at}: status is {status!r}, not one of {', '.join(NEEDS)}")
        elif NEEDS[status] and not row.get(NEEDS[status], "").strip():
            wrong.append(f"{at}: {status} needs {NEEDS[status]!r}")
        count[status] += 1
    total += count
    print(f"{path.stem:16}", ", ".join(f"{n} {s}" for s, n in sorted(count.items(), key=str)))
wrong += [f"{i}: no row in parity/ has this ID from ids.txt" for i in listed if i not in owner]
wrong += [f"{owner[i]} {i}: not in ids.txt" for i in owner if i not in set(listed)]
wrong += [f"{i}: twice in ids.txt" for i, n in collections.Counter(listed).items() if n > 1]
print(f"{'all':16}", ", ".join(f"{n} {s}" for s, n in sorted(total.items(), key=str)))
sys.exit("\n".join(wrong) if wrong else 0)
