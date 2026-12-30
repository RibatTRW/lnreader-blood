#!/usr/bin/env python3
"""Record baseline outputs keyed by row id for LNReader 40443a6c.

Every row marked `status: "recorded"` in baseline/rows.jsonl carries its actual
recorded `expected` value (DB query rows, real LNReader settings defaults from
useSettings.ts/useTheme.ts/translations.ts, or actual i18n strings from
src/i18n/languages/). Rows that require a live Blood/emulator/account flow that
has not yet been recorded are honestly marked `status: "unrecorded"` with a
reason — never fake-recorded.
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
    """Load real LNReader 40443a6c MMKV settings keys and defaults."""
    return json.loads(SETTINGS_FIXTURE.read_text(encoding="utf-8"))


def record_fixture_queries(db_path: Path) -> dict[str, Any]:
    """Run baseline SQL queries against the fixed multilingual 5,000-chapter library."""
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row

    def q(sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]

    out = {
        "categories": q("SELECT id, name, sort FROM Category ORDER BY sort, id"),
        "library_novels": q(
            "SELECT id, path, pluginId, name, author, status, inLibrary, isLocal, "
            "totalChapters, chaptersUnread, chaptersDownloaded, fetchInterval, nextUpdate "
            "FROM Novel WHERE inLibrary = 1 ORDER BY id"
        ),
        "all_novels": q(
            "SELECT id, path, pluginId, name, inLibrary, totalChapters FROM Novel ORDER BY id"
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
        "filter_downloaded_include": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND chaptersDownloaded > 0 ORDER BY id"
        ),
        "filter_unread_include": q(
            "SELECT id, name FROM Novel WHERE inLibrary = 1 AND chaptersUnread > 0 ORDER BY id"
        ),
    }
    conn.close()
    return out


def record_i18n_strings() -> dict[str, dict[str, Any]]:
    """Record actual translated strings (not just hashes) from all 35 language files."""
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


def _expected_for_row(
    row: dict[str, Any],
    queries: dict[str, Any],
    settings: dict[str, Any],
    i18n: dict[str, dict[str, Any]],
) -> tuple[str, Any, str | None]:
    """Return (status, expected_value_or_none, unrecorded_reason_or_none)."""
    rid = row["id"]
    if rid == "LIB-02":
        return "recorded", queries["empty_default_category_check"], None
    if rid == "LIB-07":
        return (
            "recorded",
            {
                "ar": queries["search_arabic"],
                "zh": queries["search_chinese"],
                "ja": queries["search_japanese"],
                "ko": queries["search_korean"],
                "5000_author": queries["search_5000_author"],
            },
            None,
        )
    if rid == "LIB-12":
        return "recorded", queries["filter_downloaded_include"], None
    if rid == "LIB-13":
        return "recorded", queries["filter_unread_include"], None
    if rid == "DAT-01":
        return "recorded", {"categories": queries["categories"], "repositories": queries["repositories"]}, None
    if rid == "DAT-02":
        return "recorded", queries["all_novels"], None
    if rid == "DAT-03":
        return "recorded", queries["novel_categories"], None
    if rid == "DAT-04":
        return "recorded", queries["novel_5000_first_5"], None
    if rid == "DAT-05":
        return "recorded", queries["novel_5000_last_5"], None
    if rid == "DAT-06":
        return "recorded", queries["novel_5000_bookmarked"], None
    if rid == "DAT-07":
        return "recorded", queries["novel_5000_downloaded"], None
    if rid == "DAT-08":
        return "recorded", queries["novel_5000_page_counts"], None
    if rid == "DAT-09":
        return "recorded", queries["library_novels"], None
    if rid == "SET-01":
        return "recorded", settings["APP_SETTINGS"], None
    if rid == "SET-02":
        return "recorded", settings["LIBRARY_SETTINGS"], None
    if rid == "SET-03":
        return "recorded", settings["BROWSE_SETTINGS"], None
    if rid == "WRD-01":
        return "recorded", i18n, None
    if rid == "RDS-01":
        return "recorded", settings["CHAPTER_READER_SETTINGS"], None
    if rid == "RDS-02":
        return "recorded", settings["CHAPTER_GENERAL_SETTINGS"], None
    return (
        "unrecorded",
        None,
        f"requires live LNReader UI/runtime adapter for part={row['part']} ({row.get('proof')})",
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Record baseline outputs for LNReader 40443a6c.")
    parser.add_argument("--out", default=str(OUT_DIR))
    args = parser.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="lnb-baseline-fix-") as tmp:
        fix_dir = Path(tmp)
        fix_manifest = build_fixture(fix_dir, write_all_html=False)
        queries = record_fixture_queries(fix_dir / "lnreader.db")
        settings = load_settings_defaults()

    queries_path = out_dir / "fixture_queries.json"
    queries_path.write_text(json.dumps(queries, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")

    settings_path = out_dir / "settings_baseline.json"
    settings_path.write_text(json.dumps(settings, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")

    i18n = record_i18n_strings()
    i18n_path = out_dir / "i18n_baseline.json"
    i18n_path.write_text(json.dumps(i18n, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")

    rows = load_inventory_rows()
    by_proof = Counter(r["proof"] for r in rows)
    by_part = Counter(r["part"] for r in rows)
    by_status: Counter[str] = Counter()

    rows_path = out_dir / "rows.jsonl"
    with rows_path.open("w", encoding="utf-8") as fh:
        for row in rows:
            status, expected, reason = _expected_for_row(row, queries, settings, i18n)
            by_status[status] += 1
            record: dict[str, Any] = {
                "id": row["id"],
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
            "Only rows with actual recorded expected values are marked status=recorded; remaining rows are marked status=unrecorded honestly until their owning part provides a live LNReader/Blood adapter.",
            "Settings keys and defaults come from src/hooks/persisted/useSettings.ts, useTheme.ts, and src/i18n/translations.ts.",
            "No recorded novel text or covers from public sites are stored in this repository.",
        ],
    }
    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(manifest, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
