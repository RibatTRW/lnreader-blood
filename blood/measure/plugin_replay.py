#!/usr/bin/env python3
"""Compare plugin call results against external recordings or the synthetic shape fixture.

External plugin recordings (plugin-recordings.tar.zst) contain live site text and
are NEVER committed to this repository. This module accepts them via --archive and
compares every recorded plugin call JSON in full (never counts only).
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
from diff_utils import diff_json


def load_plugin_payload(path: Path) -> dict[str, Any]:
    """Load one plugin call JSON payload from disk."""
    return json.loads(path.read_text(encoding="utf-8"))


def compare_plugin_dirs(expected_dir: Path, actual_dir: Path, max_diffs: int = 50) -> list[str]:
    """Compare full JSON plugin call recordings between two directories."""
    if not expected_dir.is_dir():
        return [f"plugin expected directory missing: {expected_dir}"]
    if not actual_dir.is_dir():
        return [f"plugin target directory missing: {actual_dir}"]
    exp_files = sorted(p.relative_to(expected_dir).as_posix() for p in expected_dir.rglob("*.json"))
    act_files = sorted(p.relative_to(actual_dir).as_posix() for p in actual_dir.rglob("*.json"))
    if not exp_files:
        return [f"plugin expected directory contains no JSON files: {expected_dir}"]
    diffs: list[str] = []
    for name in sorted(set(exp_files) | set(act_files)):
        if len(diffs) >= max_diffs:
            break
        ep = expected_dir / name
        ap = actual_dir / name
        if not ep.exists():
            diffs.append(f"plugin/{name}: unexpected file in target")
            continue
        if not ap.exists():
            diffs.append(f"plugin/{name}: missing file in target")
            continue
        exp_data = load_plugin_payload(ep)
        act_data = load_plugin_payload(ap)
        diffs.extend(diff_json(exp_data, act_data, path=f"plugin/{name}", max_diffs=max_diffs - len(diffs)))
    return diffs


def compare_plugin_archive_with_dir(archive_path: Path, target_dir: Path, max_diffs: int = 50) -> list[str]:
    """Unpack external plugin-recordings.tar.zst and compare every file in full."""
    if not archive_path.is_file():
        return [f"plugin archive missing: {archive_path}"]
    if not target_dir.is_dir():
        return [f"plugin target directory missing: {target_dir}"]
    with tempfile.TemporaryDirectory(prefix="lnb-plugins-") as tmp:
        subprocess.run(
            ["tar", "--use-compress-program=zstd", "-xf", str(archive_path), "-C", tmp],
            check=True,
        )
        exp_root = Path(tmp) / "jsrun" / "rec"
        if not exp_root.is_dir():
            exp_root = Path(tmp)
        return compare_plugin_dirs(exp_root, target_dir, max_diffs=max_diffs)


def compare_synthetic_plugin(expected_file: Path, actual_file: Path) -> list[str]:
    if not expected_file.is_file():
        return [f"synthetic plugin expected file missing: {expected_file}"]
    if not actual_file.is_file():
        return [f"synthetic plugin target file missing: {actual_file}"]
    return diff_json(load_plugin_payload(expected_file), load_plugin_payload(actual_file), path="synthetic_plugin")


def main() -> int:
    parser = argparse.ArgumentParser(description="Plugin recording comparator (full JSON diff).")
    parser.add_argument("--archive", help="External plugin-recordings.tar.zst path (not committed).")
    parser.add_argument("--target-dir", help="Directory of target plugin JSON outputs to compare.")
    parser.add_argument(
        "--synthetic",
        default=str(Path(__file__).resolve().parent / "fixtures" / "synthetic_plugin.json"),
        help="Synthetic plugin fixture path.",
    )
    parser.add_argument("--target-synthetic", help="Target synthetic plugin output JSON.")
    args = parser.parse_args()

    if args.archive:
        if not args.target_dir:
            print("ERROR: --archive requires --target-dir to compare every recorded plugin call in full.")
            return 2
        diffs = compare_plugin_archive_with_dir(Path(args.archive), Path(args.target_dir))
        if diffs:
            for d in diffs:
                print("DIFF:", d)
            return 1
        print("Plugin archive full comparison passed.")
        return 0

    if not args.target_synthetic:
        print("ERROR: pass --target-synthetic <file> or --archive <tar.zst> --target-dir <dir>.")
        return 2
    diffs = compare_synthetic_plugin(Path(args.synthetic), Path(args.target_synthetic))
    if diffs:
        for d in diffs:
            print("DIFF:", d)
        return 1
    print("Synthetic plugin shape comparison passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
