#!/usr/bin/env python3
"""Puts the same work to C SQLite and to Blood's SQLite and prints every difference in full.

    compare.py [recorded] [port] [cuts] [threads] [speed] [broken]     all six when absent

Ends with 1 when a difference is not listed in known.json or a listed one no longer appears.
"""
import collections
import contextlib
import datetime
import io
import json
import lzma
import os
import pathlib
import random
import re
import shutil
import signal
import subprocess
import sys
import threading
import time

from engines import Db, Engine, Refused

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / "out"
PORT = HERE.parents[1]
# As build.sh finds it.
BLOOD = os.environ.get("BLOOD") or shutil.which("blood") or str(pathlib.Path.home() / ".blood/bin/blood")
DRAWN = re.compile(r"\s+ORDER BY RANDOM\(\) LIMIT (\?|\d+)\s*$", re.I)
A_TIME = re.compile(r"\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d+)?Z?")

# Its offset in 1970 was not the one of today, and it has no summer time: the difference that
# localtime makes shows on every computer and on every day.
os.environ["TZ"] = "America/Guyana"
time.tzset()

known = json.loads((HERE / "known.json").read_text())
met = collections.Counter()
new = []


def flat(sql):
    return re.sub(r"\s+", " ", sql).strip()


def timeless(rows):
    """The rows with every time of the last hour made equal: the engines ran milliseconds apart."""

    def one(v):
        if isinstance(v, str) and A_TIME.fullmatch(v):
            # Without a Z it is the local time of datetime('now', 'localtime') or the UTC of datetime('now').
            read = datetime.datetime.fromisoformat(v)
            ages = [time.time() - t.timestamp() for t in (read, read.replace(tzinfo=datetime.timezone.utc))]
            return "just now" if any(-1 < age < 3600 for age in ages) else v
        return v

    return [tuple(map(one, r)) for r in rows]


def drawn(db, sql, values, answer):
    """A random pick as what the engines must agree on: how many rows, and that they are among those to pick from."""
    limit = DRAWN.search(sql)
    names, types, rows = answer
    pool = db.ask(DRAWN.sub("", sql), values[:-1] if limit[1] == "?" else values)[2]
    return names, types, [(len(rows), all(row in pool for row in rows)), *sorted(pool, key=repr)]


def report(kind, sql, theirs, ours, show=True):
    """Prints a difference; the first match in known.json says it is expected."""
    sql = flat(sql)
    for at, k in enumerate(known):
        if k["kind"] == kind and re.search(k["match"], sql):
            met[at] += 1
            tag = "known"
            break
    else:
        new.append((kind, sql))
        tag = "NEW"
    if show:
        print(f"  [{tag}] {kind}: {sql}\n      C     {theirs}\n      Blood {ours}")


def fresh(name):
    at = OUT / "work" / name
    shutil.rmtree(at, ignore_errors=True)
    at.mkdir(parents=True)
    return at


