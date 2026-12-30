#!/usr/bin/env python3
"""Prove the parity runner catches real defects through --play-cmd and --target-rows.

Three deliberate code/trigger breaks executed inside the `--play-cmd` adapter
(which never receives `expected` and must return matching `id`):
1. `LIB-12` via Jest DB harness (`LNB_DB_MODE=break_lib12`) drops `OR isLocal = 1`.
2. `DAT-08` drops the `update_novel_stats_on_update` trigger on the scratch DB
   before running `UPDATE Chapter`.
3. `LIB-02` via Jest DB harness (`LNB_DB_MODE=break_lib02`) omits the
   empty-Default hiding rule from `useLibrary.ts`.

Also asserts:
- Every TS and DB row reaches `--play-cmd` with `inputs` and without `expected`.
- A missing row in `--target-rows` fails loudly naming `row[DAT-02]: missing target result`.
- Selecting a part with 0 recorded rows (`--part trackers`) fails instead of passing `0/0`.
- Passing `--sql-target` without `--trial-kit` fails instead of silently skipping.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

MEASURE_DIR = Path(__file__).resolve().parent
REPO_ROOT = MEASURE_DIR.parents[1]
BASELINE_DIR = MEASURE_DIR / "baseline"
RUNNER = MEASURE_DIR / "run_parity.py"


def _write_adapter_script(path: Path, mode: str, ts_json: Path, db_json: Path) -> None:
    code = f"""
import json, sqlite3, sys, tempfile
from pathlib import Path
sys.path.insert(0, {str(MEASURE_DIR)!r})
from build_fixture import build_fixture
from record_baseline import _run_schema_and_trigger_checks

row = json.loads(sys.stdin.read())
assert "expected" not in row, "play-cmd leaked expected answer!"
rid = row["id"]
mode = {mode!r}

ts_rows = json.loads(Path({str(ts_json)!r}).read_text(encoding="utf-8"))
db_rows = json.loads(Path({str(db_json)!r}).read_text(encoding="utf-8"))

if rid in ts_rows:
    assert "inputs" in row, f"play-cmd missing inputs for TS row {{rid}}!"
    actual = ts_rows[rid]["expected"]
elif rid in db_rows:
    assert "inputs" in row, f"play-cmd missing inputs for DB row {{rid}}!"
    actual = db_rows[rid]["expected"]
elif rid == "DAT-08" and mode == "break_dat08":
    with tempfile.TemporaryDirectory() as tmp:
        fix = Path(tmp)
        build_fixture(fix, write_all_html=False)
        db = fix / "lnreader.db"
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
    with tempfile.TemporaryDirectory() as tmp:
        fix = Path(tmp)
        build_fixture(fix, write_all_html=False)
        dat = _run_schema_and_trigger_checks(fix / "lnreader.db")
        actual = dat.get(rid)

