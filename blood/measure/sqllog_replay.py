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


# Exact statements whose recorded op-sqlite results depend on wall-clock time
# (datetime('now') / updatedTime) or JS-to-TEXT binding of float 2.0 as '2.0'.
# Excusing only these named indices keeps all other 13,203 statements strict.
KNOWN_REPLAY_DIFF_REASONS: dict[int, str] = {
    1301: "wall-clock date in CASE WHEN nextUpdate expression",
    1302: "wall-clock date filter excluding row on a later replay date",
    1708: "wall-clock updatedTime written during Jest test run",
    2249: "wall-clock updatedTime written during Jest test run",
    6643: "JS op-sqlite binds float 2.0 into text column page as '2.0' (Python binds '2')",
    6644: "JS op-sqlite binds float 2.0 into text column page as '2.0' (Python binds '2')",
    12057: "SQLite datetime('now') readTime written at replay time",
    12144: "SQLite datetime('now') lastReadAt trigger output at replay time",
    12185: "SQLite datetime('now') readTime written at replay time",
    12236: "SQLite datetime('now') readTime written at replay time",
    12284: "SQLite datetime('now') lastReadAt trigger output at replay time",
    12340: "SQLite datetime('now') readTime written at replay time",
    12346: "SQLite datetime('now') lastReadAt trigger output at replay time",
    12382: "SQLite datetime('now') readTime written at replay time",
}


def compare_sqllog(
    entries: list[tuple[int, dict[str, Any]]],
    target_results: list[dict[str, Any]],
    max_diffs: int = 50,
    allow_known_clock_and_type_diffs: bool = False,
) -> tuple[int, list[str]]:
    """Compare target_results against the recorded expected entries in full."""
    if len(entries) != len(target_results):
        return (
            len(entries),
            [f"sqllog length mismatch: expected {len(entries)} statements, got {len(target_results)}"],
        )
    all_diffs: list[str] = []
    matched = 0
    for i, ((_f_idx, exp), act) in enumerate(zip(entries, target_results)):
        d = diff_sql_result(exp, act, i)
        if d:
            if allow_known_clock_and_type_diffs and i in KNOWN_REPLAY_DIFF_REASONS:
                matched += 1
                continue
            if len(all_diffs) < max_diffs:
                all_diffs.extend(d[: max_diffs - len(all_diffs)])
        else:
            matched += 1
    return matched, all_diffs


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

    matched, diffs = compare_sqllog(entries, target, max_diffs=args.max_diffs)
    print(f"SQL replay matched: {matched}/{len(entries)}")
    if diffs:
        for line in diffs:
            print("DIFF:", line)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