class Pair:
    """One database in each engine, given the same statements."""

    def __init__(self, c, blood, path, tally, say):
        self.path, self.tally, self.say = path, tally, say
        self.c, self.b = Db(c, f"{path}.c.db"), Db(blood, f"{path}.blood.db")
        self.c.listen()
        self.b.listen()

    def close(self):
        self.c.close()
        self.b.close()

    def put(self, sql, values=(), script=False):
        got = []
        for d in (self.c, self.b):
            d.heard.clear()
            total = None
            try:
                rows = d.run(sql) if script else d.ask(sql, values)
                if rows:
                    rows = (*rows[:2], timeless(rows[2])) if not DRAWN.search(sql) else drawn(d, sql, values, rows)
                if not re.match(r"\s*(SELECT|PRAGMA)", sql, re.I):
                    total = (d.e.changes64(d.at), d.e.last_insert_rowid(d.at))
                got.append(("ran", rows, total, sorted(set(h[:2] for h in d.heard)), d.e.get_autocommit(d.at)))
            except Refused as why:
                got.append(("refused", str(why), total, [], d.e.get_autocommit(d.at)))
        self.tally["statements"] += 1
        a, b = got
        full = f"{sql}{' <- ' + json.dumps(list(values), ensure_ascii=False) if values else ''}"
        if a == b:
            self.tally["same"] += 1
            return
        if a[0] != b[0]:
            kind, x, y = ("only Blood refuses" if a[0] == "ran" else "only C refuses"), a[1], b[1]
        elif a[0] == "refused":
            kind, x, y = "words of a refusal", a[1], b[1]
        elif a[1] != b[1]:
            (names, types, rows), (names2, types2, rows2) = a[1], b[1]
            if rows == rows2:
                kind, x, y = "column names or types", (names, types), (names2, types2)
            else:
                kind = "order of rows" if sorted(map(repr, rows)) == sorted(map(repr, rows2)) else "rows"
                x, y = rows, rows2
        elif a[2] != b[2]:
            kind, x, y = "rows changed or last id", a[2], b[2]
        elif a[3] != b[3]:
            kind, x, y = "changes heard", a[3], b[3]
        else:
            kind, x, y = "open transaction", a[4], b[4]
        self.tally[kind] += 1
        self.say(kind, full, x, y)


def everything(db):
    """The whole content of a database, for comparing two files."""
    schema = db.ask("SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name")[2]
    tables = [r[1] for r in schema if r[0] == "table"]
    return {"schema": schema, **{t: timeless(db.ask(f'SELECT * FROM "{t}" ORDER BY 1, 2')[2]) for t in tables}}


def settle(c, path, tally, say):
    """What each engine left on disk, read by C SQLite."""
    tally["files"] += 1
    ours = Db(c, f"{path}.blood.db")
    theirs = Db(c, f"{path}.c.db")
    sound = ours.ask("PRAGMA integrity_check")[2]
    if sound != [("ok",)]:
        tally["unsound files"] += 1
        say("file unsound to C SQLite", str(path.name), [("ok",)], sound)
    else:
        # LNReader's own statements can leave a row without its parent; then both files must.
        x, y = (d.ask("PRAGMA foreign_key_check")[2] for d in (theirs, ours))
        if x != y:
            tally["broken foreign keys"] += 1
            say("rows without their parent", str(path.name), x, y)
        a, b = everything(theirs), everything(ours)
        for table in a:
            if a[table] != b.get(table):
                tally["tables stored differently"] += 1
                x, y = (sorted(set(map(repr, p)) - set(map(repr, q))) for p, q in ((a[table], b.get(table, [])), (b.get(table, []), a[table])))
                say("stored rows", f"{path.name} {table}", x, y)
    theirs.close()
    ours.close()


class Shown:
    """Prints a difference once in full and counts its repeats."""

    def __init__(self, quiet=False):
        self.seen, self.quiet = collections.Counter(), quiet

    def __call__(self, kind, sql, theirs, ours):
        key = (kind, flat(sql).split(" <- ")[0])
        self.seen[key] += 1
        if not self.quiet:
            report(kind, sql, theirs, ours, show=self.seen[key] == 1)

    def repeats(self):
        for (kind, sql), n in self.seen.items():
            if n > 1 and not self.quiet:
                print(f"  {n} times in all, {kind}: {sql[:160]}")


def recorded(c, blood, quiet=False):
    """The statements LNReader's own code sent to its database while its tests ran."""
    tally, say, at = collections.Counter(), Shown(quiet), fresh(f"recorded-{blood.name}")
    for n, line in enumerate(lzma.open(HERE / "recorded.jsonl.xz", "rt", encoding="utf8")):
        path, steps = at / str(n), json.loads(line)
        pair = Pair(c, blood, path, tally, say)
        for sql, values in steps:
            pair.put(sql, values)
        pair.close()
        settle(c, path, tally, say)
    say.repeats()
    print("recorded:", dict(tally))
    return tally


