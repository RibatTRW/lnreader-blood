#!/usr/bin/env python3
"""Queues the same work in LNReader and in this app on an emulator, disturbs it, and writes down what each did.

  python3 drive.py lnreader|blood <output folder> --serial emulator-5554 [--only STEP,STEP]

Needs a rooted emulator with the app installed and with animations on, without which LNReader's menus open unseen; the app's own data is wiped. LNReader is its x86_64 release build of
the reference commit, this app its debug build. The site and its four sources are made up and run on this computer.
Every step gives one entry of steps.json; pictures of the screens go beside it. LNReader's work is started on its
screens. So are this app's updates; the rest goes through its debug build's receiver, as the screens that will start it
belong to parts that do not exist yet, and a stand-in takes the place of downloads, EPUB files and backups until those parts exist.
"""

import argparse
import base64
import contextlib
import json
import re
import subprocess
import sys
import time
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "plugins/compare"))
from drive import Phone
from shop import Shop

SOURCES = {"river": "River", "hill": "Hill", "lake": "Lake", "moor": "Moor"}
CODE = """const { fetchApi } = require('@libs/fetch');
const get = async path => {
  const r = await fetchApi('SITE/' + path);
  if (!r.ok) throw new Error('The site said ' + r.status);
  return r;
};
exports.default = {
  id: 'ID', name: 'NAME', site: 'SITE/site/ID', version: '1.0.0', icon: 'icon.png',
  popularNovels: async () => [], searchNovels: async () => (await get('search/ID')).json(),
  parseNovel: async path => (await get('novel/' + path)).json(),
  parseChapter: async path => (await get('chapter/' + path)).text(),
};
"""
MANY = ["DOWNLOAD_CHAPTER", "IMPORT_EPUB", "EXPORT_EPUB", "MIGRATE_NOVEL"]
ALONE = ["UPDATE_LIBRARY"] + [f"{p}_{w}" for p in ("LOCAL", "DRIVE", "SELF_HOST", "WEBDAV", "S3") for w in ("BACKUP", "RESTORE")]
STEPS = {}


def step(f):
    STEPS[f.__name__] = f
    return f


class Site(Shop):
    """Two novels at each source: the library has three chapters of each, the site one more and another name for the first."""

    def __init__(self, port: int):
        self.takes = {}  # Seconds by the first part of a path.
        super().__init__(port=port)

    def listing(self, name: str) -> list:
        return [{"id": i, "name": n, "site": f"{self.site}/site/{i}", "lang": "English", "version": "1.0.0", "url": f"{self.site}/one/{i}.js", "iconUrl": f"{self.site}/icon.png"} for i, n in SOURCES.items()]

    def code(self, id: str, repository: str) -> str:
        return CODE.replace("SITE", self.site).replace("ID", id).replace("NAME", SOURCES[id])

    def page(self, path: str, headers):
        parts = path.split("?")[0].strip("/").split("/")
        time.sleep(self.takes.get(parts[0], 0))
        kind = {"Content-Type": "application/json"}
        if not self.up.get(parts[1] if len(parts) > 1 else "", True):
            return 500, kind, b"{}"
        if parts[0] == "novel":
            chapters = [{"name": f"Chapter {n}" + (" again" if n == 1 else ""), "path": f"{parts[1]}/{parts[2]}/{n}", "chapterNumber": n, "releaseTime": f"2026-05-{n * 7:02}"} for n in range(1, 5)]
            said = {"path": f"{parts[1]}/{parts[2]}", "name": title(parts[1], parts[2]), "summary": "Made up.", "status": "Ongoing", "chapters": chapters}
            return 200, kind, json.dumps(said).encode()
        if parts[0] == "search":
            return 200, kind, json.dumps([{"name": title(parts[1], 9), "path": f"{parts[1]}/9"}]).encode()
        if parts[0] == "chapter":
            return 200, {"Content-Type": "text/html"}, f"<p>Made-up text of {path}</p>".encode()
        return super().page(path, headers)


def title(source: str, n) -> str:
    return f"{SOURCES[source]} Tale {n}"


