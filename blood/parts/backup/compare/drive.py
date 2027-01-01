#!/usr/bin/env python3
"""Backs up and restores on the screens of LNReader and of this app on an emulator, and writes down what each did.

  python3 drive.py lnreader|blood <output folder> --serial emulator-5554 [--only STEP,STEP] [--theirs create.zip] [--package NAME]

Needs a rooted emulator with the app and streamer/ installed; the app's own data and the zip files in Downloads are
wiped. LNReader is its x86_64 release build of the reference commit, this app its debug build unless `--package` names another. The backups come from
make_backups.py. Every step gives one entry of steps.json; its pictures and everything the app then held go beside it.
"""

import argparse
import hashlib
import importlib.util
import io
import json
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import make_backups

there = Path(__file__).resolve().parents[2] / "tasks/compare/drive.py"
spec = importlib.util.spec_from_file_location("tasks_drive", there)
tasks_drive = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tasks_drive)

TABLES = ("Novel", "Chapter", "Category", "NovelCategory", "Repository")
EVERY = ["Every 6 hours", "Every 12 hours", "Daily", "Every 2 days", "Weekly", "Off"]
ENDED = re.compile("Failed|Restored|Backup created")
STEPS = {}


def step(f):
    STEPS[f.__name__.replace("_", " ")] = f
    return f


def plain(v):
    """One app writes 4 where the other writes 4.0."""
    if isinstance(v, dict):
        return {k: plain(x) for k, x in v.items()}
    if isinstance(v, list):
        return [plain(x) for x in v]
    return int(v) if isinstance(v, float) and v.is_integer() else v