def read_log(path):
    data, at = path.read_bytes(), 0
    while at < len(data):
        head = data[at : data.index(b" ", at)].decode()
        parts = [head]
        at += len(head) + 1
        for _ in range(4):
            end = data.index(b" ", at)
            parts.append(data[at:end].decode())
            at = end + 1
        size = int(parts[4])
        yield parts[0], (parts[1], parts[2]), (parts[1], parts[3]), data[at : at + size].decode("utf8", "replace")
        at += size + 1


def data_tests(library, name):
    """Runs the port's own data tests, unchanged, over one SQLite library."""
    # A folder of its own: Blood reads every member of the port's workspace, and most need the Android build.
    ws = OUT / "port" / name
    shutil.rmtree(ws, ignore_errors=True)
    (ws / "parts").mkdir(parents=True)
    shutil.copytree(PORT / "bridge", ws / "bridge")
    shutil.copytree(PORT / "parts" / "data", ws / "parts" / "data", ignore=shutil.ignore_patterns("vendor"))
    toolchain = re.search(r'toolchain: "[^"]+"', (PORT / "workspace.blood").read_text())[0]
    (ws / "workspace.blood").write_text(f'Workspace {{\n    {toolchain}\n    members: ["bridge", "parts/data"]\n}}\n')
    package = ws / "parts" / "data" / "package.blood"
    text = package.read_text()
    changed = text.replace(', "vendor/sqlite3.c"', "").replace('libs: ["m", "dl"]', 'libs: ["m", "dl", "sqlite3"]')
    assert changed.count("sqlite3") == 1, "parts/data/package.blood no longer names SQLite the way this expects"
    package.write_text(changed)
    (ws / "parts" / "data" / "vendor").mkdir()
    shutil.copy(OUT / "c/src/sqlite3.h", ws / "parts" / "data" / "vendor")
    env = {**os.environ, "TZ": "UTC", "LIBRARY_PATH": str(library), "LD_LIBRARY_PATH": str(library)}
    done = subprocess.run([BLOOD, "test", "data"], cwd=ws, env=env, capture_output=True, text=True)
    said = done.stdout + done.stderr
    total = re.search(r"picked=(\d+) executed=\d+ passed=(\d+)", said)
    if not total:
        sys.exit(f"the data tests did not run over {name}:\n{said[-3000:]}")
    failed = re.findall(r"^data\.(.*?) \(depth[^\n]*\n(.*?)\n  rerun:", said, re.S | re.M)
    if len(failed) != int(total[1]) - int(total[2]):
        failed = [("?", said[-3000:])]
    return int(total[2]), int(total[1]), failed


def port(c, blood):
    """The port's own data code: its 16 tests over each engine, then every call it made, one by one."""
    log = OUT / "port.log"
    log.unlink(missing_ok=True)
    for name, library in (("C SQLite", OUT / "c/recording"), ("Blood", OUT / "blood/prefix/lib")):
        passed, of, failed = data_tests(library, name.split()[0])
        print(f"  {passed} of {of} data tests pass over {name}")
        for test, said in failed:
            report("data test fails over " + name, test, "", flat(said))
    tally, say, at = collections.Counter(), Shown(), fresh("port")
    files, pairs, made = {}, {}, {}
    for kind, who, conn, text in read_log(log):
        if kind == "O":
            # Tests in separate processes use the same file names.
            path = files.setdefault((who[0], text), at / f"{len(files):04}")
            pairs[conn] = Pair(c, blood, path, tally, say)
        elif kind == "X":
            pairs.pop(conn).close()
        elif kind == "E":
            pairs[conn].put(text, script=True)
        elif kind == "F":
            pairs[conn].put(text)
        elif kind == "P":
            made[who] = [text, {}, False]
        elif kind == "B":
            place, sort, value = text.split(" ", 2)
            made[who][1][int(place)] = {"i": int, "r": float, "t": str}[sort](value)
        elif kind == "C":
            made[who][1].clear()
        elif kind == "R":
            made[who][2] = False
        elif kind == "Z":
            made.pop(who)
        elif kind == "S" and not made[who][2]:
            sql, values, _ = made[who]
            made[who][2] = True
            pairs[conn].put(sql, [values.get(i) for i in range(1, max(values, default=0) + 1)])
    for pair in pairs.values():
        pair.close()
    for path in files.values():
        settle(c, path, tally, say)
    say.repeats()
    print("port:", dict(tally))