class Crew(Phone):
    def __init__(self, *args):
        super().__init__(*args)
        self.tasks_db = f"/data/data/{self.package}/databases/lnreader-background-tasks.db" if self.app == "lnreader" else f"{self.files}/SQLite/lnreader-background-tasks.db"

    # ---- the queue, the notifications and what is stored ----

    def rows(self, where: str = "state IN ('queued', 'running', 'paused')") -> list[dict]:
        fields = "id type title state progress progressText checkpoint attempt".split()
        said = self.sh(f"sqlite3 {self.tasks_db}", f"SELECT json_object({', '.join(f'{f!r}, {f}' for f in fields)}) FROM background_tasks WHERE {where} ORDER BY createdAt, rowid;")
        return [json.loads(l) for l in said.splitlines() if l.startswith("{")]

    def states(self) -> list[str]:
        return [f"{r['title']}: {r['state']}" for r in self.rows()]

    def ended(self) -> list[dict]:
        """Every task the store still has, those that are over too."""
        return [{k: r[k] for k in ("title", "state", "progressText", "attempt")} for r in self.rows("1")]

    def notices(self) -> list[dict]:
        """The app's notifications, without the summary Android adds to several."""
        out = []
        for record in re.split(r"\n    NotificationRecord\(", self.sh("dumpsys notification --noredact"))[1:]:
            record = record.split("\n  Snoozed notifications")[0]
            if f"pkg={self.package} " not in record[:400]:
                continue
            extra = dict(re.findall(r"android\.(\w+)=(?:SpannableString|String|Integer|Boolean) \((.*?)\)\n", record))
            if not extra.get("title"):
                continue
            lines = re.findall(r"^ +\[\d+\] (.*)$", record.split("android.textLines")[1].split("android.", 1)[0], re.M) if "android.textLines" in record else []
            flags = re.search(r"flags=([\w|]+)", record)
            out.append({
                "title": extra["title"], "text": extra.get("text", ""), "lines": lines, "big": extra.get("bigText", ""),
                "percent": None if extra.get("progressIndeterminate") == "true" else int(extra.get("progress", 0)) if int(extra.get("progressMax", 0)) else -1,
                "actions": re.findall(r'\[\d+\] "(.*?)" ->', record),
                "stays": bool(flags and "ONGOING" in flags[1]), "channel": (re.search(r"channel=(\w+)", record) or ["", ""])[1],
            })
        return sorted(out, key=lambda n: (n["title"], n["text"]))

    def library(self) -> dict:
        """The rows an update or a migration changes. The days of the prediction follow the clock, so only whether there are any."""
        def ask(query):
            return self.sql("lnreader.db", query)
        return {
            "novels": ask("SELECT json_object('name', name, 'plugin', pluginId, 'path', path, 'inLibrary', inLibrary, 'summary', summary, 'status', status, 'unread', chaptersUnread, 'total', totalChapters, 'next', nextUpdate IS NOT NULL) FROM Novel ORDER BY pluginId, path;"),
            "chapters": ask("SELECT json_object('path', c.path, 'name', c.name, 'unread', c.unread, 'number', c.chapterNumber, 'place', c.position, 'updated', c.updatedTime IS NOT NULL) FROM Chapter c JOIN Novel n ON n.id = c.novelId ORDER BY c.path;"),
        }

    def until(self, test, seconds: float = 60, why: str = "") -> None:
        end = time.time() + seconds
        while not test():
            if time.time() > end:
                self.picture("late")
                raise RuntimeError(f"waited {seconds} s for {why}: {self.rows('1')}")
            time.sleep(0.4)

    def idle(self, seconds: float = 90) -> None:
        self.until(lambda: not self.rows(), seconds, "an empty queue")

    def watch(self, until, seconds: float = 90) -> list[list[str]]:
        """Every state the queue was seen in, one after the other."""
        seen, end = [], time.time() + seconds
        while time.time() < end:
            now = self.states()
            if not seen or seen[-1] != now:
                seen.append(now)
            if until(now):
                return seen
        raise RuntimeError(f"the queue stayed so: {seen[-3:]}")

    @contextlib.contextmanager
    def no_network(self):
        self.sh("svc wifi disable; svc data disable")
        time.sleep(3)
        try:
            yield
        finally:
            self.sh("svc wifi enable; svc data enable")

    def kill(self) -> None:
        self.sh(f"kill -9 $(pidof {self.package})")

    def fresh(self) -> None:
        """An empty queue, the first library and no notification, with the app open."""
        self.stop()
        self.sh("cmd statusbar collapse")
        self.site_as_before()
        self.sh(f"sqlite3 {self.tasks_db}", "DELETE FROM background_tasks;")
        rows = []
        for s, source in enumerate(SOURCES):
            for n in (1, 2):
                id = 10 + s * 2 + n
                rows.append(f"INSERT INTO Novel (id, pluginId, path, name, inLibrary, status) VALUES ({id}, '{source}', '{source}/{n}', '{title(source, n)}', 1, 'Ongoing');")
                rows.append(f"INSERT INTO NovelCategory (novelId, categoryId) VALUES ({id}, 1);")
                rows += [f"INSERT INTO Chapter (id, novelId, path, name, chapterNumber, position, page, releaseTime) VALUES ({id * 10 + c}, {id}, '{source}/{n}/{c}', 'Chapter {c}', {c}, {c - 1}, '1', '2026-05-{c * 7:02}');" for c in (1, 2, 3)]
        self.sh(f"sqlite3 {self.files}/SQLite/lnreader.db", "DELETE FROM Chapter; DELETE FROM NovelCategory; DELETE FROM Novel;" + "".join(rows) + "PRAGMA wal_checkpoint(TRUNCATE);")
        self.owned()
        self.open()

    def owned(self) -> None:
        self.sh(f"for d in {self.files}/SQLite {self.files}/mmkv /data/data/{self.package}/databases; do [ -d $d ] && chown -R $(stat -c %u:%g {self.files}) $d; done")

    def site_as_before(self) -> None:
        self.shop.takes = {}
        self.shop.up = {}

    def setting(self, **changes) -> None:
        """Changes the app's settings while it is closed."""
        now = json.loads(self.kept().get("APP_SETTINGS") or "{}") | changes
        if self.app == "blood":
            said = json.dumps(now).replace("'", "''")
            self.sh(f"sqlite3 {self.files}/SQLite/settings.db", f"INSERT INTO Setting (store, key, value) VALUES ('app', 'APP_SETTINGS', '{said}') ON CONFLICT (store, key) DO UPDATE SET value = excluded.value;")
            return self.owned()
        # MMKV reads its file to the end, and a later value replaces an earlier one.
        def number(n):
            out = b""
            while n > 127:
                out, n = out + bytes([n & 127 | 128]), n >> 7
            return out + bytes([n])
        name = f"{self.files}/mmkv/mmkv.default"
        file, meta = bytearray(self.raw(f"cat {name}")), bytearray(self.raw(f"cat {name}.crc"))
        size = int.from_bytes(meta[28:32], "little")
        value = json.dumps(now).encode()
        value = number(len(value)) + value
        more = number(12) + b"APP_SETTINGS" + number(len(value)) + value
        file = file[:4 + size] + more
        size += len(more)
        page = 4096
        while page < size + 4:
            page *= 2
        file = file.ljust(page, b"\0")
        file[:4] = size.to_bytes(4, "little")
        meta[28:32] = size.to_bytes(4, "little")
        meta[:4] = zlib.crc32(file[4:4 + size]).to_bytes(4, "little")
        self.raw(f"cat > {name}", bytes(file))
        self.raw(f"cat > {name}.crc", bytes(meta))
        self.owned()

    # ---- starting work ----

    def probe(self, *extras: str) -> None:
        self.sh(f"am broadcast -n {self.package}/io.github.ribattrw.lnreaderblood.tasks.ProbeReceiver {' '.join(extras)}")

    def add(self, *payloads: dict) -> None:
        self.probe("--es add", base64.b64encode(json.dumps([json.dumps(p) for p in payloads]).encode()).decode())

    def library_tab(self) -> None:
        """By way of another tab: a press on the open one opens the library's filters."""
        self.tap("More")
        self.tap("Library*")

    def update(self) -> None:
        self.library_tab()
        self.tap("More options")
        self.tap("Update Library")

    def novel(self, name: str) -> None:
        """The page of a novel in the library. This app reads out what stands beside a name with it."""
        if not self.seen("Search library"):
            self.back()
        if not any(w.startswith(name) for w in self.words()):
            self.sh("input swipe 540 1600 540 700 300")
            time.sleep(1)
        self.tap(name + "*")
        time.sleep(1)

    def download(self, source: str) -> None:
        """All three chapters of the first novel of a source."""
        name = title(source, 1)
        id = 11 + list(SOURCES).index(source) * 2
        if self.app == "blood":
            chapters = [{"chapterId": id * 10 + c, "chapterName": f"Chapter {c}", "novelId": id} for c in (1, 2, 3)]
            return self.add({"name": "DOWNLOAD_CHAPTER", "data": {"novelName": name, "novelId": id, "pluginId": source, "chapters": chapters}, "seconds": self.shop.takes.get("chapter", 1)})
        self.novel(name)
        # The bar's buttons have no names; these are where a 1080 pixel wide screen has them.
        self.sh("input tap 895 220")
        time.sleep(1)
        self.tap("All")
        self.back()

    def migrate(self) -> None:
        """River Tale 1 to the novel the source Hill finds."""
        self.novel(title("river", 1))
        self.tap("Migrate")
        self.tap(title("hill", 9))
        self.tap("Migrate")

    # ---- the page ----

    def rest(self, kind: str) -> None:
        """Waits after a pause until the request that was out is over: LNReader refuses to resume a task before that."""
        time.sleep(self.shop.takes[kind] + 2)

    def page(self) -> None:
        self.tap("More")
        self.tap("Task Queue*")

    def menu(self) -> None:
        """The page's three dots, the last button of its bar, to which LNReader gives no name."""
        if self.app == "blood":
            return self.tap("More options")
        bar = [n["box"] for n in self.nodes() if n["tap"] and not n["words"] and n["package"] == self.package and n["box"][3] < 400]
        box = max(bar, key=lambda b: b[2])
        self.sh(f"input tap {(box[0] + box[2]) // 2} {(box[1] + box[3]) // 2}")
        time.sleep(1)

    def picture_of_shade(self, name: str) -> None:
        self.sh("cmd statusbar expand-notifications")
        time.sleep(1.5)
        self.picture(name)
        self.sh("cmd statusbar collapse")

    def shade(self, button: str) -> None:
        """Presses a button of the only notification of the app that has it."""
        self.sh("cmd statusbar expand-notifications")
        time.sleep(1.5)
        for _ in range(3):
            if self.seen(button):
                break
            # A group opens before the notification in it, and Android's own have the same arrow.
            title = self.find(next(n["title"] for n in self.notices() if button in n["actions"]))["box"]
            arrow = min((n["box"] for n in self.nodes() if n["words"] == "Expand"), key=lambda b: abs(b[1] - title[1]))
            self.sh(f"input tap {(arrow[0] + arrow[2]) // 2} {(arrow[1] + arrow[3]) // 2}")
            time.sleep(1)
        self.picture(f"shade-{button.lower()}")
        self.tap(button)
        self.sh("cmd statusbar collapse")
        time.sleep(1)