def hashed(v) -> str:
    return hashlib.sha256(v if isinstance(v, bytes) else json.dumps(v, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def contents(data: bytes, above: str = "") -> dict:
    """Every file of a backup and of the zip files in it."""
    out = {}
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for name in sorted(z.namelist()):
            part = z.read(name)
            if name.endswith(".zip"):
                out |= contents(part, f"{above}{name}/")
            elif name.endswith(".json"):
                out[above + name] = plain(json.loads(part))
                if name == "Setting.json":  # Its values are often JSON texts themselves.
                    out[name] = {k: plain(json.loads(v)) if isinstance(v, str) and v[:1] in ("{", "[") else v for k, v in out[name].items()}
            else:
                out[above + name] = hashed(part)
    out.get("Version.json", {}).pop("appVersion", None)
    return out


class Pad(tasks_drive.Crew):
    def __init__(self, app: str, serial: str, out: Path, backups: Path, theirs: str, package: str = ""):
        super().__init__(app, serial, out, None)
        if package:
            self.files, self.tasks_db = (p.replace(self.package, package) for p in (self.files, self.tasks_db))
            self.package = package
        self.backups, self.theirs = backups, theirs
        self.own = f"/sdcard/Android/data/{self.package}/files"

    def find(self, words: str, seconds: float = 15, near: str = "") -> dict:
        """A button may say more after its name and a comma."""
        end = time.time() + seconds
        while True:
            all = [n for n in self.nodes() if n["words"] == words or n["words"].startswith(words[:-1] if words.endswith("*") else words + ", ")]
            if all:
                return sorted(all, key=lambda n: not n["tap"])[0]
            if time.time() > end:
                self.picture("lost")
                raise RuntimeError(f"no {words!r} on the screen: {self.words()}")

    def shows(self, words: str) -> bool:
        return any(n["words"] == words or n["words"].startswith(words + ", ") for n in self.nodes())

    def fresh(self) -> None:
        self.stop()
        self.sh(f"pm clear {self.package}; pm grant {self.package} android.permission.POST_NOTIFICATIONS; rm -rf /sdcard/Documents/Autos")
        self.open()
        for _ in range(20):
            on = next((w for w in ("Complete", "Later", "Next") if self.shows(w)), None)
            if on:
                self.tap(on)
            elif self.shows("Library"):
                return
            time.sleep(1)
        raise RuntimeError(f"the first pages did not end: {self.words()}")

    def backup_page(self) -> None:
        self.open()
        if not self.shows("Restore backup"):
            for w in ("More", "Settings", "Backup"):
                self.tap(w)
        time.sleep(1)

    def ending(self, title: str, before: str = "") -> str:
        """What the notification says once the task is over."""
        last = [""]

        def over():
            said = [n["big"] or n["text"] for n in self.notices() if n["title"] == title and ENDED.match(n["text"])]
            last[0] = next((s for s in said if s != before), "")  # The one before may still be there.
            return last[0]
        self.until(over, 90, title)
        return last[0]

    def until(self, test, seconds: float = 60, why: str = "") -> None:
        end = time.time() + seconds
        while not test():
            if time.time() > end:
                self.picture("late")
                raise RuntimeError(f"waited {seconds} s for {why}: {self.words()}")
            time.sleep(0.4)

    def place(self, root: str) -> None:
        """Opens a place of Android's file picker."""
        time.sleep(2)
        self.tap("Show roots")
        self.find(root)
        # The page behind the list may name the same place, further to the right.
        b = min((n["box"] for n in self.nodes() if n["words"].startswith(root.rstrip("*"))), key=lambda b: b[0])
        self.sh(f"input tap {(b[0] + b[2]) // 2} {(b[1] + b[3]) // 2}")
        time.sleep(2)

    def start(self, file: Path) -> None:
        """Alone in Downloads, because the picker shows only what fits."""
        self.sh("rm -f /sdcard/Download/*.zip")
        subprocess.run(["adb", "-s", self.serial, "push", str(file), "/sdcard/Download/"], check=True, capture_output=True)
        self.sh("content call --uri content://media --method scan_volume --arg external_primary")
        self.backup_page()
        self.tap("Restore backup")
        self.place("Downloads")
        self.tap(file.name)

    def restore(self, file: Path, before: str = "") -> str:
        self.start(file)
        return self.ending("Local Restore", before)

    def held(self, name: str) -> dict:
        """Everything the closed app holds, kept whole beside steps.json."""
        self.stop()
        found = {}
        with tempfile.TemporaryDirectory() as t:
            for end in ("", "-wal", "-shm"):
                data = self.raw(f"cat {self.files}/SQLite/lnreader.db{end} 2>/dev/null")
                if data:
                    (Path(t) / f"a.db{end}").write_bytes(data)
            db = sqlite3.connect(Path(t) / "a.db")
            db.row_factory = sqlite3.Row
            for table in TABLES:
                found[table] = plain([dict(r) for r in db.execute(f'SELECT * FROM "{table}" ORDER BY id')])
            db.close()
        sums = self.sh(f"cd {self.own} && find . -type f ! -path './Backups/*' -exec md5sum {{}} +").splitlines()
        found["files"] = dict(sorted(l.split("  ./", 1)[::-1] for l in sums if "  ./" in l))
        found["last read"] = {k: plain(json.loads(v)) for k, v in sorted(self.kept().items()) if k.startswith("LAST_READ_PREFIX")}
        (self.out / f"{name}.held.json").write_text(json.dumps(found, ensure_ascii=False, indent=1, sort_keys=True).replace(self.package, "APP"))
        return {k: {"count": len(v), "sha256": hashed(json.loads(json.dumps(v, ensure_ascii=False).replace(self.package, "APP")))} for k, v in found.items()}

    def whole(self, name: str, data: bytes) -> dict:
        """Everything in a backup, kept whole beside steps.json; the recorded row has only the hash of a large part."""
        (self.out / f"{name}.zip").write_bytes(data)
        inside = contents(data)
        (self.out / f"{name}.contents.json").write_text(json.dumps(inside, ensure_ascii=False, indent=1, sort_keys=True))
        return {k: v if len(json.dumps(v)) < 300 else {"sha256": hashed(v)} for k, v in inside.items()}

    def jobs(self) -> list[dict]:
        """The app's jobs with the hours until each is due."""
        out = []
        for block in re.split(r"\n  (?=JOB )", self.sh("dumpsys jobscheduler"))[1:]:
            head = re.match(r"JOB #?(?:(\S+):)?u0a\d+/(\d+)", block)
            if f"{self.package}/" not in block.split("\n")[0] or not head:
                continue
            due = re.search(r"(?:PERIODIC: interval|Minimum latency)[=:] ?\+(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?", block)
            d, h, m = (int(x or 0) for x in due.groups()) if due else (0, 0, 0)
            out.append({"space": head[1], "id": head[2], "hours": round(d * 24 + h + m / 60)})
        return out

    def six_hours_later(self) -> None:
        """Moves the clock past the next backup and has Android run the app's jobs."""
        self.sh("date -s @$(($(date +%s)+22000)); am broadcast -a android.intent.action.TIME_SET")
        time.sleep(2)
        for j in self.jobs():
            self.sh(f"cmd jobscheduler run -f {'-n ' + j['space'] if j['space'] else ''} {self.package} {j['id']}")

    def every(self, name: str) -> None:
        self.tap("Automatic backup frequency")
        self.tap(name)

    def backups_in(self, folder: str) -> list[str]:
        return self.sh(f"ls {folder} 2>/dev/null").split()


# ---- the steps, in this order, each in an app without data ----

def restored(p: Pad, name: str) -> dict:
    return {"said": p.restore(p.backups / f"{name}.zip")} | p.held(f"restore-{name}")


@step
def newer(p: Pad) -> dict:
    return restored(p, "newer")


@step
def legacy(p: Pad) -> dict:
    return restored(p, "legacy")


@step
def broken(p: Pad) -> dict:
    return restored(p, "broken")


@step
def plugin(p: Pad) -> dict:
    out = restored(p, "plugin")
    return out | {"installed": p.installed(), "code": p.code()}


@step
def merged(p: Pad) -> dict:
    first = p.restore(p.backups / "other.zip")
    return {"first": first, "said": p.restore(p.backups / "full.zip", first)} | p.held("merged")


@step
def restore(p: Pad) -> dict:
    return restored(p, "full")


@step
def resumed(p: Pad) -> dict:
    """Without a network, the chapter read last before the backup was made, and then a downloaded one of a novel that was there before the restore."""
    p.restore(p.backups / "full.zip", p.restore(p.backups / "other.zip"))
    p.stop()
    p.sh("settings put secure immersive_mode_confirmations confirmed; cmd connectivity airplane-mode enable")
    out = {}
    try:
        for name, words in (("read last", "Continue reading*"), ("downloaded", "Chapter 1")):
            p.open()
            p.tap("Long Runs")
            p.tap("The Synthetic 5000-Chapter Chronicle")
            time.sleep(3)
            if name == "downloaded":
                p.sh("input swipe 540 1900 540 900 1500")
                time.sleep(4)  # A tap on a list that still moves only stops it.
            out[name] = p.find(words)["words"].split(", ")[0]
            p.tap(words)
            time.sleep(4)
            p.picture(name.replace(" ", "-"))
            p.stop()
    finally:
        p.sh("cmd connectivity airplane-mode disable")
    return out


@step
def create(p: Pad) -> dict:
    p.restore(p.backups / "full.zip")
    p.sh("rm -f /sdcard/Download/*.zip")
    p.backup_page()
    p.tap("Create backup")
    p.picture("contents")
    offered = [n["words"] for n in p.nodes() if n["tap"] and n["words"] and n["package"] == p.package]
    p.tap("Backup")
    p.place("Downloads")
    p.tap("Save" if p.shows("Save") else "SAVE")
    said = p.ending("Local Backup")
    names = p.backups_in("/sdcard/Download")
    return {"offered": [w for w in offered if w in ("Select all", "Library data", "Settings", "Plugins", "Downloaded chapters")],
            "said": said, "name": [re.sub(r"\d", "0", n) for n in names], "contents": p.whole("create", p.raw(f"cat /sdcard/Download/{names[0]}"))}


@step
def theirs(p: Pad) -> dict:
    """The backup the other app's `create` wrote."""
    if not p.theirs:
        return {}
    return {"said": p.restore(Path(p.theirs))} | p.held("theirs")


@step
def streamed(p: Pad) -> dict:
    p.sh("logcat -c")
    p.backup_page()
    p.tap("Restore backup")
    p.place("Streamer")
    p.tap("full.zip")
    said = p.ending("Local Restore")
    if "streamed full.zip" not in p.sh("logcat -d -s Streamer"):
        raise RuntimeError("the file did not come through the pipe")
    left = p.sh(f"find {p.own}/../cache {p.files}/../cache -name '*.zip' 2>/dev/null").split()
    return {"said": said, "copies left": len(left)} | p.held("streamed")


@step
def paused(p: Pad) -> dict:
    """Resumed from the Task Queue, once the work that was under way has ended. LNReader, which runs without
    translation on an x86_64 emulator, is done with the 200,000 chapters before its notification is open."""
    if p.app == "lnreader":
        return {}
    p.start(p.backups / "long.zip")
    p.until(lambda: any(r["state"] == "running" for r in p.rows()), 20, "a restore at work")
    p.shade("Pause")
    p.until(lambda: p.rows()[0]["state"] == "paused", 20, "a paused restore")
    time.sleep(10)
    out = {"paused": p.states()}
    p.back(), p.back()
    p.tap("Task Queue*")  # Now on the More page, where another tap on More opens the settings.
    p.tap("Resume")
    out["said"] = p.ending("Local Restore")
    p.stop()
    out["holds"] = p.sql("lnreader.db", "SELECT json_object('novels', (SELECT count(*) FROM Novel), 'chapters', (SELECT count(*) FROM Chapter), 'paths', (SELECT count(DISTINCT novelId || ' ' || path) FROM Chapter));")
    return out


@step
def frequency(p: Pad) -> dict:
    p.backup_page()
    out = {"at first": [p.find("Automatic backup frequency")["words"].partition(", ")[2], p.jobs()]}
    for name in EVERY:
        p.every(name)
        time.sleep(1)
        out[name] = [j["hours"] for j in p.jobs()]
    p.picture("frequency")
    return out


@step
def some_contents(p: Pad) -> dict:
    """A backup by the clock without plugins and downloads, into the app's own folder."""
    p.restore(p.backups / "full.zip")
    p.backup_page()
    p.tap("Automatic backup contents")
    p.tap("Plugins")
    p.tap("Downloaded chapters")
    p.picture("some-contents")
    p.tap("Save")
    p.every("Every 6 hours")
    p.six_hours_later()
    said = p.ending("Local Backup")
    names = p.backups_in(f"{p.own}/Backups")
    p.backup_page()
    p.sh("input swipe 540 1900 540 700 300")
    time.sleep(1)
    last = [w for w in p.words() if w.startswith("Last auto")]
    p.picture("last-backup")
    return {"said": said, "names": [re.sub(r"\d+", "<ms>", n) for n in names], "last": last,
            "contents": p.whole("some-contents", p.raw(f"cat {p.own}/Backups/{names[0]}"))}


@step
def folder(p: Pad) -> dict:
    p.sh("mkdir -p /sdcard/Documents/Autos")
    p.backup_page()
    p.every("Every 6 hours")
    before = p.find("Automatic backup location")["words"].partition(", ")[2].replace(p.package, "APP")
    p.tap("Automatic backup location")
    time.sleep(2)
    if not p.shows("Documents"):
        p.tap("Show roots")
        p.tap("sdk_gphone*")
    p.tap("Documents")
    p.tap("Autos")
    p.tap("Use this folder" if p.shows("Use this folder") else "USE THIS FOLDER")
    p.tap("Allow" if p.shows("Allow") else "ALLOW")
    time.sleep(2)
    after = p.find("Automatic backup location")["words"].partition(", ")[2]
    p.six_hours_later()
    p.ending("Local Backup")
    return {"before": before, "after": after, "own folder": p.backups_in(f"{p.own}/Backups"),
            "chosen folder": [re.sub(r"\d+", "<ms>", n) for n in p.backups_in("/sdcard/Documents/Autos")]}


def main() -> int:
    a = argparse.ArgumentParser()
    a.add_argument("app", choices=("lnreader", "blood")), a.add_argument("out"), a.add_argument("--serial", required=True)
    a.add_argument("--only", default=""), a.add_argument("--theirs", default=""), a.add_argument("--package", default="")
    a = a.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    make_backups.make(out / "backups")
    p = Pad(a.app, a.serial, out, out / "backups", a.theirs, a.package)
    subprocess.run(["adb", "-s", a.serial, "root"], check=True, capture_output=True)
    subprocess.run(["adb", "-s", a.serial, "wait-for-device"], check=True)
    kept = out / "steps.json"
    all = json.loads(kept.read_text()) if kept.exists() else {}
    bad = 0
    for name in a.only.split(",") if a.only else STEPS:
        began = time.time()
        try:
            p.fresh()
            all[name] = STEPS[name](p)
        except Exception as e:
            all[name], bad = {"failed": repr(e)}, bad + 1
        kept.write_text(json.dumps(all, ensure_ascii=False, indent=1) + "\n")
        print(f"{name}: {time.time() - began:.0f} s {all[name].get('failed', '')}", flush=True)
    return min(bad, 1)


if __name__ == "__main__":
    sys.exit(main())
