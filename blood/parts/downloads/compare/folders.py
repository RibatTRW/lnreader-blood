#!/usr/bin/env python3
"""Compare every file and directory in two saved-chapter trees without printing their contents."""

import argparse
import json
from pathlib import Path


CHUNK = 64 * 1024


def entries(root):
    if not root.is_dir():
        raise ValueError(f"Not a directory: {root}")
    files, directories = set(), set()
    for item in root.rglob("*"):
        if item.is_symlink():
            raise ValueError(f"Symbolic link in comparison: {item}")
        name = item.relative_to(root).as_posix()
        if item.is_dir():
            directories.add(name)
        elif item.is_file():
            files.add(name)
        else:
            raise ValueError(f"Not an ordinary file or directory: {item}")
    return files, directories


def compare_file(left, right, name):
    differing, first, offset, left_size, right_size = 0, None, 0, 0, 0
    with (left / name).open("rb") as a, (right / name).open("rb") as b:
        while True:
            x, y = a.read(CHUNK), b.read(CHUNK)
            if not x and not y:
                break
            left_size += len(x)
            right_size += len(y)
            common = min(len(x), len(y))
            if x == y:
                offset += len(x)
                continue
            for i in range(common):
                if x[i] != y[i]:
                    differing += 1
                    if first is None:
                        first = offset + i
            if len(x) != len(y):
                differing += abs(len(x) - len(y))
                if first is None:
                    first = offset + common
            offset += max(len(x), len(y))
    return {"path": name, "left_bytes": left_size, "right_bytes": right_size, "different_bytes": differing, "first_difference": first}


def compare(left, right):
    left_files, left_dirs = entries(left)
    right_files, right_dirs = entries(right)
    result = {
        "only_left": sorted(left_files - right_files),
        "only_right": sorted(right_files - left_files),
        "only_left_dirs": sorted(left_dirs - right_dirs),
        "only_right_dirs": sorted(right_dirs - left_dirs),
        "files": [compare_file(left, right, name) for name in sorted(left_files & right_files)],
    }
    result["equal"] = not any(result[k] for k in ("only_left", "only_right", "only_left_dirs", "only_right_dirs")) and all(not f["different_bytes"] for f in result["files"])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("target", type=Path)
    args = parser.parse_args()
    result = compare(args.reference, args.target)
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0 if result["equal"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