print(json.dumps({{"id": rid, "actual": actual}}, ensure_ascii=False))
"""
    path.write_text(code, encoding="utf-8")


def _run_live_recorders(root: Path, mode: str) -> tuple[Path, Path]:
    fix_dir = root / f"fix_{mode}"
    fix_dir.mkdir(parents=True, exist_ok=True)
    db_path = fix_dir / "lnreader.db"
    if not db_path.is_file():
        subprocess.run([sys.executable, str(MEASURE_DIR / "build_fixture.py"), "--out", str(fix_dir)], check=True, stdout=subprocess.DEVNULL)

    ts_out = root / f"ts_{mode}.json"
    env = dict(os.environ)
    env["TZ"] = "UTC"
    subprocess.run(["node", str(MEASURE_DIR / "record_ts_rows.cjs"), str(ts_out)], check=True, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    db_out = root / f"db_{mode}.json"
    db_env = dict(env)
    db_env["LNB_FIXTURE_DB"] = str(db_path)
    db_env["LNB_DB_ROWS_OUT"] = str(db_out)
    db_env["LNB_DB_MODE"] = mode
    subprocess.run(
        ["pnpm", "exec", "jest", "--config", str(MEASURE_DIR / "jest.measure.config.js")],
        cwd=str(REPO_ROOT),
        check=True,
        env=db_env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return ts_out, db_out


def _run_cmd(args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, str(RUNNER), *args], capture_output=True, text=True)


def main() -> int:
    rows = [json.loads(l) for l in (BASELINE_DIR / "rows.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    recorded = [r for r in rows if r["status"] == "recorded"]

    with tempfile.TemporaryDirectory(prefix="lnb-prove-") as tmp:
        root = Path(tmp)

        ts_clean, db_clean = _run_live_recorders(root, "clean")

        # Control: clean adapter must pass all recorded rows through --play-cmd
        ctrl = root / "adapter_clean.py"
        _write_adapter_script(ctrl, "clean", ts_clean, db_clean)
        rc = _run_cmd(["--play-cmd", f"{sys.executable} {ctrl}"])
        if rc.returncode != 0:
            print("CONTROL FAILED unexpectedly:\n", rc.stdout, rc.stderr)
            return 1
        print(f"CONTROL PASSED (clean --play-cmd matched all {len(recorded)} recorded rows via live TS + Jest DB recorders without expected leaked).")

        # Break 1: LIB-12 via Jest DB harness omitting OR isLocal = 1
        _, db_b1 = _run_live_recorders(root, "break_lib12")
        b1 = root / "adapter_b1.py"
        _write_adapter_script(b1, "break_lib12", ts_clean, db_b1)
        r1 = _run_cmd(["--play-cmd", f"{sys.executable} {b1}", "--part", "library"])
        assert r1.returncode != 0 and "row[LIB-12]" in r1.stdout, f"Break 1 not caught:\n{r1.stdout}"
        print("BREAK 1 CAUGHT (row[LIB-12] reported via Jest DB harness without isLocal = 1).")

        # Break 2: DAT-08 drops update_novel_stats_on_update trigger
        b2 = root / "adapter_b2.py"
        _write_adapter_script(b2, "break_dat08", ts_clean, db_clean)
        r2 = _run_cmd(["--play-cmd", f"{sys.executable} {b2}", "--part", "data"])
        assert r2.returncode != 0 and "row[DAT-08]" in r2.stdout, f"Break 2 not caught:\n{r2.stdout}"
        print("BREAK 2 CAUGHT (row[DAT-08] reported via --play-cmd with dropped trigger).")

        # Break 3: LIB-02 via Jest DB harness omitting empty-Default hiding rule
        _, db_b3 = _run_live_recorders(root, "break_lib02")
        b3 = root / "adapter_b3.py"
        _write_adapter_script(b3, "break_lib02", ts_clean, db_b3)
        r3 = _run_cmd(["--play-cmd", f"{sys.executable} {b3}", "--part", "library"])
        assert r3.returncode != 0 and "row[LIB-02]" in r3.stdout, f"Break 3 not caught:\n{r3.stdout}"
        print("BREAK 3 CAUGHT (row[LIB-02] reported via Jest DB harness without hiding empty Default).")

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

        # 0 recorded rows selected (--part foundation) must fail instead of 0/0 PASS
        r5 = _run_cmd(["--target-rows", str(tr), "--part", "foundation"])
        assert r5.returncode != 0 and "0 recorded rows selected" in r5.stdout, f"0/0 part passed:\n{r5.stdout}"
        print("ZERO-ROWS CHECK CAUGHT (--part foundation fails instead of 0/0 PASS).")

        # Orphan --sql-target without --trial-kit must fail
        r6 = _run_cmd(["--sql-target", str(tr)])
        assert r6.returncode != 0 and "--sql-target requires --trial-kit" in r6.stdout, f"Orphan --sql-target ignored:\n{r6.stdout}"
        print("ORPHAN-FLAG CHECK CAUGHT (--sql-target without --trial-kit fails).")

    print("\nPROVE RUNNER: ALL 3 BREAKS + MISSING-ROW + ZERO-ROWS + ORPHAN-FLAG PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
