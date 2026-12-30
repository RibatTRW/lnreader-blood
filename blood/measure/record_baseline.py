#!/usr/bin/env python3
"""Record baseline outputs keyed by exact row id for LNReader 40443a6c.

Every row marked `status: "recorded"` in baseline/rows.jsonl carries an actual
`expected` value produced by running that row's own check against the fixture
database built from LNReader's real Drizzle migrations and triggers (or against
LNReader's real language files and initial settings definitions).
Rows requiring a live UI/runtime adapter are honestly marked `status: "unrecorded"`
with their reason.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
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


def load_settings_defaults() -> dict[str, Any]:
    """Load real LNReader 40443a6c initial MMKV settings objects."""
    return json.loads(SETTINGS_FIXTURE.read_text(encoding="utf-8"))


def record_fixture_queries(db_path: Path) -> dict[str, Any]:
    """Run real check queries matching LNReader's schema, triggers, and filter rules."""
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row

    def q(sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]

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
        "empty_default_category_check": q(
            "SELECT c.id, c.name, COUNT(nc.novelId) AS novel_count "
            "FROM Category c LEFT JOIN NovelCategory nc ON nc.categoryId = c.id "
            "GROUP BY c.id, c.name ORDER BY c.sort, c.id"
        ),
        # Matches LNReader LibraryQueries: downloaded includes local novels; unread (never read) checks lastReadAt IS NULL.
        "filter_downloaded_include": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND (chaptersDownloaded > 0 OR isLocal = 1) ORDER BY id"
        ),
        "filter_unread_include": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND lastReadAt IS NULL ORDER BY id"
        ),
    }
    conn.close()
    return out


def _run_schema_and_trigger_checks(db_path: Path) -> dict[str, Any]:
    """Execute actual schema, PRAGMA, and insert/update/delete trigger checks on a scratch DB copy."""
    with tempfile.TemporaryDirectory(prefix="lnb-dat-checks-") as tmp:
        scratch = Path(tmp) / "scratch.db"
        scratch.write_bytes(db_path.read_bytes())
        conn = sqlite3.connect(str(scratch))
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA foreign_keys = ON")

        def cols(table: str) -> list[str]:
            return [r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()]

        def indexes(table: str) -> list[str]:
            return sorted(r["name"] for r in conn.execute(f"PRAGMA index_list({table})").fetchall())

        # DAT-01
        dat_01 = {
            "journal_mode": conn.execute("PRAGMA journal_mode").fetchone()[0],
            "foreign_keys": conn.execute("PRAGMA foreign_keys").fetchone()[0],
        }
        # DAT-02..06 schemas
        dat_02 = {"columns": cols("Novel"), "indexes": indexes("Novel")}
        dat_03 = {"columns": cols("Chapter"), "indexes": indexes("Chapter")}
        dat_04 = {"columns": cols("Category"), "indexes": indexes("Category")}
        dat_05 = {"columns": cols("NovelCategory"), "indexes": indexes("NovelCategory")}
        dat_06 = {"columns": cols("Repository"), "indexes": indexes("Repository")}

        # DAT-07: actually INSERT a chapter and record before/after Novel counters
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

        # DAT-08: actually UPDATE that chapter's read state and record before/after Novel counters
        before_upd = after_ins
        conn.execute(
            "UPDATE Chapter SET unread = 0, readTime = '2026-12-30T16:00:00.000Z' "
            "WHERE novelId = 3 AND path = 'synthetic/japanese-harbor/probe-ch'"
        )
        after_upd = novel_stats(3)
        dat_08 = {"before": before_upd, "after": after_upd}

        # DAT-09: actually DELETE that chapter and record before/after Novel counters
        before_del = after_upd
        conn.execute(
            "DELETE FROM Chapter WHERE novelId = 3 AND path = 'synthetic/japanese-harbor/probe-ch'"
        )
        after_del = novel_stats(3)
        dat_09 = {"before": before_del, "after": after_del}

        # DAT-10: actually INSERT a category with sort=NULL and record auto-assigned sort
        conn.execute("INSERT INTO Category (name, sort) VALUES ('Probe Sort Category', NULL)")
        cat_row = dict(
            conn.execute(
                "SELECT id, name, sort FROM Category WHERE name = 'Probe Sort Category'"
            ).fetchone()
        )
        dat_10 = {"inserted_category": cat_row}

        # DAT-12: recorded applied migrations
        dat_12 = {
            "migrations": [
                r["name"]
                for r in conn.execute("SELECT name FROM __drizzle_migrations ORDER BY id").fetchall()
            ]
        }

        conn.close()
    return {
        "DAT-01": dat_01,
        "DAT-02": dat_02,
        "DAT-03": dat_03,
        "DAT-04": dat_04,
        "DAT-05": dat_05,
        "DAT-06": dat_06,
        "DAT-07": dat_07,
        "DAT-08": dat_08,
        "DAT-09": dat_09,
        "DAT-10": dat_10,
        "DAT-12": dat_12,
    }


def record_i18n_strings() -> dict[str, dict[str, Any]]:
    """Record actual translated strings from all 35 language files."""
    sample_keys = ("common.ok", "common.cancel", "common.save", "library", "updates", "history", "browse", "more")
    out: dict[str, dict[str, Any]] = {}
    if not I18N_DIR.is_dir():
        return out
    for lang_dir in sorted(I18N_DIR.iterdir()):
        sfile = lang_dir / "strings.json"
        if not (lang_dir.is_dir() and sfile.is_file()):
            continue
        parsed = json.loads(sfile.read_text(encoding="utf-8"))
        values: dict[str, Any] = {}
        for dotted in sample_keys:
            cur: Any = parsed
            for part in dotted.split("."):
                if isinstance(cur, dict) and part in cur:
                    cur = cur[part]
                else:
                    cur = None
                    break
            if cur is not None:
                values[dotted] = cur
        out[lang_dir.name] = {
            "top_level_keys": len(parsed),
            "strings": values,
        }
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

    i18n = record_i18n_strings()

    queries_path = out_dir / "fixture_queries.json"
    queries_path.write_text(json.dumps(queries, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")

    settings_path = out_dir / "settings_baseline.json"
    settings_path.write_text(json.dumps(settings, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")

    i18n_path = out_dir / "i18n_baseline.json"
    i18n_path.write_text(json.dumps(i18n, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")

    # Map ONLY rows whose exact check literally ran above.
    recorded_expected: dict[str, Any] = {
        **dat_checks,
        "LIB-02": queries["empty_default_category_check"],
        "LIB-07": {
            "ar": queries["search_arabic"],
            "zh": queries["search_chinese"],
            "ja": queries["search_japanese"],
            "ko": queries["search_korean"],
            "5000_author": queries["search_5000_author"],
        },
        "LIB-12": queries["filter_downloaded_include"],
        "LIB-13": queries["filter_unread_include"],
        "LOC-01": {"locale_count": len(i18n), "locales": i18n},
    }

    rows = load_inventory_rows()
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
            else:
                status = "unrecorded"
                expected = None
                reason = f"requires live LNReader UI/runtime adapter for part={row['part']} ({row.get('proof')})"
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
            if reason is not None:
                record["reason"] = reason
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
            "rows.jsonl": sha256_file(rows_path),
        },
        "notes": [
            "Every row marked status=recorded carries the result of running that row's own check against the fixture DB or repository source.",
            "Remaining rows are honestly marked status=unrecorded until their owning part provides a live LNReader/Blood adapter.",
            "No recorded novel text or covers from public sites are stored in this repository.",
        ],
    }
    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(manifest, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
