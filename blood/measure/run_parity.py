#!/usr/bin/env python3
"""Full-diff parity runner for LNReader Blood vs baseline LNReader 40443a6c.

Compares baseline and target results keyed by row id from baseline/rows.jsonl.
Zero silent fallbacks: any missing expected or requested input, 0 recorded rows
selected, missing target row, mismatched play-cmd id, SQL difference, plugin
recording difference, or screenshot pixel difference fails non-zero with full
expected-vs-actual diffs.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_fixture import build_fixture
from diff_utils import diff_json, diff_png
from plugin_replay import compare_plugin_archive_with_dir, compare_synthetic_plugin
from record_baseline import (
    load_full_i18n_strings,
    load_part_recordings,
    load_settings_defaults,
    record_fixture_queries,
    record_i18n_strings,
)
from sqllog_replay import (
    compare_sqllog,
    load_sqllog_entries,
    replay_reference_sqlite,
)

MEASURE_DIR = Path(__file__).resolve().parent
BASELINE_DIR = MEASURE_DIR / "baseline"
SYNTHETIC_PLUGIN = MEASURE_DIR / "fixtures" / "synthetic_plugin.json"


def _load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _load_jsonl(path: Path) -> list[dict[str, Any]]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def _print_diffs(section: str, diffs: list[str]) -> None:
    print(f"FAIL [{section}]: {len(diffs)} difference(s)")
    for d in diffs:
        print(f"  DIFF: {d}")


def _play_row_with_cmd(cmd: str, row: dict[str, Any]) -> tuple[Any, str | None]:
    """Send row metadata WITHOUT expected answer, and require matching id in reply."""
    prompt_row = {k: v for k, v in row.items() if k != "expected"}
    proc = subprocess.run(
        cmd,
        shell=True,
        input=json.dumps(prompt_row, ensure_ascii=False),
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        return None, f"play-cmd exited {proc.returncode}: {proc.stderr.strip()}"
    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        return None, f"play-cmd returned invalid JSON: {exc}"
    if payload.get("id") != row["id"]:
        return None, f"play-cmd returned wrong id {payload.get('id')!r} (expected {row['id']!r})"
    if "actual" not in payload:
        return None, "play-cmd JSON missing 'actual' field"
    return payload["actual"], None


def run_parity(
    target_dir: Path | None = None,
    target_rows_path: Path | None = None,
    play_cmd: str | None = None,
    self_check: bool = False,
    part_filter: str | None = None,
    trial_kit: Path | None = None,
    sql_target_jsonl: Path | None = None,
    plugin_recordings: Path | None = None,
    plugin_target_dir: Path | None = None,
    screenshots_baseline: Path | None = None,
    screenshots_target: Path | None = None,
    allow_known_sql_diffs: bool = False,
    max_diffs: int = 50,
) -> int:
    manifest = _load_json(BASELINE_DIR / "manifest.json")
    all_rows = _load_jsonl(BASELINE_DIR / "rows.jsonl")
    known_ids = {r["id"] for r in all_rows}
    reserved_ids = {r["id"] for r in all_rows if r.get("status") == "recorded"}
    part_overrides = load_part_recordings(known_ids, reserved_ids)
    if part_overrides:
        for r in all_rows:
            if r["id"] in part_overrides:
                r["status"] = "recorded"
                r["expected"] = part_overrides[r["id"]]
                r.pop("reason", None)
    if part_filter:
        selected_rows = [r for r in all_rows if r.get("part") == part_filter]
        if not selected_rows:
            print(f"FAIL [rows]: no rows found for part={part_filter!r}")
            return 1
    else:
        selected_rows = all_rows

    recorded_rows = [r for r in selected_rows if r.get("status") == "recorded"]
    unrecorded_rows = [r for r in selected_rows if r.get("status") != "recorded"]
    print(
        f"Loaded baseline {manifest['baseline_commit']}: {len(selected_rows)} row(s) selected "
        f"({len(recorded_rows)} recorded, {len(unrecorded_rows)} unrecorded)."
    )

    failures = 0

    # Refuse orphan target-only flags so nothing requested is silently ignored.
    if sql_target_jsonl is not None and trial_kit is None:
        failures += 1
        print("FAIL [sqllog_13217]: --sql-target requires --trial-kit.")
    if plugin_target_dir is not None and plugin_recordings is None:
        failures += 1
        print("FAIL [plugin_recordings]: --plugin-target-dir requires --plugin-recordings.")

    # 1. Per-row comparison keyed by row id
    if target_rows_path is not None or play_cmd is not None:
        if not recorded_rows:
            failures += 1
            print(f"FAIL [rows]: 0 recorded rows selected for part={part_filter!r}; nothing compared.")
        else:
            target_by_id: dict[str, Any] = {}
            if target_rows_path is not None:
                if not target_rows_path.is_file():
                    print(f"FAIL [target_rows]: missing file {target_rows_path}")
                    return 1
                for entry in _load_jsonl(target_rows_path):
                    if "id" not in entry:
                        print(f"FAIL [target_rows]: entry missing 'id': {entry!r}")
                        return 1
                    target_by_id[entry["id"]] = entry.get("actual")

            row_diffs: list[str] = []
            matched_rows = 0
            for row in recorded_rows:
                rid = row["id"]
                if play_cmd is not None:
                    actual, err = _play_row_with_cmd(play_cmd, row)
                    if err is not None:
                        row_diffs.append(f"row[{rid}]: {err}")
                        continue
                else:
                    if rid not in target_by_id:
                        row_diffs.append(f"row[{rid}]: missing target result")
                        continue
                    actual = target_by_id[rid]
                d = diff_json(row["expected"], actual, path=f"row[{rid}]", max_diffs=max_diffs - len(row_diffs))
                if d:
                    row_diffs.extend(d)
                else:
                    matched_rows += 1
            if row_diffs:
                failures += 1
                _print_diffs("rows", row_diffs[:max_diffs])
            else:
                print(f"PASS [rows]: {matched_rows}/{len(recorded_rows)} recorded rows matched in full.")

    # 2. Directory-based comparison
    if self_check or target_dir is not None:
        if self_check and target_dir is None:
            with tempfile.TemporaryDirectory(prefix="lnb-selfcheck-") as tmp:
                fix_dir = Path(tmp)
                build_fixture(fix_dir, write_all_html=False)
                act_queries = record_fixture_queries(fix_dir / "lnreader.db")
                act_settings = load_settings_defaults()
                act_i18n_hashes = record_i18n_strings()
            q_diffs = diff_json(_load_json(BASELINE_DIR / "fixture_queries.json"), act_queries, path="fixture_queries", max_diffs=max_diffs)
            if q_diffs:
                failures += 1
                _print_diffs("fixture_queries", q_diffs)
            else:
                print("PASS [fixture_queries]: freshly rebuilt fixture DB matches recorded baseline queries.")

            s_diffs = diff_json(_load_json(BASELINE_DIR / "settings_baseline.json"), act_settings, path="settings", max_diffs=max_diffs)
            if s_diffs:
                failures += 1
                _print_diffs("settings", s_diffs)
            else:
                print("PASS [settings]: fixtures/settings.json matches settings_baseline.json (format/consistency check only).")

            i_diffs = diff_json(
                _load_json(BASELINE_DIR / "i18n_baseline.json"),
                act_i18n_hashes,
                path="i18n_baseline",
                max_diffs=max_diffs,
            )
            if i_diffs:
                failures += 1
                _print_diffs("i18n", i_diffs)
            else:
                print(f"PASS [i18n]: all {len(act_i18n_hashes)} repository language files match recorded i18n_baseline.json hashes.")
        else:
            assert target_dir is not None
            if not target_dir.is_dir():
                print(f"FAIL [target]: missing directory {target_dir}")
                return 1
            required_files = [
                ("fixture_queries.json", target_dir / "fixture_queries.json"),
                ("settings_baseline.json", target_dir / "settings_baseline.json"),
                ("i18n_full.json", target_dir / "i18n_full.json"),
                ("synthetic_plugin.json", target_dir / "synthetic_plugin.json"),
            ]
            for label, path in required_files:
                if not path.is_file():
                    failures += 1
                    print(f"FAIL [{label}]: missing required target file {path}")
            if failures:
                print(f"PARITY RESULT: FAILED ({failures} failing section(s)).")
                return 1
            for label, exp_path, act_path in [
                ("fixture_queries", BASELINE_DIR / "fixture_queries.json", target_dir / "fixture_queries.json"),
                ("settings", BASELINE_DIR / "settings_baseline.json", target_dir / "settings_baseline.json"),
            ]:
                d = diff_json(_load_json(exp_path), _load_json(act_path), path=label, max_diffs=max_diffs)
                if d:
                    failures += 1
                    _print_diffs(label, d)
                else:
                    print(f"PASS [{label}]: exact full match.")
            i18n_full_target = target_dir / "i18n_full.json"
            if not i18n_full_target.is_file():
                failures += 1
                print(f"FAIL [i18n]: missing required full translation file {i18n_full_target}")
            else:
                repo_hash_diffs = diff_json(
                    _load_json(BASELINE_DIR / "i18n_baseline.json"),
                    record_i18n_strings(),
                    path="i18n_baseline",
                    max_diffs=max_diffs,
                )
                i_diffs = diff_json(
                    load_full_i18n_strings(),
                    _load_json(i18n_full_target),
                    path="i18n",
                    max_diffs=max_diffs,
                )
                if repo_hash_diffs:
                    failures += 1
                    _print_diffs("i18n_baseline", repo_hash_diffs)
                if i_diffs:
                    failures += 1
                    _print_diffs("i18n", i_diffs)
                if not repo_hash_diffs and not i_diffs:
                    print("PASS [i18n]: exact full key-by-key match against verified baseline language files.")
            p_diffs = compare_synthetic_plugin(SYNTHETIC_PLUGIN, target_dir / "synthetic_plugin.json")
            if p_diffs:
                failures += 1
                _print_diffs("synthetic_plugin", p_diffs)
            else:
                print("PASS [synthetic_plugin]: exact full match.")

    # 3. External plugin recordings archive (full content comparison, never counts only)
    if plugin_recordings is not None:
        if not plugin_recordings.is_file():
            failures += 1
            print(f"FAIL [plugin_recordings]: missing archive {plugin_recordings}")
        elif plugin_target_dir is None:
            failures += 1
            print("FAIL [plugin_recordings]: --plugin-target-dir is required to compare recorded plugin calls in full.")
        else:
            pr_diffs = compare_plugin_archive_with_dir(plugin_recordings, plugin_target_dir, max_diffs=max_diffs)
            if pr_diffs:
                failures += 1
                _print_diffs("plugin_recordings", pr_diffs)
            else:
                print("PASS [plugin_recordings]: every recorded plugin JSON matched in full.")

    # 4. Screenshots (PNG pixel diff)
    if screenshots_baseline is not None or screenshots_target is not None:
        if not (screenshots_baseline and screenshots_baseline.is_dir()):
            failures += 1
            print(f"FAIL [screenshots]: baseline directory missing: {screenshots_baseline}")
        elif not (screenshots_target and screenshots_target.is_dir()):
            failures += 1
            print(f"FAIL [screenshots]: target directory missing: {screenshots_target}")
        else:
            base_pngs = sorted(screenshots_baseline.glob("*.png"))
            if not base_pngs:
                failures += 1
                print(f"FAIL [screenshots]: baseline directory contains no PNG files: {screenshots_baseline}")
            else:
                for sp in base_pngs:
                    tp = screenshots_target / sp.name
                    sd = diff_png(sp, tp, label=f"screenshot/{sp.name}")
                    if sd:
                        failures += 1
                        _print_diffs(f"screenshot/{sp.name}", sd)
                    else:
                        print(f"PASS [screenshot/{sp.name}]: exact pixel match.")

    # 5. 13,217 recorded SQL statements replay
    if trial_kit is not None:
        if not trial_kit.exists():
            failures += 1
            print(f"FAIL [sqllog_13217]: missing trial-kit path {trial_kit}")
        elif sql_target_jsonl is None and not self_check:
            failures += 1
            print("FAIL [sqllog_13217]: --sql-target is required when --trial-kit is passed outside --self-check.")
        else:
            entries = load_sqllog_entries(trial_kit)
            if sql_target_jsonl is not None:
                if not sql_target_jsonl.is_file():
                    failures += 1
                    print(f"FAIL [sqllog_13217]: missing --sql-target file {sql_target_jsonl}")
                else:
                    sql_target = _load_jsonl(sql_target_jsonl)
                    exact, masked, sql_diffs = compare_sqllog(
                        entries,
                        sql_target,
                        max_diffs=max_diffs,
                        allow_known_clock_and_type_diffs=allow_known_sql_diffs,
                    )
                    if sql_diffs:
                        failures += 1
                        _print_diffs(f"sqllog_13217 (exact={exact} masked={masked} total={len(entries)})", sql_diffs)
                    else:
                        print(f"PASS [sqllog_13217]: exact={exact} masked={masked} total={len(entries)}.")
            else:
                sql_ref = replay_reference_sqlite(entries)
                exact, masked, sql_diffs = compare_sqllog(
                    entries,
                    sql_ref,
                    max_diffs=max_diffs,
                    allow_known_clock_and_type_diffs=allow_known_sql_diffs,
                )
                if sql_diffs:
                    failures += 1
                    _print_diffs(f"sqllog_13217 (exact={exact} masked={masked} total={len(entries)})", sql_diffs)
                else:
                    print(f"PASS [sqllog_13217]: exact={exact} masked={masked} total={len(entries)}.")

    if failures:
        print(f"PARITY RESULT: FAILED ({failures} failing section(s)).")
        return 1
    print("PARITY RESULT: PASSED.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Run full-diff parity checks against LNReader 40443a6c baseline.")
    parser.add_argument("--self-check", action="store_true", help="Check freshly rebuilt fixture DB, settings consistency, and i18n strings.")
    parser.add_argument("--target", help="Target directory containing fixture_queries.json, settings_baseline.json, i18n_full.json, and synthetic_plugin.json.")
    parser.add_argument("--target-rows", help="Target JSONL with per-row results keyed by id ({id, actual}).")
    parser.add_argument("--play-cmd", help="Command executed once per recorded row; receives row JSON (without expected) on stdin and prints {id, actual}.")
    parser.add_argument("--part", help="Optional part name filter for row checks.")
    parser.add_argument("--trial-kit", help="Path to trial-kit.tar.zst or unpacked dir for 13,217 SQL replay.")
    parser.add_argument("--sql-target", help="Path to target SQL replay JSONL.")
    parser.add_argument("--allow-known-sql-diffs", action="store_true", help="Excuse only the 14 explicitly named wall-clock and JS float-text binding statement indices.")
    parser.add_argument("--plugin-recordings", help="Path to external plugin-recordings.tar.zst.")
    parser.add_argument("--plugin-target-dir", help="Directory of target plugin JSON outputs compared in full against --plugin-recordings.")
    parser.add_argument("--screenshots-baseline", help="Directory of baseline PNG screenshots.")
    parser.add_argument("--screenshots-target", help="Directory of target PNG screenshots.")
    parser.add_argument("--max-diffs", type=int, default=30)
    args = parser.parse_args()

    if not any([
        args.self_check,
        args.target,
        args.target_rows,
        args.play_cmd,
        args.plugin_recordings,
        args.plugin_target_dir,
        args.trial_kit,
        args.sql_target,
        args.screenshots_baseline,
        args.screenshots_target,
    ]):
        parser.error("pass at least one check flag")

    return run_parity(
        target_dir=Path(args.target) if args.target else None,
        target_rows_path=Path(args.target_rows) if args.target_rows else None,
        play_cmd=args.play_cmd,
        self_check=args.self_check,
        part_filter=args.part,
        trial_kit=Path(args.trial_kit) if args.trial_kit else None,
        sql_target_jsonl=Path(args.sql_target) if args.sql_target else None,
        plugin_recordings=Path(args.plugin_recordings) if args.plugin_recordings else None,
        plugin_target_dir=Path(args.plugin_target_dir) if args.plugin_target_dir else None,
        screenshots_baseline=Path(args.screenshots_baseline) if args.screenshots_baseline else None,
        screenshots_target=Path(args.screenshots_target) if args.screenshots_target else None,
        allow_known_sql_diffs=args.allow_known_sql_diffs,
        max_diffs=args.max_diffs,
    )


if __name__ == "__main__":
    raise SystemExit(main())
