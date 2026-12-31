#!/usr/bin/env python3
"""Records how LNReader's queue orders tasks, for queue_tests.blood to compare with.

    python3 blood/parts/tasks/compare/record_queue.py > blood/parts/tasks/fixtures/queue.jsonl

LNReader's queue is Kotlin on Android's WorkManager, which does not run here. This runs the SQL statements
that BackgroundTaskDao.kt holds, read from that file, on a real SQLite database. What stands around them is
written after tryMarkRunning in the same file, NativeBackgroundTasksModule.kt and BackgroundTaskScheduler.kt:
a queue of WorkManager runs its works one after the other in the order they were added, a resumed task is
added again at the end, and a work that may not start yet tries again later.
"""
import json
import pathlib
import re
import sqlite3
import sys

ROOT = pathlib.Path(__file__).resolve().parents[4]
DAO = (ROOT / "modules/native-background-tasks/android/src/main/java/expo/modules/nativebackgroundtasks/BackgroundTaskDao.kt").read_text()
FIELDS = "id type payload title description queueName state progress progressText checkpoint attempt workId createdAt updatedAt".split()
LOCAL, REMOTE = "lnreader-background-task:backup:local", "lnreader-background-task:backup:remote"
MANY = {"DOWNLOAD_CHAPTER", "IMPORT_EPUB", "EXPORT_EPUB", "MIGRATE_NOVEL"}
DAY = 86_400_000


def statements():
    found = {}
    for query, name in re.findall(r"@Query\((.*?),?\s*\)\s*suspend fun (\w+)", DAO, re.S):
        found[name] = "".join(re.findall(r'"((?:[^"\\]|\\.)*)"', query)).replace("(:queueNames)", "(:q1, :q2)")
    return found


SQL = statements()


