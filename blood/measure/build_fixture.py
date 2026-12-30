#!/usr/bin/env python3
"""Build one deterministic synthetic LNReader fixture library.

Reads schema, migration names, and triggers directly from the repository:
- drizzle/migrations.js + drizzle/*/migration.sql (all 10 migrations)
- src/database/queryStrings/triggers.ts (all 4 triggers)
- blood/measure/fixture_pages/chapter_{ar,zh,ja,ko,en}.html (single source of made-up pages)
- blood/measure/fixtures/settings.json (real LNReader MMKV keys and defaults)
"""

from __future__ import annotations

import argparse
import calendar
import json
import re
import sqlite3
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diff_utils import dump_file_tree_hashes, sha256_file, write_solid_png

MEASURE_DIR = Path(__file__).resolve().parent
REPO_ROOT = MEASURE_DIR.parents[1]
DRIZZLE_DIR = REPO_ROOT / "drizzle"
TRIGGERS_TS = REPO_ROOT / "src" / "database" / "queryStrings" / "triggers.ts"
FIXTURE_PAGES_DIR = MEASURE_DIR / "fixture_pages"


def _folder_timestamp_ms(name: str) -> int:
    """Derive created_at epoch ms from a Drizzle migration folder's 14-digit UTC timestamp."""
    m = re.match(r"^(\d{14})_", name)
    if not m:
        raise ValueError(f"migration folder missing 14-digit timestamp prefix: {name}")
    ts = time.strptime(m.group(1), "%Y%m%d%H%M%S")
    return calendar.timegm(ts) * 1000


def load_drizzle_migrations() -> list[tuple[str, int, str]]:
    """Load (name, created_at, sql) directly from drizzle/migrations.js and migration.sql files."""
    mig_js = (DRIZZLE_DIR / "migrations.js").read_text(encoding="utf-8")
    names = re.findall(r"^\s*'([^']+)':\s*m\d+,", mig_js, flags=re.MULTILINE)
    if not names:
        raise RuntimeError(f"could not parse migration names from {DRIZZLE_DIR / 'migrations.js'}")

    result: list[tuple[str, int, str]] = []
    for name in names:
        sql_path = DRIZZLE_DIR / name / "migration.sql"
        if not sql_path.is_file():
            raise FileNotFoundError(f"missing migration SQL: {sql_path}")
        result.append((name, _folder_timestamp_ms(name), sql_path.read_text(encoding="utf-8")))
    return result


def load_triggers_sql() -> list[str]:
    """Load the 4 trigger CREATE statements directly from src/database/queryStrings/triggers.ts."""
    src = TRIGGERS_TS.read_text(encoding="utf-8")
    blocks = re.findall(r"export const \w+\s*=\s*`([^`]+)`", src)
    if len(blocks) != 4:
        raise RuntimeError(f"expected 4 triggers in {TRIGGERS_TS}, found {len(blocks)}")
    return [b.strip() for b in blocks]


def load_fixture_page_template(lang: str) -> str:
    path = FIXTURE_PAGES_DIR / f"chapter_{lang}.html"
    if not path.is_file():
        raise FileNotFoundError(f"missing fixture page template: {path}")
    return path.read_text(encoding="utf-8")


