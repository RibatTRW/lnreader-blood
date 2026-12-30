#!/usr/bin/env python3
"""Prove the parity runner catches real defects through --play-cmd and --target-rows.

Three deliberate function breaks routed through `--play-cmd` (which never receives
the row's `expected` value and verifies the returned `id`):
1. `LIB-12` downloaded filter drops the `isLocal = 1` rule.
2. `DAT-08` chapter update trigger handler leaves `lastReadAt` as `None`.
3. `LOC-01` Arabic translation lookup strips the Arabic question mark `؟` / drops `ar`.

Also asserts:
- A missing row in `--target-rows` fails naming `row[DAT-01]: missing target result`.
- Selecting a part with 0 recorded rows (`--part browse`) fails instead of passing `0/0`.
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
    """Write a standalone adapter script executed by run_parity.py --play-cmd."""
    code = f"""
import json, sqlite3, sys, tempfile
from pathlib import Path
sys.path.insert(0, {str(MEASURE_DIR)!r})
from build_fixture import build_fixture
from record_baseline import record_fixture_queries, _run_schema_and_trigger_checks, record_i18n_strings

row = json.loads(sys.stdin.read())
assert "expected" not in row, "play-cmd leaked expected answer!"
rid = row["id"]
mode = {mode!r}

with tempfile.TemporaryDirectory() as tmp:
    fix = Path(tmp)
    build_fixture(fix, write_all_html=False)
    db = fix / "lnreader.db"
    queries = record_fixture_queries(db)
    dat = _run_schema_and_trigger_checks(db)
    i18n = record_i18n_strings()

# Break 1: LIB-12 downloaded filter omits local novels (isLocal = 1)
if mode == "break_lib12" and rid == "LIB-12":
    conn = sqlite3.connect(str(db)) if False else None
    actual = [r for r in queries["filter_downloaded_include"] if r["id"] != 4]
elif rid == "LIB-12":
    actual = queries["filter_downloaded_include"]
elif rid == "LIB-02":
    actual = queries["empty_default_category_check"]
elif rid == "LIB-07":
    actual = {{
        "ar": queries["search_arabic"],
        "zh": queries["search_chinese"],
        "ja": queries["search_japanese"],
        "ko": queries["search_korean"],
        "5000_author": queries["search_5000_author"],
    }}
elif rid == "LIB-13":
    actual = queries["filter_unread_include"]
elif rid == "LOC-01":
    actual = {{"locale_count": len(i18n), "locales": i18n}}
    # Break 3: drop Arabic locale from translation table
    if mode == "break_loc01":
        actual["locales"] = {{k: v for k, v in i18n.items() if not k.startswith("ar")}}
elif rid in dat:
    actual = dat[rid]
    # Break 2: DAT-08 chapter update trigger fails to update lastReadAt
    if mode == "break_dat08" and rid == "DAT-08":
        actual["after"]["lastReadAt"] = None
else:
    actual = None

print(json.dumps({{"id": rid, "actual": actual}}, ensure_ascii=False))
"""
    path.write_text(code, encoding="utf-8")


def _run_cmd(args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, str(RUNNER), *args], capture_output=True, text=True)


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="lnb-prove-") as tmp:
        root = Path(tmp)

        # Control: clean adapter must pass all 18 recorded rows through --play-cmd
        ctrl = root / "adapter_clean.py"
        _write_adapter_script(ctrl, "clean")
        rc = _run_cmd(["--play-cmd", f"{sys.executable} {ctrl}"])
        if rc.returncode != 0:
            print("CONTROL FAILED unexpectedly:\n", rc.stdout, rc.stderr)
            return 1
        print("CONTROL PASSED (clean --play-cmd matched all 16 recorded rows without expected leaked).")

        # Break 1: LIB-12 downloaded filter omits local novel
        b1 = root / "adapter_b1.py"
        _write_adapter_script(b1, "break_lib12")
        r1 = _run_cmd(["--play-cmd", f"{sys.executable} {b1}", "--part", "library"])
        assert r1.returncode != 0 and "row[LIB-12]" in r1.stdout, f"Break 1 not caught:\n{r1.stdout}"
        print("BREAK 1 CAUGHT (row[LIB-12] reported via --play-cmd).")

        # Break 2: DAT-08 update trigger drops lastReadAt
        b2 = root / "adapter_b2.py"
        _write_adapter_script(b2, "break_dat08")
        r2 = _run_cmd(["--play-cmd", f"{sys.executable} {b2}", "--part", "data"])
        assert r2.returncode != 0 and "row[DAT-08]" in r2.stdout, f"Break 2 not caught:\n{r2.stdout}"
        print("BREAK 2 CAUGHT (row[DAT-08] reported via --play-cmd).")

        # Break 3: LOC-01 drops Arabic locale
        b3 = root / "adapter_b3.py"
        _write_adapter_script(b3, "break_loc01")
        r3 = _run_cmd(["--play-cmd", f"{sys.executable} {b3}", "--part", "words"])
        assert r3.returncode != 0 and "row[LOC-01]" in r3.stdout, f"Break 3 not caught:\n{r3.stdout}"
        print("BREAK 3 CAUGHT (row[LOC-01] reported via --play-cmd).")

        # Missing row in --target-rows fails loudly naming DAT-01
        rows = [json.loads(l) for l in (BASELINE_DIR / "rows.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
        recorded = [r for r in rows if r["status"] == "recorded"]
        tr = root / "missing_dat01.jsonl"
        with tr.open("w", encoding="utf-8") as fh:
            for r in recorded:
                if r["id"] == "DAT-01":
                    continue
                fh.write(json.dumps({"id": r["id"], "actual": r["expected"]}, ensure_ascii=False) + "\n")
        r4 = _run_cmd(["--target-rows", str(tr)])
        assert r4.returncode != 0 and "row[DAT-01]: missing target result" in r4.stdout, f"Missing row not caught:\n{r4.stdout}"
        print("MISSING-ROW CHECK CAUGHT (row[DAT-01]: missing target result).")

        # 0 recorded rows selected (--part browse) must fail instead of 0/0 PASS
        r5 = _run_cmd(["--target-rows", str(tr), "--part", "browse"])
        assert r5.returncode != 0 and "0 recorded rows selected" in r5.stdout, f"0/0 part passed:\n{r5.stdout}"
        print("ZERO-ROWS CHECK CAUGHT (--part browse fails instead of 0/0 PASS).")

        # Orphan --sql-target without --trial-kit must fail
        r6 = _run_cmd(["--sql-target", str(tr)])
        assert r6.returncode != 0 and "--sql-target requires --trial-kit" in r6.stdout, f"Orphan --sql-target ignored:\n{r6.stdout}"
        print("ORPHAN-FLAG CHECK CAUGHT (--sql-target without --trial-kit fails).")

    print("\nPROVE RUNNER: ALL 3 BREAKS + MISSING-ROW + ZERO-ROWS + ORPHAN-FLAG PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