def loaded(p: Crew) -> list[str]:
    """What the site was asked for since the step began, in order."""
    return [r["path"].strip("/") for r in p.shop.asked[p.since:] if r["path"].startswith(("/novel", "/chapter"))]


# ---- the steps, in this order ----

@step
def begin(p: Crew) -> dict:
    p.stop()
    p.sh(f"pm clear {p.package}")
    p.sh(f"pm grant {p.package} android.permission.POST_NOTIFICATIONS")
    p.open()
    p.tap("Complete")
    time.sleep(3)
    p.repositories(f"{p.shop.site}/one")
    p.plugins()
    p.refresh()
    for name in SOURCES.values():
        p.tap(f"Install {name}")
        time.sleep(2)
    if p.app == "blood":
        p.probe("--ez stand_in true")
    p.fresh()
    p.page()
    p.picture("empty")
    return {"installed": sorted(p.installed()), "empty page": p.words()}


@step
def update(p: Crew) -> dict:
    p.shop.takes["novel"] = 8
    p.shop.up["moor"] = False
    p.update()
    p.until(lambda: any(n["lines"] for n in p.notices()), 20, "a notification with several novels")
    out = {"notification": [{**n, "percent": n["percent"] is not None} for n in p.notices()]}
    p.picture_of_shade("update")
    out["toasts"] = p.toasts(p.idle, 2, 60)
    out["asked"] = sorted(loaded(p))
    time.sleep(1)
    out["after"] = [{**n, "text": re.sub(r"\d+s", "", n["text"])} for n in p.notices()]
    return out | {"library": p.library()}