SYNTHETIC_NOVELS = [
    {
        "id": 1,
        "lang": "ar",
        "path": "synthetic/arabic-lantern",
        "pluginId": "synthetic-fixture",
        "name": "حكاية الفانوس البعيد؟",
        "cover": "covers/novel-1.png",
        "summary": "قصة تجريبية مكتوبة لاختبار العرض من اليمين إلى اليسار وعلامة الاستفهام العربية؟ مع سطر هندي تجريبي।",
        "author": "كاتب تجريبي",
        "artist": "رسام تجريبي",
        "status": "Ongoing",
        "genres": "Fantasy,Adventure",
        "inLibrary": 1,
        "isLocal": 0,
        "totalPages": 1,
        "fetchInterval": 24,
        "nextUpdate": "2026-12-31T00:00:00.000Z",
        "color": ((28, 72, 92), (226, 178, 74)),
        "chapter_count": 12,
        "chapter_prefix": "الفصل",
    },
    {
        "id": 2,
        "lang": "zh",
        "path": "synthetic/chinese-mountain",
        "pluginId": "synthetic-fixture",
        "name": "山间晨雾记",
        "cover": "covers/novel-2.png",
        "summary": "用于测试中文标题、作者、搜索与排版的虚构示例小说。",
        "author": "示例作者甲",
        "artist": "示例画师",
        "status": "Completed",
        "genres": "Drama,Slice of Life",
        "inLibrary": 1,
        "isLocal": 0,
        "totalPages": 1,
        "fetchInterval": 0,
        "nextUpdate": None,
        "color": ((42, 82, 56), (208, 224, 196)),
        "chapter_count": 10,
        "chapter_prefix": "第",
    },
    {
        "id": 3,
        "lang": "ja",
        "path": "synthetic/japanese-harbor",
        "pluginId": "synthetic-fixture",
        "name": "港町の小さな時計店",
        "cover": "covers/novel-3.png",
        "summary": "日本語のタイトルと本文表示を確認するための架空サンプル作品です。",
        "author": "架空作家",
        "artist": "架空絵師",
        "status": "Ongoing",
        "genres": "Mystery,Slice of Life",
        "inLibrary": 1,
        "isLocal": 0,
        "totalPages": 1,
        "fetchInterval": 12,
        "nextUpdate": "2026-12-30T12:00:00.000Z",
        "color": ((60, 56, 108), (222, 206, 240)),
        "chapter_count": 10,
        "chapter_prefix": "第話",
    },
    {
        "id": 4,
        "lang": "ko",
        "path": "synthetic/korean-library",
        "pluginId": "synthetic-fixture",
        "name": "별빛 아래 도서관",
        "cover": "covers/novel-4.png",
        "summary": "한국어 제목, 정렬, 검색을 검증하기 위한 가상 테스트 소설입니다.",
        "author": "가상 작가",
        "artist": "가상 일러스트",
        "status": "Licensed",
        "genres": "Fantasy,Mystery",
        "inLibrary": 1,
        "isLocal": 1,
        "totalPages": 1,
        "fetchInterval": 0,
        "nextUpdate": None,
        "color": ((96, 48, 72), (242, 210, 224)),
        "chapter_count": 8,
        "chapter_prefix": "화",
    },
    {
        "id": 5,
        "lang": "en",
        "path": "synthetic/chronicle-5000",
        "pluginId": "synthetic-fixture",
        "name": "The Synthetic 5000-Chapter Chronicle",
        "cover": "covers/novel-5.png",
        "summary": "A synthetic 5,000-chapter novel used for scrolling, ordering, pagination, mark-previous, and filter parity.",
        "author": "Fixture Author",
        "artist": "Fixture Artist",
        "status": "Ongoing",
        "genres": "Adventure,Sci-Fi",
        "inLibrary": 1,
        "isLocal": 0,
        "totalPages": 10,
        "fetchInterval": 24,
        "nextUpdate": "2027-01-01T00:00:00.000Z",
        "color": ((34, 52, 86), (168, 206, 240)),
        "chapter_count": 5000,
        "chapter_prefix": "Chapter",
    },
    {
        "id": 6,
        "lang": "en",
        "path": "synthetic/not-in-library",
        "pluginId": "synthetic-fixture",
        "name": "Unlisted Browse Entry",
        "cover": "covers/novel-6.png",
        "summary": "Synthetic browse-only novel not added to the library.",
        "author": "Browse Tester",
        "artist": None,
        "status": "Unknown",
        "genres": "Comedy",
        "inLibrary": 0,
        "isLocal": 0,
        "totalPages": 1,
        "fetchInterval": 0,
        "nextUpdate": None,
        "color": ((88, 88, 88), (210, 210, 210)),
        "chapter_count": 3,
        "chapter_prefix": "Entry",
    },
]

SYNTHETIC_CATEGORIES = [
    (1, "Default", 1),
    (2, "Local", 2),
    (3, "Reading Now", 3),
    (4, "Multilingual", 4),
    (5, "Long Runs", 5),
]

SYNTHETIC_NOVEL_CATEGORIES = [
    (1, 3, 1),
    (1, 4, 0),
    (2, 4, 1),
    (3, 4, 0),
    (4, 2, 0),
    (4, 4, 0),
    (5, 3, 0),
    (5, 5, 1),
]

