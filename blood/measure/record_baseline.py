#!/usr/bin/env python3
"""Record baseline outputs keyed by exact row id for LNReader 40443a6c.

Every row marked `status: "recorded"` carries the FULL result of its own check
against the fixture DB built from LNReader's real Drizzle migrations and triggers.
Rows that are incomplete or await a live LNReader/Blood runtime adapter are
honestly marked `status: "unrecorded"` with a reason.
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_fixture import build_fixture
from diff_utils import sha256_file

MEASURE_DIR = Path(__file__).resolve().parent
REPO_ROOT = MEASURE_DIR.parents[1]
PARITY_DIR = REPO_ROOT / "blood" / "parity"
I18N_DIR = REPO_ROOT / "src" / "i18n" / "languages"
SETTINGS_FIXTURE = MEASURE_DIR / "fixtures" / "settings.json"
OUT_DIR = MEASURE_DIR / "baseline"


def load_inventory_rows() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for path in sorted(PARITY_DIR.glob("*.json")):
        part = path.stem
        data = json.loads(path.read_text(encoding="utf-8"))
        for row in data:
            if row.get("proof") in ("same-input", "same-flow"):
                entry = dict(row)
                entry["part"] = part
                rows.append(entry)
    return sorted(rows, key=lambda r: r["id"])


def load_part_recordings(
    known_ids: set[str],
    reserved_ids: set[str],
) -> dict[str, Any]:
    """Load and strictly validate per-part recordings from blood/measure/parts/*.jsonl."""
    merged: dict[str, Any] = {}
    parts_dir = MEASURE_DIR / "parts"
    if not parts_dir.is_dir():
        return merged
    for pf in sorted(parts_dir.glob("*.jsonl")):
        for lineno, line in enumerate(pf.read_text(encoding="utf-8").splitlines(), start=1):
            line = line.strip()
            if not line:
                continue
            item = json.loads(line)
            rid = item.get("id")
            if not rid or rid not in known_ids:
                raise ValueError(f"{pf.name}:{lineno}: unknown row id {rid!r}")
            if "expected" not in item:
                raise ValueError(f"{pf.name}:{lineno}: row {rid!r} missing 'expected'")
            if rid in reserved_ids:
                raise ValueError(f"{pf.name}:{lineno}: row {rid!r} is already recorded by measure/")
            if rid in merged:
                raise ValueError(f"{pf.name}:{lineno}: duplicate row id {rid!r}")
            merged[rid] = item["expected"]
    return merged
def load_settings_defaults() -> dict[str, Any]:
    """Load real LNReader 40443a6c initial MMKV settings objects."""
    return json.loads(SETTINGS_FIXTURE.read_text(encoding="utf-8"))


def record_fixture_queries(db_path: Path) -> dict[str, Any]:
    """Run check queries matching LNReader's schema, triggers, and filter rules."""
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row

    def q(sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]

    cat_counts = q(
        "SELECT c.id, c.name, COUNT(nc.novelId) AS novel_count "
        "FROM Category c LEFT JOIN NovelCategory nc ON nc.categoryId = c.id "
        "GROUP BY c.id, c.name ORDER BY c.sort, c.id"
    )
    # Matches useLibrary.ts:76: hide empty Default category only when len(categories) > 2.
    def _visible_tabs(rows_in: list[dict[str, Any]]) -> list[dict[str, Any]]:
        has_custom_categories = len(rows_in) > 2
        return [
            {"id": r["id"], "name": r["name"], "novel_count": r["novel_count"]}
            for r in rows_in
            if not (has_custom_categories and r["id"] == 1 and r["novel_count"] == 0)
        ]

    visible_tabs_empty = _visible_tabs(cat_counts)
    # Record the non-empty Default case from a real DB row inside a scratch transaction.
    conn.execute("SAVEPOINT lib02_non_empty")
    conn.execute("INSERT OR IGNORE INTO NovelCategory (novelId, categoryId, pinned) VALUES (1, 1, 0)")
    cat_counts_non_empty = q(
        "SELECT c.id, c.name, COUNT(nc.novelId) AS novel_count "
        "FROM Category c LEFT JOIN NovelCategory nc ON nc.categoryId = c.id "
        "GROUP BY c.id, c.name ORDER BY c.sort, c.id"
    )
    visible_tabs_non_empty = _visible_tabs(cat_counts_non_empty)
    conn.execute("ROLLBACK TO SAVEPOINT lib02_non_empty")
    conn.execute("RELEASE SAVEPOINT lib02_non_empty")

    out = {
        "categories": q("SELECT id, name, sort FROM Category ORDER BY sort, id"),
        "library_novels": q(
            "SELECT id, path, pluginId, name, author, status, inLibrary, isLocal, "
            "totalChapters, chaptersUnread, chaptersDownloaded, lastReadAt, fetchInterval, nextUpdate "
            "FROM Novel WHERE inLibrary = 1 ORDER BY id"
        ),
        "all_novels": q(
            "SELECT id, path, pluginId, name, inLibrary, totalChapters, lastReadAt FROM Novel ORDER BY id"
        ),
        "novel_categories": q(
            "SELECT novelId, categoryId, pinned FROM NovelCategory ORDER BY categoryId, pinned DESC, novelId"
        ),
        "repositories": q("SELECT id, url, enabled FROM Repository ORDER BY id"),
        "search_arabic": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND (name LIKE ? OR author LIKE ?) ORDER BY id",
            ("%الفانوس%", "%الفانوس%"),
        ),
        "search_chinese": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND (name LIKE ? OR author LIKE ?) ORDER BY id",
            ("%山间%", "%山间%"),
        ),
        "search_japanese": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND (name LIKE ? OR author LIKE ?) ORDER BY id",
            ("%時計店%", "%時計店%"),
        ),
        "search_korean": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND (name LIKE ? OR author LIKE ?) ORDER BY id",
            ("%도서관%", "%도서관%"),
        ),
        "search_5000_author": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND (name LIKE ? OR author LIKE ?) ORDER BY id",
            ("%fixture author%", "%fixture author%"),
        ),
        "novel_5000_first_5": q(
            "SELECT id, name, chapterNumber, page, position, unread, isDownloaded, bookmark, progress "
            "FROM Chapter WHERE novelId = 5 ORDER BY position ASC, id ASC LIMIT 5"
        ),
        "novel_5000_last_5": q(
            "SELECT id, name, chapterNumber, page, position, unread, isDownloaded, bookmark, progress "
            "FROM Chapter WHERE novelId = 5 ORDER BY position DESC, id DESC LIMIT 5"
        ),
        "novel_5000_bookmarked": q(
            "SELECT id, name, chapterNumber, page FROM Chapter WHERE novelId = 5 AND bookmark = 1 ORDER BY id"
        ),
        "novel_5000_downloaded": q(
            "SELECT id, name, chapterNumber, page FROM Chapter WHERE novelId = 5 AND isDownloaded = 1 ORDER BY id"
        ),
        "novel_5000_page_counts": q(
            "SELECT page, COUNT(*) AS cnt FROM Chapter WHERE novelId = 5 GROUP BY page ORDER BY CAST(page AS INTEGER)"
        ),
        "visible_category_tabs": {
            "empty_default": visible_tabs_empty,
            "non_empty_default": visible_tabs_non_empty,
        },
        # Matches LNReader LibraryQueries: downloaded includes local novels; unread checks lastReadAt IS NULL.
        "filter_downloaded_include": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND (chaptersDownloaded > 0 OR isLocal = 1) ORDER BY id"
        ),
        "filter_downloaded_exclude": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND NOT (chaptersDownloaded > 0 OR isLocal = 1) ORDER BY id"
        ),
        "filter_unread_include": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND lastReadAt IS NULL ORDER BY id"
        ),
        "filter_unread_exclude": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND lastReadAt IS NOT NULL ORDER BY id"
        ),
    }
    conn.close()
    return out


def _run_schema_and_trigger_checks(db_path: Path) -> dict[str, Any]:
    """Execute full schema (types/defaults/nullability/unique indexes) and trigger checks on a scratch copy."""
    with tempfile.TemporaryDirectory(prefix="lnb-dat-checks-") as tmp:
        scratch = Path(tmp) / "scratch.db"
        scratch.write_bytes(db_path.read_bytes())
        conn = sqlite3.connect(str(scratch))
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA foreign_keys = ON")

        def table_schema(table: str) -> dict[str, Any]:
            cols = [
                {
                    "name": r["name"],
                    "type": r["type"],
                    "notnull": r["notnull"],
                    "dflt_value": r["dflt_value"],
                    "pk": r["pk"],
                }
                for r in conn.execute(f"PRAGMA table_info({table})").fetchall()
            ]
            idxs = []
            for r in sorted(conn.execute(f"PRAGMA index_list({table})").fetchall(), key=lambda x: x["name"]):
                icols = [c["name"] for c in conn.execute(f"PRAGMA index_info({r['name']})").fetchall()]
                sql_row = conn.execute(
                    "SELECT sql FROM sqlite_master WHERE type='index' AND name=?",
                    (r["name"],),
                ).fetchone()
                idxs.append({
                    "name": r["name"],
                    "unique": r["unique"],
                    "columns": icols,
                    "sql": sql_row[0] if sql_row else None,
                })
            return {"columns": cols, "indexes": idxs}

        dat_02 = table_schema("Novel")
        try:
            conn.execute(
                "INSERT INTO Novel (path, pluginId, name) VALUES ('synthetic/arabic-lantern', 'synthetic-fixture', 'Dup')"
            )
            dat_02["duplicate_insert_error"] = None
        except sqlite3.IntegrityError as exc:
            dat_02["duplicate_insert_error"] = str(exc)

        dat_03 = table_schema("Chapter")
        dat_04 = table_schema("Category")
        try:
            conn.execute("INSERT INTO Category (name, sort) VALUES ('Default', 99)")
            dat_04["duplicate_insert_error"] = None
        except sqlite3.IntegrityError as exc:
            dat_04["duplicate_insert_error"] = str(exc)

        dat_05 = table_schema("NovelCategory")
        dat_05["pinned_rows"] = [
            dict(r)
            for r in conn.execute(
                "SELECT novelId, categoryId, pinned FROM NovelCategory ORDER BY categoryId, pinned DESC, novelId"
            ).fetchall()
        ]
        dat_06 = table_schema("Repository")

        def novel_stats(nid: int) -> dict[str, Any]:
            r = conn.execute(
                "SELECT totalChapters, chaptersDownloaded, chaptersUnread, lastReadAt, lastUpdatedAt "
                "FROM Novel WHERE id = ?",
                (nid,),
            ).fetchone()
            return dict(r)

        before_ins = novel_stats(3)
        conn.execute(
            "INSERT INTO Chapter (novelId, path, name, unread, isDownloaded, updatedTime, position) "
            "VALUES (3, 'synthetic/japanese-harbor/probe-ch', 'Probe Chapter', 1, 1, '2026-12-30T15:00:00.000Z', 999)"
        )
        after_ins = novel_stats(3)
        dat_07 = {"before": before_ins, "after": after_ins}

        before_upd = after_ins
        conn.execute(
            "UPDATE Chapter SET unread = 0, readTime = '2026-12-30T16:00:00.000Z' "
            "WHERE novelId = 3 AND path = 'synthetic/japanese-harbor/probe-ch'"
        )
        after_upd = novel_stats(3)
        dat_08 = {"before": before_upd, "after": after_upd}

        before_del = after_upd
        conn.execute(
            "DELETE FROM Chapter WHERE novelId = 3 AND path = 'synthetic/japanese-harbor/probe-ch'"
        )
        after_del = novel_stats(3)
        dat_09 = {"before": before_del, "after": after_del}

        conn.execute("INSERT INTO Category (name, sort) VALUES ('Probe Sort Category', NULL)")
        cat_row = dict(
            conn.execute(
                "SELECT id, name, sort FROM Category WHERE name = 'Probe Sort Category'"
            ).fetchone()
        )
        dat_10 = {"inserted_category": cat_row}

        conn.close()
    return {
        "DAT-02": dat_02,
        "DAT-03": dat_03,
        "DAT-04": dat_04,
        "DAT-05": dat_05,
        "DAT-06": dat_06,
        "DAT-07": dat_07,
        "DAT-08": dat_08,
        "DAT-09": dat_09,
        "DAT-10": dat_10,
    }


def _flatten_strings(obj: Any, prefix: str = "") -> dict[str, Any]:
    out: dict[str, Any] = {}
    if isinstance(obj, dict):
        for k in sorted(obj.keys()):
            child = f"{prefix}.{k}" if prefix else k
            out.update(_flatten_strings(obj[k], child))
    else:
        out[prefix] = obj
    return out


def record_i18n_strings() -> dict[str, dict[str, Any]]:
    """Record full per-language key count and canonical SHA-256 of EVERY flattened string.

    For full key-by-key diffs (naming each differing locale, key, expected and actual
    string), use `load_full_i18n_strings()` which reads src/i18n/languages/ directly.
    """
    import hashlib

    out: dict[str, dict[str, Any]] = {}
    if not I18N_DIR.is_dir():
        return out
    for lang_dir in sorted(I18N_DIR.iterdir()):
        sfile = lang_dir / "strings.json"
        if not (lang_dir.is_dir() and sfile.is_file()):
            continue
        parsed = json.loads(sfile.read_text(encoding="utf-8"))
        flat = _flatten_strings(parsed)
        canonical = json.dumps(flat, ensure_ascii=False, sort_keys=True)
        out[lang_dir.name] = {
            "key_count": len(flat),
            "full_sha256": hashlib.sha256(canonical.encode("utf-8")).hexdigest(),
        }
    return out


def load_full_i18n_strings() -> dict[str, dict[str, Any]]:
    """Load the complete flattened key->string map for all 35 language files."""
    out: dict[str, dict[str, Any]] = {}
    if not I18N_DIR.is_dir():
        return out
    for lang_dir in sorted(I18N_DIR.iterdir()):
        sfile = lang_dir / "strings.json"
        if not (lang_dir.is_dir() and sfile.is_file()):
            continue
        out[lang_dir.name] = _flatten_strings(json.loads(sfile.read_text(encoding="utf-8")))
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Record baseline outputs for LNReader 40443a6c.")
    parser.add_argument("--out", default=str(OUT_DIR))
    args = parser.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="lnb-baseline-fix-") as tmp:
        fix_dir = Path(tmp)
        fix_manifest = build_fixture(fix_dir, write_all_html=False)
        db_path = fix_dir / "lnreader.db"
        queries = record_fixture_queries(db_path)
        dat_checks = _run_schema_and_trigger_checks(db_path)
        settings = load_settings_defaults()

        # Execute real LNReader 40443a6c DB query modules via Jest db harness
        db_rows_path = out_dir / "db_rows.json"
        db_env = dict(os.environ)
        db_env["TZ"] = "UTC"
        db_env["LNB_FIXTURE_DB"] = str(db_path)
        db_env["LNB_DB_ROWS_OUT"] = str(db_rows_path)
        subprocess.run(
            ["pnpm", "exec", "jest", "--config", str(MEASURE_DIR / "jest.measure.config.js")],
            cwd=str(REPO_ROOT),
            env=db_env,
            check=True,
        )

    i18n = record_i18n_strings()

    # Execute real LNReader 40443a6c TypeScript functions via Node + @babel/core (TZ=UTC)
    ts_rows_path = out_dir / "ts_rows.json"
    ts_env = dict(os.environ)
    ts_env["TZ"] = "UTC"
    subprocess.run(
        ["node", str(MEASURE_DIR / "record_ts_rows.cjs"), str(ts_rows_path)],
        env=ts_env,
        check=True,
    )
    # Format with repo's oxfmt before hashing so manifest.json matches committed bytes.
    subprocess.run(
        ["pnpm", "exec", "oxfmt", "--write", str(ts_rows_path), str(db_rows_path)],
        cwd=str(REPO_ROOT),
        check=False,
    )
    ts_rows_raw = json.loads(ts_rows_path.read_text(encoding="utf-8"))
    ts_rows = {rid: val["expected"] for rid, val in ts_rows_raw.items()}
    ts_inputs = {rid: val["inputs"] for rid, val in ts_rows_raw.items()}
    db_rows_raw = json.loads(db_rows_path.read_text(encoding="utf-8"))
    db_rows = {rid: val["expected"] for rid, val in db_rows_raw.items()}
    db_inputs = {rid: val["inputs"] for rid, val in db_rows_raw.items()}

    queries_path = out_dir / "fixture_queries.json"
    queries_path.write_text(json.dumps(queries, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")

    settings_path = out_dir / "settings_baseline.json"
    settings_path.write_text(json.dumps(settings, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")

    i18n_path = out_dir / "i18n_baseline.json"
    i18n_path.write_text(json.dumps(i18n, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")

    rows = load_inventory_rows()
    known_ids = {r["id"] for r in rows}
    measure_recorded: dict[str, Any] = {
        **dat_checks,
        **ts_rows,
        **db_rows,
    }
    row_inputs: dict[str, Any] = {**ts_inputs, **db_inputs}
    # Per-part recordings in blood/measure/parts/*.jsonl are loaded directly by run_parity.py,
    # never merged into rows.jsonl, so measure-owned reserved ids never collide with part files.
    recorded_expected: dict[str, Any] = {**measure_recorded}
    by_proof = Counter(r["proof"] for r in rows)
    by_part = Counter(r["part"] for r in rows)
    by_status: Counter[str] = Counter()

    rows_path = out_dir / "rows.jsonl"
    with rows_path.open("w", encoding="utf-8") as fh:
        for row in rows:
            rid = row["id"]
            if rid in recorded_expected:
                status = "recorded"
                expected = recorded_expected[rid]
                reason = None
                recorded_by = None
            else:
                status = "unrecorded"
                expected = None
                recorded_by = row["part"]
                if row.get("proof") == "same-flow":
                    reason = f"screen flow to be recorded from original LNReader by part={row['part']} on emulator before building"
                else:
                    src = row.get("source", "")
                    if src.startswith("modules/"):
                        need = "native Kotlin/C++ module test harness"
                    elif src.startswith("assets/reader/"):
                        need = "reader WebView JS execution environment"
                    elif src.startswith("src/database/") or "Queries.ts" in src:
                        need = "op-sqlite Jest db harness (src/database/queries/__tests__/setup.ts)"
                    elif src.startswith("src/plugins/") or "plugin" in src.lower():
                        need = "QuickJS / plugin archive / HTTP fixture"
                    elif src.startswith("src/api/"):
                        need = "mocked cloud API / HTTP server fixture"
                    elif src.startswith("src/services/backup/") or src.startswith("src/services/epub/"):
                        need = "archive/file-system fixture on emulator or Node mock"
                    elif src.startswith("src/screens/") or src.startswith("src/components/"):
                        need = "React Native component/hook harness or emulator screen"
                    else:
                        need = f"{row['part']}-level runtime fixture"
                    reason = f"same-input row not yet recorded without screens ({need}); owned by part={row['part']}"
            by_status[status] += 1
            record: dict[str, Any] = {
                "id": rid,
                "part": row["part"],
                "area": row.get("area", ""),
                "proof": row["proof"],
                "source": row.get("source", ""),
                "check": row.get("check", ""),
                "baseline_commit": "40443a6c",
                "status": status,
            }
            if expected is not None:
                record["expected"] = expected
            if rid in row_inputs:
                record["inputs"] = row_inputs[rid]
            if reason is not None:
                record["reason"] = reason
            if recorded_by is not None:
                record["recorded_by"] = recorded_by
            fh.write(json.dumps(record, ensure_ascii=False, sort_keys=True) + "\n")

    manifest = {
        "baseline_commit": "40443a6c",
        "total_same_input_and_flow_rows": len(rows),
        "by_proof": dict(sorted(by_proof.items())),
        "by_part": dict(sorted(by_part.items())),
        "by_status": dict(sorted(by_status.items())),
        "fixture_manifest": {
            "counts": fix_manifest["counts"],
            "db_sha256": fix_manifest["db_sha256"],
            "settings_sha256": fix_manifest["settings_sha256"],
            "scripts_present": fix_manifest["scripts_present"],
        },
        "i18n_language_count": len(i18n),
        "files_sha256": {
            "fixture_queries.json": sha256_file(queries_path),
            "settings_baseline.json": sha256_file(settings_path),
            "i18n_baseline.json": sha256_file(i18n_path),
            "ts_rows.json": sha256_file(ts_rows_path),
            "db_rows.json": sha256_file(db_rows_path),
            "rows.jsonl": sha256_file(rows_path),
        },
        "notes": [
            "Only rows whose complete check ran (full table column types/defaults/unique indexes, real insert/update/delete/sort triggers, hidden empty Default tab, and include+exclude filters) are marked status=recorded.",
            "Remaining rows are honestly marked status=unrecorded until their owning part runs their full check against LNReader/Blood.",
            "No recorded novel text or covers from public sites are stored in this repository.",
        ],
    }
    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(manifest, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