@step
def from_updates(p: Crew) -> dict:
    """The Updates page starts an update, tells when the last one was, and opens the queue when its tab is pressed again."""
    p.tap("Updates*")
    p.pull()
    p.until(lambda: loaded(p), 20, "the first request")
    p.idle()
    time.sleep(2)
    page = p.words()
    p.picture("updates")
    p.tap("Updates*")
    time.sleep(1)
    return {"updates": page, "pressed again": p.words(), "asked": sorted(loaded(p))}


@step
def downloads(p: Crew) -> dict:
    # LNReader's screens need up to a minute to start them all.
    p.shop.takes["chapter"] = 60 if p.app == "lnreader" else 4
    toasts = p.toasts(lambda: [p.download(s) for s in SOURCES] + [p.download("river")], 2, 3)
    p.shop.takes["chapter"] = 4
    p.page()
    p.sh("input swipe 540 1500 540 1400 200")
    out = {"toasts": toasts, "most at once": max(sum(s.endswith("running") for s in now) for now in p.watch(lambda now: not now, 240))}
    return out


@step
def more(p: Crew) -> dict:
    """The count beside Task Queue on the open More page, until the queue is empty."""
    # LNReader's screens need up to a minute to start them all.
    p.shop.takes["chapter"] = 60 if p.app == "lnreader" else 8
    for s in ("river", "hill", "river"):
        p.download(s)
    p.tap("More")
    p.shop.takes["chapter"] = 4
    out = []
    end = time.time() + 240
    while time.time() < end and (not out or out[-1]):
        now = [n for w in p.words() for n in re.findall(r"(\d+) remaining", w)]
        if not out or out[-1] != now:
            out.append(now)
    return {"remaining": out, "left": p.states()}


@step
def pages(p: Crew) -> dict:
    """The page's own buttons, on work that lasts."""
    p.shop.takes["chapter"] = 60
    for s in ("river", "hill", "river"):
        p.download(s)
    p.page()
    p.until(lambda: sum(r["state"] == "running" for r in p.rows()) == 2, 20, "two at work")
    out = {"page": p.words(), "queue": p.states()}
    p.picture("page")
    p.tap("Cancel " + next(r["title"] for r in p.rows() if title("hill", 1) in r["title"]))
    out["question"] = [w for w in p.words() if "ancel" in w or "eep" in w]
    p.picture("question")
    p.back()
    out["after back"] = p.states()
    p.tap("Pause")
    p.until(lambda: all(r["state"] == "paused" for r in p.rows()), 20, "all paused")
    out["paused"] = {"queue": p.states(), "page": p.words(), "notifications": p.notices()}
    p.picture("paused")
    before = len(p.shop.asked)
    p.rest("chapter")
    out["asked while paused"] = len(p.shop.asked) - before
    p.tap("Resume")
    p.until(lambda: sum(r["state"] == "running" for r in p.rows()) == 2, 20, "two at work again")
    out["resumed"] = p.states()
    p.menu()
    p.picture("menu")
    out["menu"] = [w for w in p.words() if "ancel" in w]
    out["toasts"] = p.toasts(lambda: p.tap("Cancel downloads"), 1)
    p.until(lambda: not p.rows(), 20, "an empty queue")
    time.sleep(1)
    out["cancelled"] = {"page": p.words(), "notifications": p.notices()}
    return out


