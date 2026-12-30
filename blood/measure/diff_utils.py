#!/usr/bin/env python3
"""Full-difference comparison helpers (JSON, SQL rows, settings, files, PNG)."""

from __future__ import annotations

import hashlib
import os
import struct
import zlib
from pathlib import Path
from typing import Any


def _norm_num(value: Any) -> Any:
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def diff_json(expected: Any, actual: Any, path: str = "$", max_diffs: int = 50) -> list[str]:
    """Return human-readable full diffs between two JSON-like values."""
    diffs: list[str] = []

    def _walk(exp: Any, act: Any, cur: str) -> None:
        if len(diffs) >= max_diffs:
            return
        exp_n = _norm_num(exp)
        act_n = _norm_num(act)
        if type(exp_n) is bool or type(act_n) is bool:
            if type(exp_n) is not type(act_n) or exp_n != act_n:
                diffs.append(f"{cur}: expected {exp!r} ({type(exp).__name__}), got {act!r} ({type(act).__name__})")
            return
        if isinstance(exp_n, dict) and isinstance(act_n, dict):
            all_keys = sorted(set(exp_n.keys()) | set(act_n.keys()))
            for k in all_keys:
                if len(diffs) >= max_diffs:
                    return
                child = f"{cur}.{k}"
                if k not in act_n:
                    diffs.append(f"{child}: missing key (expected {exp_n[k]!r})")
                elif k not in exp_n:
                    diffs.append(f"{child}: unexpected key (got {act_n[k]!r})")
                else:
                    _walk(exp_n[k], act_n[k], child)
            return
        if isinstance(exp_n, list) and isinstance(act_n, list):
            if len(exp_n) != len(act_n):
                diffs.append(f"{cur}: list length expected {len(exp_n)}, got {len(act_n)}")
            for i in range(max(len(exp_n), len(act_n))):
                if len(diffs) >= max_diffs:
                    return
                if i >= len(act_n):
                    diffs.append(f"{cur}[{i}]: missing element (expected {exp_n[i]!r})")
                elif i >= len(exp_n):
                    diffs.append(f"{cur}[{i}]: unexpected element (got {act_n[i]!r})")
                else:
                    _walk(exp_n[i], act_n[i], f"{cur}[{i}]")
            return
        if exp_n != act_n:
            diffs.append(f"{cur}: expected {exp!r}, got {act!r}")

    _walk(expected, actual, path)
    return diffs


def diff_sql_result(
    expected: dict[str, Any],
    actual: dict[str, Any],
    index: int,
    max_diffs: int = 20,
) -> list[str]:
    """Compare one recorded SQL statement result in full (not counts)."""
    sql_preview = " ".join(str(expected.get("sql", "")).split())[:120]
    prefix = f"sql[{index}] ({sql_preview})"
    diffs: list[str] = []

    if "error" in expected:
        if "error" not in actual:
            diffs.append(f"{prefix}: expected error {expected['error']!r}, got success {actual!r}")
        return diffs

    if "error" in actual:
        diffs.append(f"{prefix}: unexpected error {actual['error']!r} (expected {expected!r})")
        return diffs

    exp_names = expected.get("names")
    act_names = actual.get("names")
    if exp_names is not None or act_names is not None:
        if exp_names != act_names:
            diffs.append(f"{prefix}: column names expected {exp_names!r}, got {act_names!r}")
        exp_rows = expected.get("rows")
        if exp_rows is None and expected.get("objs") is not None and exp_names is not None:
            exp_rows = [[o.get(n) for n in exp_names] for o in expected["objs"]]
        act_rows = actual.get("rows")
        if exp_rows is None:
            exp_rows = []
        if act_rows is None:
            act_rows = []
        if len(exp_rows) != len(act_rows):
            diffs.append(f"{prefix}: row count expected {len(exp_rows)}, got {len(act_rows)}")
        for r_i in range(max(len(exp_rows), len(act_rows))):
            if len(diffs) >= max_diffs:
                break
            if r_i >= len(act_rows):
                diffs.append(f"{prefix}.row[{r_i}]: missing row (expected {exp_rows[r_i]!r})")
            elif r_i >= len(exp_rows):
                diffs.append(f"{prefix}.row[{r_i}]: unexpected row (got {act_rows[r_i]!r})")
            else:
                er = [_norm_num(x) for x in exp_rows[r_i]]
                ar = [_norm_num(x) for x in act_rows[r_i]]
                if er != ar:
                    diffs.append(f"{prefix}.row[{r_i}]: expected {exp_rows[r_i]!r}, got {act_rows[r_i]!r}")
    else:
        exp_changes = expected.get("changes")
        act_changes = actual.get("changes")
        if expected.get("kind") == "run" and exp_changes is not None:
            if act_changes is None:
                diffs.append(f"{prefix}: missing changes (expected {exp_changes!r}, got {actual!r})")
            elif exp_changes != act_changes:
                diffs.append(f"{prefix}: changes expected {exp_changes!r}, got {act_changes!r}")

    return diffs


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def diff_files(expected_path: Path, actual_path: Path, label: str = "file") -> list[str]:
    if not expected_path.exists():
        return [f"{label}: expected file missing: {expected_path}"]
    if not actual_path.exists():
        return [f"{label}: actual file missing: {actual_path}"]
    exp_bytes = expected_path.read_bytes()
    act_bytes = actual_path.read_bytes()
    if exp_bytes == act_bytes:
        return []
    exp_hash = hashlib.sha256(exp_bytes).hexdigest()
    act_hash = hashlib.sha256(act_bytes).hexdigest()
    # Try text line diff when both look like UTF-8
    try:
        exp_lines = exp_bytes.decode("utf-8").splitlines()
        act_lines = act_bytes.decode("utf-8").splitlines()
    except UnicodeDecodeError:
        return [
            f"{label}: binary mismatch expected size={len(exp_bytes)} sha256={exp_hash}, "
            f"actual size={len(act_bytes)} sha256={act_hash}"
        ]
    diffs = [f"{label}: text mismatch sha256 expected={exp_hash} actual={act_hash}"]
    for i in range(max(len(exp_lines), len(act_lines))):
        if len(diffs) >= 25:
            break
        el = exp_lines[i] if i < len(exp_lines) else "<EOF>"
        al = act_lines[i] if i < len(act_lines) else "<EOF>"
        if el != al:
            diffs.append(f"{label}:line {i + 1}: expected {el!r}, got {al!r}")
    return diffs


