#!/usr/bin/env python3
"""Prove the parity runner catches defects by breaking THREE real producer functions.

1. Breaks `record_baseline.record_fixture_queries` (reverses 5,000-chapter novel ordering).
2. Breaks `record_baseline.load_settings_defaults` (drops `AMOLED_BLACK: false` and `APP_THEME_ID: 100` / falsy values).
3. Breaks `plugin_replay.load_plugin_payload` (strips Arabic question mark `؟` in parseChapter).

Also verifies:
- `run_parity.py --target-rows` fails on a missing row and prints full diff on a differing row.
- `run_parity.py` fails on a missing required input file instead of silently passing.
"""

from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import plugin_replay
import record_baseline
import run_parity
from build_fixture import build_fixture

MEASURE_DIR = Path(__file__).resolve().parent
BASELINE_DIR = MEASURE_DIR / "baseline"
SYNTHETIC_PLUGIN = MEASURE_DIR / "fixtures" / "synthetic_plugin.json"


def _write_clean_target(dst: Path, fix_db: Path) -> None:
    dst.mkdir(parents=True, exist_ok=True)
    (dst / "fixture_queries.json").write_text(
        json.dumps(record_baseline.record_fixture_queries(fix_db), ensure_ascii=False),
        encoding="utf-8",
    )
    (dst / "settings_baseline.json").write_text(
        json.dumps(record_baseline.load_settings_defaults(), ensure_ascii=False),
        encoding="utf-8",
    )
    (dst / "i18n_baseline.json").write_text(
        json.dumps(record_baseline.record_i18n_strings(), ensure_ascii=False),
        encoding="utf-8",
    )
    (dst / "synthetic_plugin.json").write_text(
        json.dumps(plugin_replay.load_plugin_payload(SYNTHETIC_PLUGIN), ensure_ascii=False),
        encoding="utf-8",
    )


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="lnb-prove-") as tmp:
        root = Path(tmp)
        fix_dir = root / "fixture"
        build_fixture(fix_dir, write_all_html=False)
        fix_db = fix_dir / "lnreader.db"

        # Control: clean target built by the real producer functions must pass
        ctrl = root / "control"
        _write_clean_target(ctrl, fix_db)
        assert run_parity.run_parity(target_dir=ctrl) == 0, "Control run failed unexpectedly!"
        print("CONTROL PASSED (unbroken producer functions match baseline).\n")

        # Break 1: patch real record_fixture_queries function to reverse 5,000-chapter order
        orig_queries = record_baseline.record_fixture_queries

        def broken_queries(db_path: Path):
            data = orig_queries(db_path)
            data["novel_5000_first_5"] = list(reversed(data["novel_5000_first_5"]))
            return data

        b1 = root / "break1_queries_fn"
        with mock.patch.object(record_baseline, "record_fixture_queries", broken_queries):
            _write_clean_target(b1, fix_db)
        rc1 = run_parity.run_parity(target_dir=b1)
        assert rc1 != 0, "Break 1 (broken record_fixture_queries) was NOT caught!"
        print("BREAK 1 CAUGHT (record_fixture_queries reversed chapter order).\n")

        # Break 2: patch real load_settings_defaults function to drop falsy keys
        orig_settings = record_baseline.load_settings_defaults

        def broken_settings():
            data = orig_settings()
            data.pop("AMOLED_BLACK", None)
            data["APP_SETTINGS"].pop("appLockDelayMs", None)
            return data

        b2 = root / "break2_settings_fn"
        with mock.patch.object(record_baseline, "load_settings_defaults", broken_settings):
            _write_clean_target(b2, fix_db)
        rc2 = run_parity.run_parity(target_dir=b2)
        assert rc2 != 0, "Break 2 (broken load_settings_defaults) was NOT caught!"
        print("BREAK 2 CAUGHT (load_settings_defaults dropped false boolean and zero number).\n")

        # Break 3: patch real load_plugin_payload function to strip Arabic question mark `؟`
        orig_plugin = plugin_replay.load_plugin_payload

        def broken_plugin(path: Path):
            data = orig_plugin(path)
            if "calls" in data and "parseChapter" in data["calls"]:
                data["calls"]["parseChapter"] = data["calls"]["parseChapter"].replace("؟", "")
            return data

        b3 = root / "break3_plugin_fn"
        with mock.patch.object(plugin_replay, "load_plugin_payload", broken_plugin):
            _write_clean_target(b3, fix_db)
        rc3 = run_parity.run_parity(target_dir=b3)
        assert rc3 != 0, "Break 3 (broken load_plugin_payload) was NOT caught!"
        print("BREAK 3 CAUGHT (load_plugin_payload stripped Arabic question mark).\n")

        # Non-baseline target-rows check: omit one row and mutate another
        rows = [json.loads(l) for l in (BASELINE_DIR / "rows.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
        recorded = [r for r in rows if r["status"] == "recorded"]
        target_rows_file = root / "target_rows.jsonl"
        with target_rows_file.open("w", encoding="utf-8") as fh:
            for idx, r in enumerate(recorded):
                if idx == 0:
                    continue  # omit first recorded row
                actual = r["expected"]
                if r["id"] == "SET-01":
                    actual = dict(actual)
                    actual["showUpdatesTab"] = False
                fh.write(json.dumps({"id": r["id"], "actual": actual}, ensure_ascii=False) + "\n")
        rc4 = run_parity.run_parity(target_rows_path=target_rows_file)
        assert rc4 != 0, "Missing/mutated target row was NOT caught!"
        print("TARGET-ROWS CHECK CAUGHT (missing row + mutated SET-01 value).\n")

        # Missing required input check: target dir missing synthetic_plugin.json must FAIL
        b_missing = root / "missing_plugin"
        _write_clean_target(b_missing, fix_db)
        (b_missing / "synthetic_plugin.json").unlink()
        rc5 = run_parity.run_parity(target_dir=b_missing)
        assert rc5 != 0, "Missing synthetic_plugin.json was NOT caught!"
        print("MISSING-INPUT CHECK CAUGHT (missing synthetic_plugin.json fails instead of falling back).\n")

    print("PROVE RUNNER: ALL 3 BROKEN FUNCTIONS, TARGET-ROWS CHECK, AND MISSING-INPUT CHECK PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