@step
def cancel_one(p: Crew) -> dict:
    p.shop.takes["novel"] = 6
    p.update()
    p.until(lambda: any(r["state"] == "running" for r in p.rows()), 20, "an update at work")
    p.page()
    name = p.rows()[0]["title"]
    p.tap(f"Cancel {name}")
    question = p.words()
    p.tap("Cancel task")
    p.until(lambda: not p.rows(), 20, "an empty queue")
    return {"question": question, "page": p.words(), "notifications": p.notices()}


@step
def buttons_of_a_notification(p: Crew) -> dict:
    """Both apps ignore Resume while a request is out, so it has to be out for as long in both."""
    p.shop.takes["chapter"] = 60
    p.download("river")
    p.until(lambda: any(r["state"] == "running" and r["checkpoint"] for r in p.rows()), 90, "a finished chapter")
    p.shade("Pause")
    p.until(lambda: p.rows()[0]["state"] == "paused", 20, "a paused task")
    out = {"paused": p.states(), "notification": p.notices()}
    p.shade("Resume")
    time.sleep(3)
    out["Resume at once"] = p.states()
    p.rest("chapter")
    out["notification after the request that was out"] = p.notices()
    p.page()
    p.tap("Resume")
    p.until(lambda: p.rows()[0]["state"] == "running", 20, "a running task")
    out["resumed"] = p.states()
    p.shade("Cancel")
    p.until(lambda: not p.rows(), 20, "an empty queue")
    time.sleep(1)
    return out | {"left": p.notices()}


@step
def resumed(p: Crew) -> dict:
    """A paused download goes on after the chapters it had. Only LNReader asks the site: this app's stand-in logs."""
    p.shop.takes["chapter"] = 8
    p.sh("logcat -c")
    p.download("river")
    p.until(lambda: any(r["checkpoint"] for r in p.rows()), 40, "a finished chapter")
    p.page()
    p.tap("Pause")
    p.until(lambda: p.rows()[0]["state"] == "paused", 20, "a paused task")
    p.rest("chapter")
    p.tap("Resume")
    p.idle()
    time.sleep(1)
    steps = loaded(p) if p.app == "lnreader" else [f"chapter/river/1/{n}" for n in re.findall(r"practice .*: Chapter (\d)", p.sh("logcat -d -s LNReaderBlood"))]
    return {"chapters once each, or the one that was cut off twice": sorted(set(steps)), "first not fetched again": steps.count("chapter/river/1/1") == 1, "after": p.notices()}


@step
def resumed_update(p: Crew) -> dict:
    """A paused update begins again with the first novels."""
    p.shop.takes["novel"] = 8
    p.update()
    p.until(lambda: len(loaded(p)) >= 4, 40, "a finished novel")
    p.page()
    p.tap("Pause")
    p.until(lambda: p.rows()[0]["state"] == "paused", 20, "a paused task")
    p.rest("novel")
    before = len(p.shop.asked)
    half = len(loaded(p)) < 2 * len(SOURCES)
    p.shop.takes["novel"] = 0
    p.tap("Resume")
    p.idle()
    return {"paused half-way": half, "asked after Resume": sorted(r["path"].strip("/") for r in p.shop.asked[before:] if r["path"].startswith("/novel"))}


@step
def migration(p: Crew) -> dict:
    p.migrate()
    p.until(lambda: any("9" in r for r in loaded(p)), 20, "the new novel's page")
    p.idle()
    time.sleep(1)
    return {"library": p.library(), "after": [n for n in p.notices() if "igrat" in n["title"]]}


def killed(p: Crew, start, at_work, again: float = 25) -> dict:
    """Kills the app in the middle of a task and opens it again after some time."""
    start()
    p.until(at_work, 30, "the middle of the task")
    before = p.states()
    p.kill()
    time.sleep(8)
    out = {"before": before, "8 s later": p.states()}
    p.open()
    seen, end = [], time.time() + again
    while time.time() < end:
        now = p.states()
        if not seen or seen[-1] != now:
            seen.append(now)
        if not now:
            break
    time.sleep(1)
    p.picture("killed")
    return out | {"opened again": seen, "notifications": p.notices(), "tasks": p.ended()}


@step
def killed_update(p: Crew) -> dict:
    p.shop.takes["novel"] = 3
    out = killed(p, p.update, lambda: len(loaded(p)) >= 5, 45)
    return out | {"asked": loaded(p), "library": p.library()["novels"]}


@step
def offline_at_work(p: Crew) -> dict:
    """The network goes in the middle of an update, and its requests end."""
    p.shop.takes["novel"] = 10
    p.update()
    p.until(lambda: loaded(p), 20, "the first request")
    with p.no_network():
        time.sleep(25)
        out = {"offline": p.states(), "notifications": p.notices()}
    p.idle(180)
    return out | {"after": p.notices(), "library": p.library()}