CHAPTERS = """
CREATE TABLE Novel(id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, path TEXT NOT NULL, unread INTEGER DEFAULT 0);
CREATE TABLE Chapter(id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, novelId INTEGER NOT NULL, path TEXT NOT NULL, name TEXT, unread INTEGER DEFAULT 1);
CREATE UNIQUE INDEX chapterPath ON Chapter(novelId, path);
CREATE INDEX chapterUnread ON Chapter(novelId, unread);
CREATE TRIGGER added AFTER INSERT ON Chapter BEGIN UPDATE Novel SET unread = (SELECT COUNT(*) FROM Chapter WHERE novelId = NEW.novelId AND unread = 1) WHERE id = NEW.novelId; END;
INSERT INTO Novel(path) VALUES ('/a'), ('/b');
"""


def write_some(db, n):
    """One commit that touches both tables and both indexes."""
    db.run("BEGIN IMMEDIATE")
    for i in range(12):
        db.ask("INSERT INTO Chapter(novelId, path, name) VALUES (?, ?, ?)", [1 + i % 2, f"/{n}/{i}", f"Chapter {n}.{i} " + "x" * (n * 37 % 400)])
    db.run(f"UPDATE Chapter SET unread = 0 WHERE id % 7 = {n % 7}; DELETE FROM Chapter WHERE id % 31 = {n % 31}; COMMIT")


def opened(db):
    for q in ("PRAGMA journal_mode = WAL", "PRAGMA synchronous = NORMAL", "PRAGMA foreign_keys = ON"):
        db.ask(q)
    return db


