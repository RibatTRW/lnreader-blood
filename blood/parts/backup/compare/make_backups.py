#!/usr/bin/env python3
"""Makes the backups drive.py restores, all of made-up novels: python3 make_backups.py <output folder>

full.zip     what LNReader writes for the library of measure/build_fixture.py
legacy.zip   the same in LNReader's first format
newer.zip    the same, said to be of format 3
broken.zip   the same with one novel, the categories and the settings that cannot be read
plugin.zip   the same with the plugin its novels come from
long.zip     only its longest novel, 40 times, which takes long enough to pause
other.zip    two of its novels under other ids, with other names, progress and categories, to restore before full.zip
"""

import io
import json
import sqlite3
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "measure"))
from build_fixture import build_fixture

FLAGS = {"inLibrary", "isLocal", "bookmark", "unread", "isDownloaded"}
SETTINGS = {"IS_ONBOARDED": True, "AVAILABLE_PLUGINS": "[]", "PLUGIN_REPOSITORY_CACHE": "{}"}
PLUGIN = {"id": "synthetic-fixture", "name": "Synthetic", "version": "1.0.0", "lang": "English", "site": "https://synthetic.example", "url": "https://synthetic.example/index.js", "iconUrl": ""}
CODE = """exports.default = {
  id: 'synthetic-fixture', name: 'Synthetic', site: 'https://synthetic.example', version: '1.0.0', icon: 'icon.png',
  popularNovels: async () => [], searchNovels: async () => [], parseNovel: async path => ({ path, name: 'Made up', chapters: [] }),
  parseChapter: async () => '<p>Made up.</p>',
};
"""
MANIFEST = {"appVersion": "2.1.5", "formatVersion": 2, "sections": {"library": True, "settings": True, "plugins": True, "downloadedFiles": True}}


def packed(files: dict) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(name, data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    return out.getvalue()


def read(folder: Path):
    """The fixture as LNReader writes it: the files of the backup, and those of the chapters by their place in it."""
    db = sqlite3.connect(folder / "lnreader.db")
    db.row_factory = sqlite3.Row

    def rows(query, *args):
        return [{k: bool(v) if k in FLAGS and v is not None else v for k, v in dict(r).items()} for r in db.execute(query, args)]
    files, chapters = {"Version.json": MANIFEST}, {}
    for novel in rows("SELECT * FROM Novel ORDER BY id"):
        id = novel["id"]
        novel["cover"] = "/covers/" + novel["cover"].rsplit("/", 1)[1]
        novel["chapters"] = rows("SELECT * FROM Chapter WHERE novelId = ? ORDER BY id", id)
        for c in novel["chapters"]:
            page = folder / f"chapters/{id}/{c['position'] + 1}.html"
            if page.exists():
                chapters[f"{novel['pluginId']}/{id}/{c['id']}/index.html"] = page.read_bytes()
        files[f"NovelAndChapters/{id}.json"] = novel
        files[f"Covers/{id}"] = (folder / f"covers/novel-{id}.png").read_bytes()
    links = rows("SELECT * FROM NovelCategory ORDER BY id")
    files["Category.json"] = [c | {
        "novelIds": [l["novelId"] for l in links if l["categoryId"] == c["id"]],
        "pinnedNovelIds": [l["novelId"] for l in links if l["categoryId"] == c["id"] and l["pinned"]],
    } for c in rows("SELECT * FROM Category ORDER BY id")]
    return files | {"Setting.json": SETTINGS, "Plugins.json": []}, chapters


def other(files: dict) -> dict:
    out = {"Version.json": MANIFEST}
    for id, old in ((1, 5), (2, 3)):
        novel = dict(files[f"NovelAndChapters/{old}.json"])
        novel |= {"id": id, "name": "Kept " + novel["name"], "summary": "From before.", "chapters": [
            c | {"id": id * 100 + n, "novelId": id, "name": "Kept " + c["name"], "progress": 50 + n, "bookmark": n % 2 == 1, "isDownloaded": False}
            for n, c in enumerate(novel["chapters"][:10])]}
        out |= {f"NovelAndChapters/{id}.json": novel, f"Covers/{id}": files[f"Covers/{old}"]}
    out["Category.json"] = [
        {"id": 1, "name": "Default", "sort": 1, "novelIds": [], "pinnedNovelIds": []},
        {"id": 2, "name": "Local", "sort": 2, "novelIds": [], "pinnedNovelIds": []},
        {"id": 3, "name": "Mine", "sort": 3, "novelIds": [2], "pinnedNovelIds": [2]},
        {"id": 4, "name": "Long Runs", "sort": 4, "novelIds": [1, 2], "pinnedNovelIds": [1]},
    ]
    nothing = packed({".lnreader-empty-section": b""})
    return out | {"Setting.json": SETTINGS, "Plugins.json": [], "plugins.zip": nothing, "novel-files.zip": nothing}


def long(files: dict) -> dict:
    novel = max((v for k, v in files.items() if k.startswith("NovelAndChapters/")), key=lambda n: len(n["chapters"]))
    out = {"Version.json": MANIFEST | {"sections": {"library": True, "settings": False, "plugins": False, "downloadedFiles": False}}, "Category.json": []}
    for id in range(1, 41):
        chapters = [c | {"id": id * 10000 + n, "novelId": id, "isDownloaded": False} for n, c in enumerate(novel["chapters"])]
        out[f"NovelAndChapters/{id}.json"] = novel | {"id": id, "path": f"long/{id}", "name": f"Long {id}", "cover": None, "chapters": chapters}
    return out


def make(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as t:
        build_fixture(Path(t))
        files, chapters = read(Path(t))
    full = files | {"plugins.zip": packed({".lnreader-empty-section": b""}), "novel-files.zip": packed(chapters)}
    legacy = {k: v for k, v in files.items() if k != "Version.json"}
    made = {
        "full": full,
        "legacy": legacy | {"Version.json": {"version": "2.1.5"}, "download.zip": packed({"Novels/" + k: v for k, v in chapters.items()})},
        "newer": full | {"Version.json": {"formatVersion": 3}},
        "broken": full | {name: b"{not valid json" for name in ("NovelAndChapters/3.json", "Category.json", "Setting.json")},
        "plugin": full | {"Plugins.json": [PLUGIN], "plugins.zip": packed({f"{PLUGIN['id']}/index.js": CODE.encode()})},
        "other": other(files),
        "long": long(files),
    }
    for name, parts in made.items():
        (out / f"{name}.zip").write_bytes(packed(parts))


if __name__ == "__main__":
    make(Path(sys.argv[1]))