@step
def killed_download(p: Crew) -> dict:
    p.shop.takes["chapter"] = 4
    return killed(p, lambda: p.download("river"), lambda: any(r["checkpoint"] for r in p.rows()))


@step
def killed_migration(p: Crew) -> dict:
    p.shop.takes["novel"] = 6
    out = killed(p, p.migrate, lambda: any("9" in r for r in loaded(p)))
    return out | {"library": p.library()["novels"]}


@step
def left_at_work(p: Crew) -> dict:
    """What a start makes of a task of each kind that a killed app left at work."""
    out = {}
    for kind in MANY + ALONE:
        p.stop()
        p.sh("cmd notification cancel-all 2>/dev/null; true")
        lane = "lnreader-background-task:" + ("download:river" if kind == MANY[0] else "backup:local" if kind.startswith("LOCAL") else "backup:remote" if kind.endswith(("BACKUP", "RESTORE")) else f"task:{kind}")
        now = int(time.time() * 1000)
        payload = json.dumps({"name": kind, "data": {"novelName": "River Tale 1", "pluginId": "river", "chapters": [{"chapterId": 111, "chapterName": "Chapter 1"}, {"chapterId": 112, "chapterName": "Chapter 2"}]} if kind == MANY[0] else {}})
        p.sh(f"sqlite3 {p.tasks_db}", f"DELETE FROM background_tasks; INSERT INTO background_tasks VALUES ('0c4f1f0e-2b1a-4d57-9f39-6b7f0f0f0001', '{kind}', '{payload}', '{kind}', 'Preparing', '{lane}', 'running', 0.1, 'Working', NULL, 1, NULL, {now}, {now});")
        p.owned()
        p.open()
        time.sleep(3)
        row = p.rows("1")
        out[kind] = {"task": [f"{r['state']}, attempt {r['attempt']}: {r['progressText']}" for r in row], "notifications": [f"{n['title']}: {n['text']}" for n in p.notices()]}
    return out


@step
def force_stopped(p: Crew) -> dict:
    p.shop.takes["chapter"] = 15
    for s in ("river", "hill", "river"):
        p.download(s)
    p.until(lambda: sum(r["state"] == "running" for r in p.rows()) == 2, 20, "two at work")
    before = p.states()
    p.stop()
    out = {"before": before, "stopped": p.states()}
    p.open()
    time.sleep(6)
    return out | {"opened again": p.states(), "notifications": p.notices(), "tasks": p.ended()}


@step
def offline(p: Crew) -> dict:
    with p.no_network():
        toasts = p.toasts(p.update, 1, 3)
        time.sleep(5)
        out = {"toasts": toasts, "offline": p.states(), "notifications": p.notices()}
    p.until(lambda: loaded(p), 60, "the first request")
    p.idle()
    return out | {"asked": sorted(loaded(p))}


@step
def swiped_away(p: Crew) -> dict:
    p.shop.takes["novel"] = 3
    p.update()
    p.until(lambda: loaded(p), 20, "the first request")
    p.sh("input keyevent KEYCODE_APP_SWITCH")
    time.sleep(2)
    p.picture("recents")
    p.sh("input swipe 540 1300 540 100 200")
    time.sleep(1)
    shown = p.package in p.sh("dumpsys activity recents | grep 'realActivity'")
    p.idle()
    return {"still among the recent apps": shown, "asked": sorted(loaded(p)), "library": p.library()}


@step
def launch(p: Crew) -> dict:
    p.stop()
    p.setting(updateLibraryOnLaunch=True)
    p.shop.takes["novel"] = 4
    p.open()
    p.until(lambda: p.rows(), 20, "a task")
    out = {"queue": p.states()}
    p.idle()
    p.stop()
    p.setting(updateLibraryOnLaunch=False)
    return out | {"asked": sorted(loaded(p))}


@step
def by_settings(p: Crew) -> dict:
    """What the settings page sets off at once: the clock, and an update when "on launch" is switched on."""
    def clock():
        if p.app == "blood":
            return re.findall(r"PERIODIC: interval=\+(\S+)", p.sh(f"dumpsys jobscheduler | sed -n '/JOB #u0a[0-9]*\\/3: .*{p.package}/,/^$/p'"))
        said = p.sh(f"sqlite3 /data/data/{p.package}/no_backup/androidx.work.workdb", "SELECT interval_duration / 3600000 FROM workspec WHERE interval_duration > 0 AND state NOT IN (2, 3, 5);")
        return said.split()

    def picks(name):
        p.tap("Automatic updates*"), p.tap(name)
        time.sleep(2)
        return clock()

    p.shop.takes["novel"] = 2
    for name in ("More", "Settings", "Library"):
        p.tap(name)
    p.tap("Update library on launch*")
    p.until(lambda: loaded(p), 20, "an update")
    out = {"started": p.states()}
    p.idle()
    p.tap("Update library on launch*")
    time.sleep(3)
    out |= {"started when switched off": p.states(), "asked": sorted(loaded(p))}
    p.sh("input swipe 540 1800 540 600 300")
    time.sleep(1)
    out["clock"] = {name: picks(name) for name in ("Every 12 hours", "Weekly", "Off")}
    return out


