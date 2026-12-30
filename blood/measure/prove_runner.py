#!/usr/bin/env python3
"""Prove the parity runner catches real defects through --play-cmd and --target-rows.

Three deliberate code/SQL breaks executed inside the `--play-cmd` adapter (which
never receives `expected` and must return matching `id`):
1. `LIB-12` SQL filter drops `OR isLocal = 1` before executing against SQLite.
2. `DAT-08` drops the `update_novel_stats_on_update` trigger on the scratch DB
   before running `UPDATE Chapter`.
3. `LIB-02` omits the empty-Default hiding rule before filtering category tabs.

Also asserts:
- A missing row in `--target-rows` fails loudly naming `row[DAT-02]: missing target result`.
- Selecting a part with 0 recorded rows (`--part trackers`) fails instead of passing `0/0`.
- Passing `--sql-target` without `--trial-kit` fails instead of silently skipping.
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

MEASURE_DIR = Path(__file__).resolve().parent
BASELINE_DIR = MEASURE_DIR / "baseline"
RUNNER = MEASURE_DIR / "run_parity.py"


def _write_adapter_script(path: Path, mode: str) -> None:
    code = f"""
import json, sqlite3, sys, tempfile
from pathlib import Path
sys.path.insert(0, {str(MEASURE_DIR)!r})
from build_fixture import build_fixture
from record_baseline import record_fixture_queries, _run_schema_and_trigger_checks

row = json.loads(sys.stdin.read())
assert "expected" not in row, "play-cmd leaked expected answer!"
rid = row["id"]
mode = {mode!r}

