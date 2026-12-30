#!/usr/bin/env python3
"""Replay and compare the 13,217 recorded LNReader SQL statements.

Reads sqllog/*.jsonl from an unpacked trial-kit directory or directly from
trial-kit.tar.zst, executes every statement against reference Python sqlite3
(per recorded test file), and compares full results (column names, rows, order,
changes, errors) against either the recorded reference or a target replay JSONL.
"""

from __future__ import annotations

import argparse
import glob
import json
import re
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diff_utils import diff_sql_result


def load_sqllog_entries(trial_kit: Path) -> list[tuple[int, dict[str, Any]]]:
    """Return list of (file_index, entry_dict) in deterministic sorted order."""
    if trial_kit.is_dir():
        sqllog_dir = trial_kit / "sqllog" if (trial_kit / "sqllog").is_dir() else trial_kit
        files = sorted(glob.glob(str(sqllog_dir / "*.jsonl")))
        if not files:
            raise FileNotFoundError(f"no *.jsonl files under {sqllog_dir}")
        entries: list[tuple[int, dict[str, Any]]] = []
        for idx, fp in enumerate(files):
            with open(fp, encoding="utf-8") as fh:
                for line in fh:
                    line = line.strip()
                    if line:
                        entries.append((idx, json.loads(line)))
        return entries

    # Archive (.tar.zst)
    with tempfile.TemporaryDirectory(prefix="lnb-sqllog-") as tmp:
        subprocess.run(
            ["tar", "--use-compress-program=zstd", "-xf", str(trial_kit), "-C", tmp, "sqllog"],
            check=True,
        )
        return load_sqllog_entries(Path(tmp) / "sqllog")


def replay_reference_sqlite(entries: list[tuple[int, dict[str, Any]]]) -> list[dict[str, Any]]:
    """Execute all statements against fresh per-file in-memory SQLite databases."""
    results: list[dict[str, Any]] = []
    cur_file = -1
    conn: sqlite3.Connection | None = None
    for f_idx, entry in entries:
        if f_idx != cur_file:
            if conn is not None:
                conn.close()
            conn = sqlite3.connect(":memory:")
            conn.isolation_level = None
            cur_file = f_idx
        assert conn is not None
        sql = entry["sql"]
        params = [int(x) if isinstance(x, bool) else x for x in (entry.get("params") or [])]
        first_word = sql.strip().split(None, 1)[0].lower() if sql.strip() else ""
        try:
            cur = conn.execute(sql, params)
            if entry.get("kind") == "all":
                names = [d[0] for d in cur.description] if cur.description else []
                rows = [list(r) for r in cur.fetchall()]
                results.append({"names": names, "rows": rows})
            elif entry.get("kind") == "run":
                if cur.description is not None:
                    cur.fetchall()
                if first_word in ("insert", "update", "delete", "replace", "with"):
                    ch = conn.execute("SELECT changes()").fetchone()[0]
                    results.append({"changes": max(0, int(ch))})
                else:
                    results.append({"changes": 0})
            elif first_word in ("select", "pragma") or cur.description is not None:
                names = [d[0] for d in cur.description] if cur.description else []
                rows = [list(r) for r in cur.fetchall()]
                results.append({"names": names, "rows": rows})
            else:
                if first_word in ("insert", "update", "delete", "replace", "with"):
                    ch = conn.execute("SELECT changes()").fetchone()[0]
                    results.append({"changes": max(0, int(ch))})
                else:
                    results.append({"changes": 0})
        except Exception as exc:
            results.append({"error": str(exc)})
    if conn is not None:
        conn.close()
    return results


# Exact fields whose recorded op-sqlite results differ when replayed later:
# - clock columns: datetime('now') / updatedTime / lastReadAt / date filter
#   (masked only when both sides hold an ISO date string)
# - statement 1302 (`clock_row`): excused whenever actual succeeds with matching
#   column names, regardless of rows returned (wall-clock date filter)
# - page text-cast: JS op-sqlite binds float 2.0 into text column `page` as '2.0'
# Only the specific named column is masked on the other 13 statements; every
# other column and row of those statements is compared strictly.
MASKED_REPLAY_FIELDS: dict[int, tuple[str, str]] = {
    1301: ("col", "6"),          # nextUpdate CASE WHEN date vs replay date
    1302: ("clock_row", "0"),    # row filtered out by wall-clock date comparison
    1708: ("col", "9"),          # Chapter.updatedTime
    2249: ("col", "9"),          # Chapter.updatedTime
    6643: ("page_float", "11"),  # Chapter.page '2.0' (JS) vs '2' (Python)
    6644: ("page_float", "11"),  # Chapter.page '2.0' (JS) vs '2' (Python)
    12057: ("col", "7"),         # Chapter.readTime
    12144: ("col", "0"),         # Novel.lastReadAt
    12185: ("col", "7"),         # Chapter.readTime
    12236: ("col", "7"),         # Chapter.readTime
    12284: ("col", "0"),         # Novel.lastReadAt
    12340: ("col", "7"),         # Chapter.readTime
    12346: ("col", "0"),         # Novel.lastReadAt
    12382: ("col", "7"),         # Chapter.readTime
}