@step
def queue_new(p: Crew) -> dict:
    """An update that queues the downloads of what it found."""
    p.stop()
    p.setting(downloadNewChapters=True)
    p.shop.takes["chapter"] = 2
    p.open()
    p.update()
    p.until(lambda: any(r["type"] == MANY[0] for r in p.rows()), 60, "a download")
    p.idle(120)
    p.stop()
    p.setting(downloadNewChapters=False)
    tasks = p.sh(f"sqlite3 {p.tasks_db}", "SELECT payload FROM background_tasks WHERE type = 'DOWNLOAD_CHAPTER';")
    out = {"left": len(tasks.splitlines()), "titles": sorted({n["title"] for n in p.notices()})}
    if p.app == "lnreader":
        out["chapters"] = sorted(r for r in loaded(p) if r.startswith("chapter"))
    return out


@step
def schedule(p: Crew) -> dict:
    """The periodic job, a run of it alone, and a run while an update waits for the network, which must not add a second.
    LNReader's WorkManager skips a run that is not due, so its last one moves back; it runs once the network is there."""
    work = f"/data/data/{p.package}/no_backup/androidx.work.workdb"

    def fire() -> str:
        if p.app == "blood":
            return p.sh(f"cmd jobscheduler run -f {p.package} 3").strip()
        p.stop()
        p.sh(f"sqlite3 {work}", "UPDATE workspec SET last_enqueue_time = last_enqueue_time - 90000000 WHERE interval_duration > 0; PRAGMA wal_checkpoint(TRUNCATE);")
        p.sh(f"chown -R $(stat -c %u:%g {p.files}) /data/data/{p.package}/no_backup")
        p.open()
        return "moved back"

    def runs() -> str:
        """How often LNReader's job has run."""
        return p.sh(f"sqlite3 {work}", "SELECT period_count FROM workspec WHERE interval_duration > 0;").strip() if p.app == "lnreader" else ""

    if p.app == "blood":
        out = {}
        for hours in (12, 24, 48, 72, 168, 0):
            p.probe(f"--ei hours {hours}")
            time.sleep(1)
            said = p.sh(f"dumpsys jobscheduler | sed -n '/^  JOB .*{p.package}.*UpdateJob/,/^$/p;/JOB #u0a[0-9]*\\/3: .*{p.package}/,/^$/p'")
            every = re.search(r"PERIODIC: interval=\+(\S+)", said)
            out[hours] = {"every": every and every[1], "network": "CONNECTIVITY" in said, "persists": "PERSISTED" in said}
        p.probe("--ei hours 12")
        time.sleep(1)
        p.stop()
        p.setting(automaticLibraryUpdateIntervalHours=12)
        job = lambda: p.sh(f"cmd jobscheduler get-job-state {p.package} 3").strip()
        out["after a force stop"] = job()
        p.open()
        out["opened again"] = job()
    else:
        for name in ("More", "Settings", "Library", "Automatic updates", "Every 12 hours"):
            if name == "Automatic updates":
                p.sh("input swipe 540 1800 540 600 300")
                time.sleep(1)
            p.tap(name)
        time.sleep(2)
        out = {"work": p.sh(f"sqlite3 {work}", "SELECT worker_class_name, interval_duration, initial_delay, required_network_type FROM workspec WHERE interval_duration > 0;")}
    out["forced"] = fire()
    p.until(lambda: loaded(p), 60, "the scheduled update")
    p.idle()
    out["asked"] = sorted(loaded(p))

    before = len(p.shop.asked)
    p.shop.takes["novel"] = 5
    with p.no_network():
        p.update()
        p.until(lambda: p.rows(), 20, "an update that waits")
        ran = [runs()]
        waiting = {"forced": fire()}
        time.sleep(5)
        waiting["queue without a network"] = p.states()
    waiting["queue"] = p.watch(lambda now: not now, 120)
    # A second update would begin after the first.
    time.sleep(10)
    p.idle()
    ran.append(runs())
    waiting |= {"LNReader's job had run, then": ran, "asked": sorted(r["path"].strip("/") for r in p.shop.asked[before:] if r["path"].startswith("/novel"))}
    out["with an update waiting"] = waiting
    if p.app == "blood":
        p.probe("--ei hours 0")
        p.stop()
        p.setting(automaticLibraryUpdateIntervalHours=0)
    return out


@step
def failures(p: Crew) -> dict:
    """A task that fails and one that warns, in this app. LNReader fails on a migration to a source without the novel."""
    if p.app == "blood":
        p.add({"name": "EXPORT_EPUB", "data": {"novelName": "River Tale 1", "chapters": [{"chapterId": 1, "chapterName": "Warn"}, {"chapterId": 2, "chapterName": "Fail"}]}})
        p.idle()
        time.sleep(1)
        return {"after": p.notices()}
    p.shop.takes["novel"] = 2
    p.migrate()
    p.shop.up["hill"] = False
    p.idle()
    time.sleep(1)
    return {"after": p.notices()}