def _parse_png_rgba(data: bytes) -> tuple[int, int, bytes]:
    """Minimal stdlib PNG decoder for 8-bit RGB/RGBA non-interlaced PNGs."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    pos = 8
    width = height = bit_depth = color_type = 0
    idat = bytearray()
    while pos < len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        chunk = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, comp, filt, inter = struct.unpack(">IIBBBBB", chunk)
            if bit_depth != 8 or comp != 0 or filt != 0 or inter != 0:
                raise ValueError(f"unsupported PNG format: depth={bit_depth} color={color_type} inter={inter}")
        elif ctype == b"IDAT":
            idat.extend(chunk)
        elif ctype == b"IEND":
            break
    raw = zlib.decompress(bytes(idat))
    bpp = 4 if color_type == 6 else 3 if color_type == 2 else 0
    if bpp == 0:
        raise ValueError(f"unsupported PNG color type {color_type}")
    stride = width * bpp
    out = bytearray(width * height * 4)
    prev = bytearray(stride)
    idx = 0
    for y in range(height):
        filt = raw[idx]
        idx += 1
        row = bytearray(raw[idx : idx + stride])
        idx += stride
        if filt == 1:
            for x in range(bpp, stride):
                row[x] = (row[x] + row[x - bpp]) & 0xFF
        elif filt == 2:
            for x in range(stride):
                row[x] = (row[x] + prev[x]) & 0xFF
        elif filt == 3:
            for x in range(stride):
                left = row[x - bpp] if x >= bpp else 0
                row[x] = (row[x] + ((left + prev[x]) >> 1)) & 0xFF
        elif filt == 4:
            for x in range(stride):
                a = row[x - bpp] if x >= bpp else 0
                b = prev[x]
                c = prev[x - bpp] if x >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                row[x] = (row[x] + pr) & 0xFF
        prev = row
        dst = y * width * 4
        if bpp == 4:
            out[dst : dst + width * 4] = row
        else:
            for x in range(width):
                si = x * 3
                di = dst + x * 4
                out[di] = row[si]
                out[di + 1] = row[si + 1]
                out[di + 2] = row[si + 2]
                out[di + 3] = 255
    return width, height, bytes(out)


def diff_png(expected_path: Path, actual_path: Path, label: str = "screenshot") -> list[str]:
    if not expected_path.exists():
        return [f"{label}: expected PNG missing: {expected_path}"]
    if not actual_path.exists():
        return [f"{label}: actual PNG missing: {actual_path}"]
    eb = expected_path.read_bytes()
    ab = actual_path.read_bytes()
    if eb == ab:
        return []
    try:
        ew, eh, ep = _parse_png_rgba(eb)
        aw, ah, ap = _parse_png_rgba(ab)
    except Exception:
        return diff_files(expected_path, actual_path, label=label)
    if (ew, eh) != (aw, ah):
        return [f"{label}: dimensions expected {ew}x{eh}, got {aw}x{ah}"]
    diff_pixels = 0
    first_samples: list[str] = []
    for y in range(eh):
        for x in range(ew):
            i = (y * ew + x) * 4
            if ep[i : i + 4] != ap[i : i + 4]:
                diff_pixels += 1
                if len(first_samples) < 5:
                    first_samples.append(
                        f"({x},{y}) expected RGBA{tuple(ep[i:i+4])} got RGBA{tuple(ap[i:i+4])}"
                    )
    if diff_pixels == 0:
        return []
    return [
        f"{label}: {diff_pixels}/{ew * eh} pixels differ (dimensions {ew}x{eh}); first diffs: "
        + "; ".join(first_samples)
    ]


def write_solid_png(path: Path, width: int, height: int, rgb: tuple[int, int, int], stripe_rgb: tuple[int, int, int]) -> None:
    """Write a deterministic synthetic RGB PNG with a horizontal stripe."""
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        color = stripe_rgb if (height // 3 <= y < (height * 2) // 3) else rgb
        raw.extend(bytes(color) * width)

    def _chunk(ctype: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + ctype
            + data
            + struct.pack(">I", zlib.crc32(ctype + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + _chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)


def dump_file_tree_hashes(root: Path) -> dict[str, str]:
    result: dict[str, str] = {}
    if not root.exists():
        return result
    for dirpath, _dirnames, filenames in os.walk(root):
        for name in sorted(filenames):
            fp = Path(dirpath) / name
            rel = fp.relative_to(root).as_posix()
            result[rel] = sha256_file(fp)
    return dict(sorted(result.items()))