with tempfile.TemporaryDirectory() as tmp:
    fix = Path(tmp)
    build_fixture(fix, write_all_html=False)
    db = fix / "lnreader.db"

    ts_tmp = fix / "ts_rows_live.json"
    import subprocess
    subprocess.run(["node", str(Path({str(MEASURE_DIR / "record_ts_rows.cjs")!r})), str(ts_tmp)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ts_rows = json.loads(ts_tmp.read_text(encoding="utf-8"))
    if rid in ts_rows:
        assert "inputs" in row, f"play-cmd missing inputs for TS row {{rid}}!"
        actual = ts_rows[rid]["expected"]
    elif rid == "LIB-12":
        conn = sqlite3.connect(str(db))
        conn.row_factory = sqlite3.Row
        if mode == "break_lib12":
            inc_sql = "SELECT id, name FROM Novel WHERE inLibrary = 1 AND chaptersDownloaded > 0 ORDER BY id"
            exc_sql = "SELECT id, name FROM Novel WHERE inLibrary = 1 AND NOT (chaptersDownloaded > 0) ORDER BY id"
        else:
            inc_sql = "SELECT id, name FROM Novel WHERE inLibrary = 1 AND (chaptersDownloaded > 0 OR isLocal = 1) ORDER BY id"
            exc_sql = "SELECT id, name FROM Novel WHERE inLibrary = 1 AND NOT (chaptersDownloaded > 0 OR isLocal = 1) ORDER BY id"
        actual = {{
            "include": [dict(r) for r in conn.execute(inc_sql).fetchall()],
            "exclude": [dict(r) for r in conn.execute(exc_sql).fetchall()],
        }}
        conn.close()
    elif rid == "LIB-02":
        conn = sqlite3.connect(str(db))
        conn.row_factory = sqlite3.Row
        rows = [
            dict(r) for r in conn.execute(
                "SELECT c.id, c.name, COUNT(nc.novelId) AS novel_count "
                "FROM Category c LEFT JOIN NovelCategory nc ON nc.categoryId = c.id "
                "GROUP BY c.id, c.name ORDER BY c.sort, c.id"
            ).fetchall()
        ]
        conn.close()
        if mode == "break_lib02":
            actual = {{"empty_default": rows, "non_empty_default": rows}}
        else:
            has_custom = len(rows) > 2
            empty_vis = [r for r in rows if not (has_custom and r["id"] == 1 and r["novel_count"] == 0)]
            non_empty_rows = [
                {{**r, "novel_count": r["novel_count"] + 1}} if r["id"] == 1 else dict(r)
                for r in rows
            ]
            non_empty_vis = [r for r in non_empty_rows if not (has_custom and r["id"] == 1 and r["novel_count"] == 0)]
            actual = {{"empty_default": empty_vis, "non_empty_default": non_empty_vis}}
    elif rid == "DAT-08" and mode == "break_dat08":
        scratch = fix / "scratch_broken.db"
        scratch.write_bytes(db.read_bytes())
        conn = sqlite3.connect(str(scratch))
        conn.row_factory = sqlite3.Row
        conn.execute("DROP TRIGGER update_novel_stats_on_update")
        def stats():
            return dict(conn.execute(
                "SELECT totalChapters, chaptersDownloaded, chaptersUnread, lastReadAt, lastUpdatedAt "
                "FROM Novel WHERE id = 3"
            ).fetchone())
        conn.execute(
            "INSERT INTO Chapter (novelId, path, name, unread, isDownloaded, updatedTime, position) "
            "VALUES (3, 'synthetic/japanese-harbor/probe-ch', 'Probe Chapter', 1, 1, '2026-12-30T15:00:00.000Z', 999)"
        )
        before_upd = stats()
        conn.execute(
            "UPDATE Chapter SET unread = 0, readTime = '2026-12-30T16:00:00.000Z' "
            "WHERE novelId = 3 AND path = 'synthetic/japanese-harbor/probe-ch'"
        )
        after_upd = stats()
        conn.close()
        actual = {{"before": before_upd, "after": after_upd}}
    else:
        queries = record_fixture_queries(db)
        dat = _run_schema_and_trigger_checks(db)
        if rid == "LIB-07":
            actual = {{
                "ar": queries["search_arabic"],
                "zh": queries["search_chinese"],
                "ja": queries["search_japanese"],
                "ko": queries["search_korean"],
                "5000_author": queries["search_5000_author"],
            }}
        elif rid == "LIB-13":
            actual = {{
                "include": queries["filter_unread_include"],
                "exclude": queries["filter_unread_exclude"],
            }}
        elif rid in dat:
            actual = dat[rid]
        else:
            actual = None

print(json.dumps({{"id": rid, "actual": actual}}, ensure_ascii=False))
"""
    path.write_text(code, encoding="utf-8")


def _run_cmd(args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, str(RUNNER), *args], capture_output=True, text=True)


def main() -> int:
    rows = [json.loads(l) for l in (BASELINE_DIR / "rows.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    recorded = [r for r in rows if r["status"] == "recorded"]

    with tempfile.TemporaryDirectory(prefix="lnb-prove-") as tmp:
        root = Path(tmp)

        # Control: clean adapter must pass all recorded rows through --play-cmd
        ctrl = root / "adapter_clean.py"
        _write_adapter_script(ctrl, "clean")
        rc = _run_cmd(["--play-cmd", f"{sys.executable} {ctrl}"])
        if rc.returncode != 0:
            print("CONTROL FAILED unexpectedly:\n", rc.stdout, rc.stderr)
            return 1
        print(f"CONTROL PASSED (clean --play-cmd matched all {len(recorded)} recorded rows without expected leaked).")

        # Break 1: LIB-12 SQL omits OR isLocal = 1
        b1 = root / "adapter_b1.py"
        _write_adapter_script(b1, "break_lib12")
        r1 = _run_cmd(["--play-cmd", f"{sys.executable} {b1}", "--part", "library"])
        assert r1.returncode != 0 and "row[LIB-12]" in r1.stdout, f"Break 1 not caught:\n{r1.stdout}"
        print("BREAK 1 CAUGHT (row[LIB-12] reported via --play-cmd SQL without isLocal = 1).")

        # Break 2: DAT-08 drops update_novel_stats_on_update trigger
        b2 = root / "adapter_b2.py"
        _write_adapter_script(b2, "break_dat08")
        r2 = _run_cmd(["--play-cmd", f"{sys.executable} {b2}", "--part", "data"])
        assert r2.returncode != 0 and "row[DAT-08]" in r2.stdout, f"Break 2 not caught:\n{r2.stdout}"
        print("BREAK 2 CAUGHT (row[DAT-08] reported via --play-cmd with dropped trigger).")

        # Break 3: LIB-02 omits hiding empty Default category
        b3 = root / "adapter_b3.py"
        _write_adapter_script(b3, "break_lib02")
        r3 = _run_cmd(["--play-cmd", f"{sys.executable} {b3}", "--part", "library"])
        assert r3.returncode != 0 and "row[LIB-02]" in r3.stdout, f"Break 3 not caught:\n{r3.stdout}"
        print("BREAK 3 CAUGHT (row[LIB-02] reported via --play-cmd without hiding empty Default).")

        # Missing row in --target-rows fails loudly naming DAT-02
        tr = root / "missing_dat02.jsonl"
        with tr.open("w", encoding="utf-8") as fh:
            for r in recorded:
                if r["id"] == "DAT-02":
                    continue
                fh.write(json.dumps({"id": r["id"], "actual": r["expected"]}, ensure_ascii=False) + "\n")
        r4 = _run_cmd(["--target-rows", str(tr)])
        assert r4.returncode != 0 and "row[DAT-02]: missing target result" in r4.stdout, f"Missing row not caught:\n{r4.stdout}"
        print("MISSING-ROW CHECK CAUGHT (row[DAT-02]: missing target result).")

        # 0 recorded rows selected (--part trackers) must fail instead of 0/0 PASS
        r5 = _run_cmd(["--target-rows", str(tr), "--part", "trackers"])
        assert r5.returncode != 0 and "0 recorded rows selected" in r5.stdout, f"0/0 part passed:\n{r5.stdout}"
        print("ZERO-ROWS CHECK CAUGHT (--part trackers fails instead of 0/0 PASS).")

        # Orphan --sql-target without --trial-kit must fail
        r6 = _run_cmd(["--sql-target", str(tr)])
        assert r6.returncode != 0 and "--sql-target requires --trial-kit" in r6.stdout, f"Orphan --sql-target ignored:\n{r6.stdout}"
        print("ORPHAN-FLAG CHECK CAUGHT (--sql-target without --trial-kit fails).")

    print("\nPROVE RUNNER: ALL 3 BREAKS + MISSING-ROW + ZERO-ROWS + ORPHAN-FLAG PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