@step
def warning(p: Crew) -> dict:
    """The notification beside a download at work, one chapter of which failed."""
    p.shop.takes["chapter"] = 15
    p.shop.up["moor"] = False
    if p.app == "blood":
        p.add({"name": "DOWNLOAD_CHAPTER", "data": {"novelName": title("moor", 1), "novelId": 17, "pluginId": "moor", "chapters": [{"chapterId": n, "chapterName": w, "novelId": 17} for n, w in enumerate(("Warn", "Chapter 2", "Chapter 3"))]}, "seconds": 15})
    else:
        p.download("moor")
    # The warning stays when the task goes on, and goes when its result is told.
    p.until(lambda: any(not n["actions"] and n["title"] != "Background tasks" for n in p.notices()), 50, "a warning")
    out = {"at work": p.states(), "notifications": [n for n in p.notices() if not n["actions"]]}
    p.picture_of_shade("warning")
    p.idle()
    time.sleep(1)
    return out | {"after": len(p.notices())}


@step
def six_hours(p: Crew) -> dict:
    """Android's time limit for a data service, cut to a minute. Only this app: LNReader's service has no such rule to compare."""
    if p.app != "blood":
        return {}
    p.sh("device_config put activity_manager data_sync_fgs_timeout_duration 60000")
    p.sh("logcat -c")
    try:
        chapters = [{"chapterId": n, "chapterName": f"Chapter {n}"} for n in range(1, 91)]
        p.add({"name": "DOWNLOAD_CHAPTER", "data": {"novelName": "Long Tale", "pluginId": "river", "chapters": chapters}})
        p.sh("input keyevent 3")
        p.idle(900)
    finally:
        p.sh("device_config delete activity_manager data_sync_fgs_timeout_duration")
    log = p.sh("logcat -d")
    steps = [int(n) for n in re.findall(r"practice .*: Chapter (\d+)", log)]
    said = [l.split(": ", 1)[-1] for l in log.splitlines() if "ForegroundServiceDidNotStopInTime" in l or "FATAL EXCEPTION" in l]
    return {"all chapters": sorted(set(steps)) == list(range(1, 91)), "in order": steps == sorted(steps), "worked twice on": len(steps) - len(set(steps)), "crashes": said, "after": p.notices()}


@step
def six_hours_of_an_update(p: Crew) -> dict:
    """The same limit in the middle of a library update. Only this app, newly installed: Android 15 was seen not to time
    an app's next service after it had stopped one."""
    if p.app != "blood":
        return {}
    p.shop.takes["novel"] = 25
    p.sh("device_config put activity_manager data_sync_fgs_timeout_duration 60000")
    p.sh("logcat -c")
    try:
        p.update()
        p.until(lambda: loaded(p), 20, "the first request")
        p.sh("input keyevent 3")
        p.idle(400)
    finally:
        p.sh("device_config delete activity_manager data_sync_fgs_timeout_duration")
    log = p.sh("logcat -d")
    said = [l.split(": ", 1)[-1] for l in log.splitlines() if "ForegroundServiceDidNotStopInTime" in l or "FATAL EXCEPTION" in l]
    stopped = log.count("FGS (dataSync) timed out")
    if not stopped:
        raise RuntimeError("Android did not stop the service")
    return {"asked in order": loaded(p), "times stopped": stopped, "crashes": said, "after": p.notices(), "library": p.library()}


def main() -> int:
    a = argparse.ArgumentParser()
    a.add_argument("app", choices=("lnreader", "blood")), a.add_argument("out"), a.add_argument("--serial", required=True)
    a.add_argument("--only", default=""), a.add_argument("--port", type=int, default=18474)
    a = a.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    # The plugins remember the site's address, so a later run with --only needs the same port.
    p = Crew(a.app, a.serial, out, Site(a.port))
    subprocess.run(["adb", "-s", a.serial, "root"], check=True, capture_output=True)
    subprocess.run(["adb", "-s", a.serial, "wait-for-device"], check=True)
    kept = out / "steps.json"
    all = json.loads(kept.read_text()) if kept.exists() else {}
    bad = 0
    for name in a.only.split(",") if a.only else STEPS:
        began = time.time()
        try:
            if name != "begin":
                p.fresh()
            p.since = len(p.shop.asked)
            all[name] = json.loads(json.dumps(STEPS[name](p)).replace(p.shop.site, "SITE"))
        except Exception as e:
            all[name], bad = {"failed": repr(e)}, bad + 1
        kept.write_text(json.dumps(all, ensure_ascii=False, indent=1) + "\n")
        print(f"{name}: {time.time() - began:.0f} s {all[name].get('failed', '')}", flush=True)
    return min(bad, 1)


if __name__ == "__main__":
    sys.exit(main())