SYNTHETIC_REPOSITORIES = [
    (1, "https://example.invalid/lnreader-plugins/plugins.min.json", 1),
    (2, "https://example.invalid/disabled-plugins/plugins.min.json", 0),
]


def _render_chapter_html(template: str, novel: dict, chapter_num: int) -> str:
    """Stamp chapter number and novel title onto a template from fixture_pages/."""
    label = f"{novel['chapter_prefix']} {chapter_num}"
    rendered = re.sub(r"<h1>.*?</h1>", f"<h1>{label}</h1>", template, count=1, flags=re.DOTALL)
    rendered = re.sub(r"<title>.*?</title>", f"<title>{novel['name']} — {label}</title>", rendered, count=1, flags=re.DOTALL)
    return rendered


def build_fixture(out_dir: Path, write_all_html: bool = False) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    db_path = out_dir / "lnreader.db"
    if db_path.exists():
        db_path.unlink()

    covers_dir = out_dir / "covers"
    chapters_dir = out_dir / "chapters"
    covers_dir.mkdir(parents=True, exist_ok=True)
    chapters_dir.mkdir(parents=True, exist_ok=True)

    migrations = load_drizzle_migrations()
    triggers = load_triggers_sql()
    templates = {lang: load_fixture_page_template(lang) for lang in ("ar", "zh", "ja", "ko", "en")}

    conn = sqlite3.connect(str(db_path))
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA foreign_keys = ON")

    conn.execute(
        """CREATE TABLE IF NOT EXISTS __drizzle_migrations (
            id integer PRIMARY KEY AUTOINCREMENT,
            hash text NOT NULL,
            created_at numeric,
            name text,
            applied_at text
        )"""
    )
    for name, created_at, sql_text in migrations:
        for stmt in sql_text.split("--> statement-breakpoint"):
            stmt = stmt.strip()
            if stmt:
                conn.execute(stmt)
        conn.execute(
            "INSERT INTO __drizzle_migrations (hash, created_at, name, applied_at) VALUES (?, ?, ?, ?)",
            ("", created_at, name, "2026-01-01 00:00:00"),
        )

    for stmt in triggers:
        conn.execute(stmt)

    conn.executemany(
        "INSERT INTO Category (id, name, sort) VALUES (?, ?, ?)",
        SYNTHETIC_CATEGORIES,
    )
    conn.executemany(
        "INSERT INTO Repository (id, url, enabled) VALUES (?, ?, ?)",
        SYNTHETIC_REPOSITORIES,
    )

    for novel in SYNTHETIC_NOVELS:
        conn.execute(
            """INSERT INTO Novel
               (id, path, pluginId, name, cover, summary, author, artist, status, genres,
                inLibrary, isLocal, totalPages, fetchInterval, nextUpdate)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                novel["id"],
                novel["path"],
                novel["pluginId"],
                novel["name"],
                novel["cover"],
                novel["summary"],
                novel["author"],
                novel["artist"],
                novel["status"],
                novel["genres"],
                novel["inLibrary"],
                novel["isLocal"],
                novel["totalPages"],
                novel["fetchInterval"],
                novel["nextUpdate"],
            ),
        )
        write_solid_png(
            out_dir / novel["cover"],
            120,
            160,
            novel["color"][0],
            novel["color"][1],
        )

        rows = []
        read_updates = []
        count = novel["chapter_count"]
        nid = novel["id"]
        for i in range(1, count + 1):
            day = ((i - 1) % 28) + 1
            month = (((i - 1) // 28) % 12) + 1
            year = 2025 + ((i - 1) // 336)
            rel_time = f"{year:04d}-{month:02d}-{day:02d}T10:00:00.000Z"
            upd_time = f"{year:04d}-{month:02d}-{day:02d}T12:00:00.000Z" if i % 3 == 0 else None
            # Novel 3 (non-local Japanese) has 0 downloaded chapters so downloaded filter excludes it.
            # Novel 4 (local Korean) has 0 downloaded chapters too, verifying isLocal=1 counts as downloaded.
            # Novel 2 (Chinese) has all chapters read so unread (never read) filter excludes it.
            # Novel 3 (Japanese) has 0 read chapters so lastReadAt stays NULL.
            is_downloaded = 0 if nid in (3, 4) else (1 if (i <= 3 or (count == 5000 and i in (100, 2500, 5000))) else 0)
            bookmark = 1 if (i == 2 or (count == 5000 and i == 2500)) else 0
            page = str(((i - 1) // 500) + 1) if count == 5000 else "1"
            progress = 42 if (i == 6 and nid != 3) else None
            scanlator = "FixtureTL" if i % 2 == 0 else None
            rows.append(
                (
                    nid,
                    f"{novel['path']}/ch-{i}",
                    f"{novel['chapter_prefix']} {i}",
                    rel_time,
                    bookmark,
                    1,  # inserted unread; UPDATE below sets read state so trigger fills lastReadAt
                    None,
                    is_downloaded,
                    upd_time,
                    float(i),
                    page,
                    i - 1,
                    progress,
                    scanlator,
                    0,
                )
            )
            should_mark_read = (nid == 2) or (nid in (1, 4, 5, 6) and i <= min(5, count // 3))
            if should_mark_read:
                read_time = f"{year:04d}-{month:02d}-{day:02d}T18:30:00.000Z"
                read_updates.append((0, read_time, 100, 180, nid, f"{novel['path']}/ch-{i}"))
        conn.executemany(
            """INSERT INTO Chapter
               (novelId, path, name, releaseTime, bookmark, unread, readTime,
                isDownloaded, updatedTime, chapterNumber, page, position,
                progress, scanlator, timeSpent)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            rows,
        )
        if read_updates:
            conn.executemany(
                """UPDATE Chapter
                   SET unread = ?, readTime = ?, progress = ?, timeSpent = ?
                   WHERE novelId = ? AND path = ?""",
                read_updates,
            )

        novel_ch_dir = chapters_dir / str(novel["id"])
        novel_ch_dir.mkdir(parents=True, exist_ok=True)
        tpl = templates[novel["lang"]]
        for i in range(1, count + 1):
            if write_all_html or i <= 3 or (count == 5000 and i in (100, 2500, 5000)):
                (novel_ch_dir / f"{i}.html").write_text(
                    _render_chapter_html(tpl, novel, i),
                    encoding="utf-8",
                )

    conn.executemany(
        "INSERT INTO NovelCategory (novelId, categoryId, pinned) VALUES (?, ?, ?)",
        SYNTHETIC_NOVEL_CATEGORIES,
    )
    conn.commit()
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
    counts = {
        "categories": conn.execute("SELECT COUNT(*) FROM Category").fetchone()[0],
        "novels": conn.execute("SELECT COUNT(*) FROM Novel").fetchone()[0],
        "chapters": conn.execute("SELECT COUNT(*) FROM Chapter").fetchone()[0],
        "novel_5000_chapters": conn.execute("SELECT COUNT(*) FROM Chapter WHERE novelId = 5").fetchone()[0],
        "novel_categories": conn.execute("SELECT COUNT(*) FROM NovelCategory").fetchone()[0],
        "repositories": conn.execute("SELECT COUNT(*) FROM Repository").fetchone()[0],
        "migrations_applied": conn.execute("SELECT COUNT(*) FROM __drizzle_migrations").fetchone()[0],
    }
    conn.close()

    settings_src = MEASURE_DIR / "fixtures" / "settings.json"
    settings_dst = out_dir / "settings.json"
    settings_dst.write_text(settings_src.read_text(encoding="utf-8"), encoding="utf-8")

    manifest = {
        "baseline_commit": "40443a6c",
        "integrity_check": integrity,
        "counts": counts,
        "db_sha256": sha256_file(db_path),
        "settings_sha256": sha256_file(settings_dst),
        "covers_sha256": dump_file_tree_hashes(covers_dir),
        "chapters_sha256": dump_file_tree_hashes(chapters_dir),
        "scripts_present": ["ar", "zh", "ja", "ko", "en"],
    }
    (out_dir / "fixture_manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Build deterministic synthetic LNReader fixture.")
    parser.add_argument("--out", required=True, help="Output directory for fixture files.")
    parser.add_argument("--all-html", action="store_true", help="Write HTML files for every chapter.")
    args = parser.parse_args()
    manifest = build_fixture(Path(args.out), write_all_html=args.all_html)
    print(json.dumps(manifest, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