class Queue:
    def __init__(self):
        self.db = sqlite3.connect(":memory:", isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.execute(f"CREATE TABLE background_tasks ({', '.join(FIELDS)}, PRIMARY KEY (id))")
        self.now, self.ids, self.works = 1_781_517_600_000, [], {}

    def run(self, name, **args):
        return self.db.execute(SQL[name], {"updatedAt": self.now, "q1": LOCAL, "q2": REMOTE, **args})

    def one(self, name, **args):
        row = self.run(name, **args).fetchone()
        return row and row[0]

    def add(self, payload):
        kind = payload["name"]
        self.ids.append(None)
        if kind not in MANY and self.run("getActiveByType", type=kind).fetchone():
            return
        # The tests' IDs sort as they were added, as random ones do only by chance.
        self.ids[-1] = f"{len(self.ids):03}"
        lane = f"lnreader-background-task:download:{payload['data'].get('pluginId') or 'legacy'}" if kind == "DOWNLOAD_CHAPTER" else f"lnreader-background-task:task:{kind}"
        if kind.endswith(("_BACKUP", "_RESTORE")):
            lane = LOCAL if kind.startswith("LOCAL_") else REMOTE
        row = {**dict.fromkeys(FIELDS), "id": self.ids[-1], "type": kind, "payload": json.dumps(payload), "title": "", "description": "", "queueName": lane, "state": "queued", "attempt": 0, "createdAt": self.now, "updatedAt": self.now}
        self.db.execute(f"INSERT INTO background_tasks VALUES ({', '.join('?' * len(FIELDS))})", [row[f] for f in FIELDS])
        self.works[(lane, self.ids[-1], self.now)] = None

    def claim(self, task):
        if task["type"] == "DOWNLOAD_CHAPTER" and self.one("countRunningByType", type=task["type"]) >= 3:
            return False
        if task["queueName"] in (LOCAL, REMOTE):
            if self.one("countRunningByQueues") > 0:
                return False
            if task["type"].endswith("_RESTORE") and self.one("hasEarlierActiveInQueues", createdAt=task["createdAt"], id=task["id"]):
                return False
        return self.run("markRunning", id=task["id"], state="running").rowcount > 0

    def settle(self):
        """Lets every work run that can, and answers which tasks started, in order."""
        started, tried = [], set()
        for lane, id, at in list(self.works):
            if lane in tried:
                continue
            task = self.run("get", id=id).fetchone()
            if task and task["state"] == "queued":
                tried.add(lane)
                if self.claim(task):
                    started.append(self.ids.index(id))
            elif task and task["state"] == "running":
                tried.add(lane)
            else:
                del self.works[(lane, id, at)]
        return started

    def do(self, step):
        self.now += 1000
        kind, value = next(iter(step.items()))
        id = self.ids[value] if isinstance(value, int) else None
        if kind == "add":
            self.add(value)
        elif kind == "pause":
            self.run("markPaused", id=id)
        elif kind == "resume" and self.run("markQueued", id=id).rowcount:
            self.works[(self.run("get", id=id).fetchone()["queueName"], id, self.now)] = None
        elif kind == "cancel" and self.run("markCancelled", id=id).rowcount:
            self.run("deleteIfState", id=id, state="cancelled")
        elif kind == "end" and self.run("finishRunning", id=id, state="succeeded").rowcount:
            self.run("deleteIfState", id=id, state="succeeded")
        started = self.settle()
        return {"started": started, "tasks": [[self.ids.index(r["id"]), r["type"], r["state"]] for r in self.run("getActive")]}


def download(plugin, n=1):
    return {"name": "DOWNLOAD_CHAPTER", "data": {"novelName": plugin, "pluginId": plugin, "chapters": [{"chapterId": n, "chapterName": f"Chapter {n}"}]}}


def plain(kind):
    return {"name": kind, "data": {"files": [{"filename": "a.epub"}]} if kind == "IMPORT_EPUB" else {"novelName": "A"} if kind == "EXPORT_EPUB" else {"fromNovel": {"name": "A"}} if kind == "MIGRATE_NOVEL" else {}}


ALL = ["IMPORT_EPUB", "EXPORT_EPUB", "UPDATE_LIBRARY", "MIGRATE_NOVEL"] + [f"{p}_{w}" for p in ("LOCAL", "DRIVE", "SELF_HOST", "WEBDAV", "S3") for w in ("BACKUP", "RESTORE")]
CASES = {
    "only four kinds of task may wait more than once": ("BG-18", [{"add": plain(k)} for k in ALL for _ in range(2)] + [{"add": download("river")}, {"add": download("river", 2)}]),
    "a kind that runs alone may come again when the first has ended, not when it is paused": ("BG-18", [{"add": plain("UPDATE_LIBRARY")}, {"pause": 0}, {"add": plain("UPDATE_LIBRARY")}, {"resume": 0}, {"end": 0}, {"add": plain("UPDATE_LIBRARY")}]),
    "a restore waits for the backups before it, on the phone and elsewhere": ("BG-20", [{"add": plain("DRIVE_BACKUP")}, {"add": plain("LOCAL_RESTORE")}, {"add": plain("LOCAL_BACKUP")}, {"add": plain("S3_BACKUP")}, {"end": 0}, {"end": 1}, {"end": 3}, {"end": 2}, {"end": 1}, {"end": 2}, {"end": 3}]),
    "a paused backup holds a restore back and not another backup": ("BG-20", [{"add": plain("LOCAL_BACKUP")}, {"pause": 0}, {"add": plain("DRIVE_RESTORE")}, {"add": plain("WEBDAV_BACKUP")}, {"cancel": 0}, {"end": 1}, {"end": 2}]),
    "backups run one at a time in the order they came": ("BG-20", [{"add": plain(k)} for k in ("LOCAL_BACKUP", "DRIVE_BACKUP", "S3_BACKUP", "LOCAL_RESTORE", "S3_RESTORE")] + [{"end": n} for n in (0, 1, 2, 3, 4)]),
    "one download runs for each source, and three in all": ("BG-19", [{"add": download(p, n)} for p in ("a", "b", "c", "d") for n in (1, 2)] + [{"end": n} for n in (0, 2, 1, 6, 4, 3, 7, 5)]),
    "a paused download lets the next source start, and waits again at the end when it is resumed": ("BG-19", [{"add": download(p)} for p in ("a", "b", "c", "d")] + [{"add": download("a", 2)}, {"pause": 0}, {"resume": 0}, {"end": 1}, {"end": 3}, {"end": 4}, {"cancel": 2}, {"end": 0}]),
}


def ages():
    """BG-34: what listing the tasks leaves of ended and active ones of several ages."""
    q, rows = Queue(), []
    for state in ("succeeded", "failed", "cancelled", "queued", "running", "paused"):
        for age in (0, DAY - 1, DAY, DAY + 1, 3 * DAY):
            rows.append({"id": f"{state} {age}", "state": state, "updatedAt": q.now - age})
            q.db.execute("INSERT INTO background_tasks (id, type, title, description, queueName, state, attempt, createdAt, updatedAt) VALUES (?, 'IMPORT_EPUB', '', '', 'q', ?, 0, 0, ?)", (rows[-1]["id"], state, rows[-1]["updatedAt"]))
    q.run("deleteOldTerminal", cutoff=q.now - DAY)
    return {"ages": rows, "row": "BG-34", "left": [r[0] for r in q.db.execute("SELECT id FROM background_tasks ORDER BY rowid")], "listed": [r["id"] for r in q.run("getActive")]}


for name, (row, steps) in CASES.items():
    queue = Queue()
    print(json.dumps({"case": name, "row": row, "steps": [{**step, "after": queue.do(step)} for step in steps]}))
print(json.dumps(ages()))
if len(SQL) < 18:
    sys.exit(f"BackgroundTaskDao.kt has other statements than expected: {sorted(SQL)}")