_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")


def _mask_entry(
    idx: int,
    exp: dict[str, Any],
    act: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any], bool]:
    """Mask only the single known clock/type field on statement idx when both sides are valid."""
    spec = MASKED_REPLAY_FIELDS.get(idx)
    if spec is None:
        return exp, act, False
    kind, target = spec
    if kind == "clock_row":
        if "error" in act:
            return exp, act, False
        if exp.get("names") != act.get("names"):
            return exp, act, False
        return exp, act, True
    exp_rows = exp.get("rows")
    if exp_rows is None and exp.get("objs") is not None and exp.get("names") is not None:
        exp_rows = [[o.get(n) for n in exp["names"]] for o in exp["objs"]]
    act_rows = act.get("rows")
    if exp_rows is None or act_rows is None or len(exp_rows) != len(act_rows):
        return exp, act, False
    col_idx = int(target)
    e2 = dict(exp)
    a2 = dict(act)
    e2.pop("objs", None)
    new_e_rows = [list(r) for r in exp_rows]
    new_a_rows = [list(r) for r in act_rows]
    masked = False
    for er, ar in zip(new_e_rows, new_a_rows):
        if col_idx < len(er) and col_idx < len(ar) and er[col_idx] != ar[col_idx]:
            if kind == "page_float":
                if str(er[col_idx]) in ("2", "2.0") and str(ar[col_idx]) in ("2", "2.0"):
                    er[col_idx] = "<page:2.0>"
                    ar[col_idx] = "<page:2.0>"
                    masked = True
            else:
                if (
                    isinstance(er[col_idx], str)
                    and isinstance(ar[col_idx], str)
                    and _ISO_DATE_RE.match(er[col_idx])
                    and _ISO_DATE_RE.match(ar[col_idx])
                ):
                    er[col_idx] = "<clock>"
                    ar[col_idx] = "<clock>"
                    masked = True
    e2["rows"] = new_e_rows
    a2["rows"] = new_a_rows
    return e2, a2, masked


def compare_sqllog(
    entries: list[tuple[int, dict[str, Any]]],
    target_results: list[dict[str, Any]],
    max_diffs: int = 50,
    allow_known_clock_and_type_diffs: bool = False,
) -> tuple[int, int, list[str]]:
    """Return (exact_matched, masked_count, diffs) comparing every statement in full."""
    if len(entries) != len(target_results):
        return (
            0,
            0,
            [f"sqllog length mismatch: expected {len(entries)} statements, got {len(target_results)}"],
        )
    all_diffs: list[str] = []
    exact = 0
    masked_count = 0
    for i, ((_f_idx, exp), act) in enumerate(zip(entries, target_results)):
        d_raw = diff_sql_result(exp, act, i)
        if not d_raw:
            exact += 1
            continue
        if allow_known_clock_and_type_diffs and i in MASKED_REPLAY_FIELDS:
            kind, _target = MASKED_REPLAY_FIELDS[i]
            exp_m, act_m, did_mask = _mask_entry(i, exp, act)
            if kind == "clock_row":
                if did_mask:
                    masked_count += 1
                    continue
                all_diffs.extend(d_raw[: max(0, max_diffs - len(all_diffs))])
                continue
            d_masked = diff_sql_result(exp_m, act_m, i)
            if not d_masked and did_mask:
                masked_count += 1
                continue
            all_diffs.extend(d_masked[: max(0, max_diffs - len(all_diffs))])
            continue
        if len(all_diffs) < max_diffs:
            all_diffs.extend(d_raw[: max_diffs - len(all_diffs)])
    return exact, masked_count, all_diffs


def main() -> int:
    parser = argparse.ArgumentParser(description="Replay and compare the 13,217 recorded SQL statements.")
    parser.add_argument("--trial-kit", required=True, help="Path to trial-kit.tar.zst or unpacked dir.")
    parser.add_argument("--target", help="Optional target replay JSONL to compare against recorded baseline.")
    parser.add_argument("--write-baseline", help="Optional path to write reference replay JSONL.")
    parser.add_argument("--max-diffs", type=int, default=30)
    args = parser.parse_args()

    entries = load_sqllog_entries(Path(args.trial_kit))
    print(f"Loaded {len(entries)} recorded SQL statements.")

    if args.target:
        with open(args.target, encoding="utf-8") as fh:
            target = [json.loads(line) for line in fh if line.strip()]
    else:
        target = replay_reference_sqlite(entries)

    if args.write_baseline:
        out = Path(args.write_baseline)
        out.parent.mkdir(parents=True, exist_ok=True)
        with out.open("w", encoding="utf-8") as fh:
            for row in target:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")

    exact, masked, diffs = compare_sqllog(entries, target, max_diffs=args.max_diffs)
    print(f"SQL replay exact={exact} masked={masked} total={len(entries)}")
    if diffs:
        for line in diffs:
            print("DIFF:", line)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