def cuts(c, blood, logs=900, kills=100):
    """Writes of Blood's cut off: some at a chosen byte of its log, some by killing the writer."""
    at, pick, tally = fresh(f"cuts-{blood.name}"), random.Random(48), collections.Counter()
    base = at / "base.db"
    db = opened(Db(blood, base))
    db.run(CHAPTERS)
    db.ask("PRAGMA wal_checkpoint(TRUNCATE)")
    db.ask("PRAGMA wal_autocheckpoint = 0")
    log = pathlib.Path(f"{base}-wal")
    # The state after each commit is C SQLite's answer to the same writes, so a commit that
    # Blood reports and does not keep is missed. `ends` is how long Blood's log then was.
    right, reader = opened(Db(c, at / "right.db")), Db(c, base)
    right.run(CHAPTERS)
    states, ends = [everything(right)], [0]
    for n in range(30):
        write_some(right, n)
        write_some(db, n)
        states.append(everything(right))
        ends.append(log.stat().st_size)
        if everything(reader) != states[-1]:
            report("cut-off write", f"commit {n + 1} before any cut", "the state after it", "another one")
    right.close()
    whole, file = log.read_bytes(), base.read_bytes()
    reader.close()
    db.close()

    def judge(path, allowed, what):
        for engine in (c, blood):
            copy = at / f"judge-{engine.name}.db"
            for tail in ("", "-wal", "-shm"):
                pathlib.Path(f"{copy}{tail}").unlink(missing_ok=True)
                if tail != "-shm" and pathlib.Path(f"{path}{tail}").exists():
                    shutil.copy(f"{path}{tail}", f"{copy}{tail}")
            try:
                d = Db(engine, copy)
                sound, now = d.ask("PRAGMA integrity_check")[2], everything(d)
                d.close()
            except Refused as why:
                report("cut-off write", what, "readable", f"{engine.name} cannot read it: {why}")
                continue
            if sound != [("ok",)] or now not in allowed:
                report("cut-off write", what, "sound, old or new state", f"{engine.name}: {sound}, {'known' if now in states else 'a state that was never committed'}")
            else:
                tally[f"read by {engine.name}"] += 1

    cut = at / "cut.db"
    for n in range(logs):
        k = 1 + n % 30
        size = pick.randrange(ends[k - 1], ends[k] + 1)
        kept = bytearray(whole[:size])
        if n % 3 == 0 and size - ends[k - 1] > 64:
            # Power loss can also leave the last sector as it was before, here zeros.
            kept[-min(512, size - ends[k - 1]) :] = bytes(min(512, size - ends[k - 1]))
        cut.write_bytes(file)
        pathlib.Path(f"{cut}-wal").write_bytes(kept)
        judge(cut, states[k - 1 : k + 1], f"commit {k} cut after {size} of {ends[k]} bytes")
        tally["logs cut"] += 1
    for n in range(kills):
        for tail in ("", "-wal", "-shm"):
            pathlib.Path(f"{cut}{tail}").unlink(missing_ok=True)
        cut.write_bytes(file)
        writer = subprocess.Popen([sys.executable, __file__, "--write", blood.path, str(cut)], stdout=subprocess.PIPE, text=True)
        if writer.stdout.readline() != "ready\n":
            report("cut-off write", f"writer {n}", "ready to write", f"ended with {writer.wait()}")
            continue
        time.sleep(pick.uniform(0, 0.06))
        writer.send_signal(signal.SIGKILL)
        last = int(([0] + writer.stdout.read().split())[-1])
        writer.wait()
        judge(cut, states[last : last + 2], f"writer killed after commit {last}")
        tally["writers killed"] += 1
        tally["killed between the first and last commit"] += 0 < last < 30
    if not tally["killed between the first and last commit"]:
        report("cut-off write", "killed writers", "some killed between two commits", "none")
    print("cuts:", dict(tally))


def write_until_killed(library, path):
    db = opened(Db(Engine("Blood", library), path))
    print("ready", flush=True)
    for n in range(30):
        write_some(db, n)
        print(n + 1, flush=True)
    time.sleep(10)


def threads(c, blood):
    """Eight threads open and write one database together; no write may be lost or refused."""
    for engine in (c, blood):
        tally = collections.Counter()
        for turn in range(20):
            path, gate, opening = fresh(f"threads-{engine.name}") / "a.db", threading.Barrier(8), threading.Lock()

            def work():
                gate.wait()
                for _ in range(6):
                    try:
                        # The port opens its files one at a time too: C SQLite itself refuses
                        # to change the journal mode while another connection does.
                        with opening:
                            db = opened(Db(engine, path))
                            db.run("BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS t(id INTEGER PRIMARY KEY, name TEXT); COMMIT")
                    except Refused as why:
                        tally[f"refused to open: {why}"] += 1
                        continue
                    for _ in range(5):
                        try:
                            db.run("BEGIN IMMEDIATE; INSERT INTO t(name) VALUES ('x'); COMMIT")
                            tally["written"] += 1
                        except Refused as why:
                            tally[f"refused to write: {why}"] += 1
                    db.close()

            all_of = [threading.Thread(target=work) for _ in range(8)]
            [t.start() for t in all_of]
            [t.join() for t in all_of]
            db = Db(c, path)
            tally["found"] += db.ask("SELECT COUNT(*) FROM t")[2][0][0]
            tally["sound files"] += db.ask("PRAGMA integrity_check")[2] == [("ok",)]
            db.close()
        print(f"threads, {engine.name}:", dict(tally))
        if dict(tally) != {"written": 4800, "found": 4800, "sound files": 20}:
            report("threads", engine.name, "4800 written and found, 20 sound files", dict(tally))


def speed(c, blood):
    """Eight tasks, timed in C with the change hooks set, as the port runs them."""
    at = fresh("speed")
    subprocess.run([os.environ.get("CC", "cc"), "-O2", "-I", OUT / "c/src", "-o", at / "speed", HERE / "speed.c", "-ldl"], check=True)
    times = {}
    for turn in range(5):
        for name, library in (("C", OUT / "c/libsqlite3.so.0"), ("Blood", OUT / "blood/prefix/lib/libsqlite3.so.0")):
            path = at / f"{name}-{turn}.db"
            said = subprocess.run([at / "speed", library, path], check=True, capture_output=True, text=True).stdout
            for line in said.splitlines():
                ms, task = line.split(" ", 1)
                times.setdefault(task, {}).setdefault(name, []).append(float(ms))
    for task, by in times.items():
        a, b = (sorted(by[n])[2] for n in ("C", "Blood"))
        print(f"  {task:<34} C {a:9.3f} ms   Blood {b:9.3f} ms   {b / a:5.2f} times")
        if b > 2 * a:
            report("slower than twice", task, f"{a:.3f} ms", f"{b:.3f} ms, {b / a:.1f} times")


BROKEN = {
    "lost-index-entry": ("unsound files", "a lost index entry"),
    "wrong-order": ("order of rows", "a wrong order"),
    "lost-commit": ("tables stored differently", "a lost commit"),
}


def broken(c, blood):
    """Breaks Blood's engine in three ways and expects the recorded statements to show each."""
    for name, (sign, words) in BROKEN.items():
        subprocess.run([HERE / "build.sh", f"broken/{name}.patch"], check=True, stdout=subprocess.DEVNULL)
    usual = recorded(c, blood, quiet=True)
    for name, (sign, words) in BROKEN.items():
        found = recorded(c, Engine(name, OUT / name / "prefix/lib/libsqlite3.so.0"), quiet=True)
        print(f"  {words}: {sign} {usual[sign]} -> {found[sign]}")
        if found[sign] <= usual[sign]:
            report("broken engine not noticed", words, "", dict(found))
    lost = Engine("lost-commit", OUT / "lost-commit/prefix/lib/libsqlite3.so.0")
    for part, sizes in ((cuts, (60, 5)), (threads, ())):
        before = len(new)
        with contextlib.redirect_stdout(io.StringIO()):
            part(c, lost, *sizes)
        noticed = sum(what != "killed writers" for _, what in new[before:])
        del new[before:]
        print(f"  a lost commit: {part.__name__} reports {noticed}")
        if not noticed:
            report("broken engine not noticed", f"a lost commit in {part.__name__}", "", "nothing reported")


ALL = {f.__name__: f for f in (recorded, port, cuts, threads, speed, broken)}


def main():
    if sys.argv[1:2] == ["--write"]:
        return write_until_killed(*sys.argv[2:4])
    asked = sys.argv[1:] or list(ALL)
    if set(asked) - set(ALL):
        sys.exit(__doc__)
    subprocess.run([HERE / "build.sh"], check=True)
    c = Engine("C", OUT / "c/libsqlite3.so.0")
    blood = Engine("Blood", OUT / "blood/prefix/lib/libsqlite3.so.0")
    for name in asked:
        print(f"== {name}", flush=True)
        ALL[name](c, blood)
    gone = [k for at, k in enumerate(known) if not met[at] and set(k["in"]) & set(asked) and not k.get("sometimes")]
    print(f"== {sum(met.values())} known differences met, {len(new)} new, {len(gone)} listed but not met")
    for kind, sql in dict.fromkeys(new):
        print(f"  NEW {kind}: {sql[:300]}")
    for k in gone:
        print(f"  not met {k['kind']}: {k['match']}")
    sys.exit(1 if new or gone else 0)


if __name__ == "__main__":
    main()
