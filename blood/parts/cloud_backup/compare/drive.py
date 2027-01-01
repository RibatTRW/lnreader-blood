#!/usr/bin/env python3
"""Backs up to three servers and restores from them on the screens of LNReader and of this app, and writes down what each did.

  python3 drive.py lnreader|blood <output folder> --serial emulator-5554 [--only STEP,STEP]

Needs Docker and a rooted emulator with the app installed; the app's own data and the zip files in Downloads are wiped.
LNReader is its x86_64 release build of the reference commit, this app its debug build. Every step gives one entry of
steps.json with the words on the screen, the ends of the tasks and every request the server got; beside it go pictures,
each backup that was made and everything the app held after a restore.
"""

import argparse
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import servers

there = Path(__file__).resolve().parents[2] / "backup/compare"
sys.path.insert(0, str(there))
spec = importlib.util.spec_from_file_location("backup_drive", there / "drive.py")
backup_drive = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup_drive)
make_backups = backup_drive.make_backups

WEB, S3, OWN = "WebDAV", "S3 Storage", "Self Host"
NAMES = {WEB: "WebDAV", S3: "S3", OWN: "Self-Host"}
FIELDS = {WEB: ["Server URL", "Remote folder", "Username (optional)", "Password (optional)"],
          S3: ["Endpoint URL", "Region", "Bucket", "Prefix (optional)", "Access Key ID", "Secret Access Key"], OWN: ["Host"]}
HERE = "http://10.0.2.2"
GOOD = {WEB: [f"{HERE}:{servers.DAV}", "LNReader", servers.NAME, servers.WEB_SECRET],
        S3: [f"{HERE}:{servers.S3}", "us-east-1", servers.BUCKET, "LNReader/", servers.NAME, servers.S3_SECRET], OWN: [f"{HERE}:{servers.HOST}"]}
OFFERED = ("Select all", "Library data", "Settings", "Plugins", "Downloaded chapters")
STEPS = {}


def step(f):
    STEPS[f.__name__.replace("_", " ")] = f
    return f


def no_dates(said: str) -> str:
    return re.sub(r"\b1[78]\d{11}\b", "<ms>", said)


class Cloud(backup_drive.Pad):
    servers: servers.Servers

    # ---- the dialogs ----

    def press(self, n: dict) -> None:
        b = n["box"]
        self.sh(f"input tap {(b[0] + b[2]) // 2} {(b[1] + b[3]) // 2}")

    def boxes(self) -> list[dict]:
        return sorted((n for n in self.nodes() if n["class"].endswith("EditText") and n["package"] == self.package), key=lambda n: n["box"][1])

    def field(self, name: str) -> dict:
        """The text box a label belongs to: in LNReader the label is a text of its own on or in the box."""
        for turn in range(6):
            all = self.nodes()
            label = next((n for n in all if n["words"] == name or n["words"].startswith(name + ", ")), None)
            boxes = [n for n in all if n["class"].endswith("EditText") and n["package"] == self.package and n["box"][3] - n["box"][1] > 60]
            if label in boxes:
                return label
            if len(boxes) == 1 and not label:
                return boxes[0]
            if label and boxes:
                y = (label["box"][1] + label["box"][3]) / 2
                near = min(boxes, key=lambda n: abs(y - n["box"][1]) if y < n["box"][1] else max(0, y - n["box"][3]))
                if abs(y - near["box"][1]) < 80 or near["box"][1] <= y <= near["box"][3]:
                    return near
            top, end = (900, 600) if turn < 3 else (600, 900)
            self.sh(f"input swipe 540 {top} 540 {end} 300")
            time.sleep(0.7)
        self.picture("lost")
        raise RuntimeError(f"no field {name!r}: {self.words()}")

    def typed(self, box, said: str) -> None:
        """In LNReader letter by letter, because it loses or turns around some of those that come at once."""
        parts = list(said) if self.app == "lnreader" else [said]
        for _ in range(4):
            n = box()
            self.press(n)
            time.sleep(0.5)
            self.sh("input keyevent 123; for i in 1 2 3; do input keyevent " + "67 " * 20 + "; done")
            self.sh(f"for c in {' '.join(map(repr, parts))}; do input text \"$c\"; done")
            time.sleep(0.7)
            now = box()["words"]
            if said in now or now.count("•") == len(said):
                return
        raise RuntimeError(f"could not type: {now!r}")

    def write(self, name: str, said: str) -> None:
        self.typed(lambda: self.field(name), said)

    def write_only(self, said: str) -> None:
        """Into the only text box."""
        self.typed(lambda: self.boxes()[0], said)

    def dialog(self, place: str) -> None:
        self.backup_page()
        self.sh("input swipe 540 700 540 1700 200")
        time.sleep(0.7)
        self.tap(place)
        time.sleep(1.5)

    def fill(self, place: str, **changes) -> None:
        for name, said in zip(FIELDS[place], GOOD[place]):
            self.write(name, changes.get(name.split(" ")[0].lower(), said))

    def button(self, name: str) -> None:
        """The button that stands lowest of those with this name: a dialog's title or a page below may have it too."""
        for _ in range(4):
            self.find(name)
            shown = self.nodes()
            if all := [n for n in shown if n["words"] == name]:  # Another dialog may have come between the two looks.
                break
            print(f"no button {name!r} yet: {[n['words'] for n in shown if n['words']]}", flush=True)
        self.press(max(all, key=lambda n: (n["tap"], n["box"][1])))
        time.sleep(1)

    def said(self, start: str, seconds: float = 20) -> str:
        """All of a text that begins so."""
        return self.find(start + "*", seconds)["words"]

    def connect(self, place: str, picture: str = "") -> None:
        self.button("Connect")
        self.find("Connect anyway")
        if picture:
            self.picture(picture)
        self.button("Connect anyway")

    def connected(self, place: str) -> None:
        self.dialog(place)
        self.fill(place)
        self.connect(place)
        self.find("Edit configuration", 20)

    def back_up(self, place: str, name: str, picture: str = "") -> list[str]:
        self.button("Backup")
        offered = [f"{n['words'].split(', ')[0]}" for n in self.nodes() if n["tap"] and n["words"].split(", ")[0] in OFFERED]
        if picture:
            self.picture(picture)
        self.write_only(name)
        self.button("Ok" if place == OWN else "Backup")
        return offered

    def rows_shown(self) -> list[str]:
        """Of a list of backups, with the days as they are on the screen."""
        time.sleep(3)
        return [n["words"] for n in sorted(self.nodes(), key=lambda n: n["box"][1]) if n["tap"] and " · " in n["words"]]

    def bin(self, name: str) -> None:
        """The button beside a backup, to which LNReader gives no name."""
        row = self.find(name)["box"]
        beside = [n for n in self.nodes() if n["tap"] and n["box"][0] >= row[2] - 4 and n["box"][1] < (row[1] + row[3]) / 2 < n["box"][3]]
        self.press(min(beside, key=lambda n: n["box"][0]))
        time.sleep(1)

    # ---- what came of it ----

    def asked(self, gate) -> list[dict]:
        """The requests since the last look."""
        out, gate.asked = gate.asked, []
        return out

    def task(self, place: str, work: str, before: str = "") -> str:
        return self.ending(f"{NAMES[place]} {work}", before)

    def secrets(self) -> dict:
        """The files of the closed app that hold a password or, to show that the search works, the user's name."""
        self.stop()
        out = {}
        for what, words in (("password", servers.WEB_SECRET), ("secret key", servers.S3_SECRET), ("user", servers.NAME)):
            said = self.sh(f"grep -rlaF '{words}' /data/data/{self.package} /data/user_de/0/{self.package} /sdcard/Android/data/{self.package} 2>/dev/null")
            out[what] = sorted({re.sub(r".*/(files|databases|shared_prefs|cache|no_backup)/", r"\1/", l) for l in said.splitlines()})
        return out

    def sealed(self) -> int:
        """How many encrypted passwords the app keeps."""
        return self.sh(f"cat /data/data/{self.package}/shared_prefs/*ecret* /data/data/{self.package}/shared_prefs/SecureStore.xml 2>/dev/null").count("<string ")


def journey(p: Cloud, place: str, gate, file, folder: str) -> dict:
    """Wrong and right password, a backup, the same name again, the list, a restore into an emptied app, and the end of it all."""
    key = place.split(" ")[0].lower()
    out = {}
    p.restore(p.backups / "full.zip")
    p.dialog(place)
    p.picture(f"{key}-form")
    wrong = {"password": "wrong"} if place == WEB else {"secret": "wrong-wrong"}
    p.fill(place, **wrong)
    p.asked(gate)
    p.connect(place, f"{key}-http")
    out["wrong password"] = [p.said("Connection failed"), p.asked(gate)]
    p.picture(f"{key}-wrong")
    p.write(FIELDS[place][-1], GOOD[place][-1])
    p.connect(place)
    p.find("Edit configuration", 20)
    p.picture(f"{key}-connected")
    out["connected"] = [[w for w in p.words() if w != "Backup"], p.asked(gate)]
    offered = p.back_up(place, "Journey", f"{key}-create")
    first = p.task(place, "Backup")
    out["backup"] = {"offered": offered, "said": first, "asked": p.asked(gate), "contents": p.whole(f"{key}-backup", file("Journey.zip"))}
    was = file("Journey.zip")
    p.dialog(place)
    p.back_up(place, "Journey")
    out["same name"] = [p.task(place, "Backup", first), p.asked(gate), file("Journey.zip") == was]
    p.fresh()
    p.connected(place)
    p.asked(gate)
    p.button("Restore")
    out["list"] = [re.sub(r", .* · .*", ", <day> · <size>", r) for r in p.rows_shown()]
    p.picture(f"{key}-list")
    out["list asked"] = p.asked(gate)
    p.tap("Journey")
    out["restore"] = {"said": p.task(place, "Restore"), "asked": p.asked(gate)} | p.held(f"{key}-restored")
    p.dialog(place)
    p.button("Restore")
    p.rows_shown()
    p.bin("Journey")
    out["question"] = [w for w in p.words() if "Journey?" in w or w in ("Delete backup", "Delete", "Cancel")]
    p.picture(f"{key}-delete")
    p.button("Delete")
    time.sleep(2)
    out["deleted"] = [[w for w in p.words() if w.startswith("Journey") or "No backup" in w], p.asked(gate), len(file("Journey.zip")) == 0]
    p.button("Cancel")
    p.button("Edit configuration")
    p.picture(f"{key}-edit")
    out["edit"] = [n["words"] if "•" not in n["words"] else "•" for n in p.boxes()]
    p.button("Cancel")
    p.button("Disconnect")
    time.sleep(1)
    out["disconnected"] = [n["words"] for n in p.boxes()]
    p.picture(f"{key}-disconnected")
    return out


@step
def webdav(p: Cloud) -> dict:
    s = p.servers

    def file(name):
        code, said = s.web("GET", f"LNReader/{name}")
        return said if code == 200 else b""
    out = journey(p, WEB, s.dav, file, "LNReader")
    # A folder in a folder that is not there.
    p.fill(WEB, remote="Far/Away")
    p.connect(WEB)
    p.find("Edit configuration", 20)
    p.back_up(WEB, "Deep")
    out["far folder"] = [p.task(WEB, "Backup"), p.asked(s.dav), s.web("GET", "Far/Away/Deep.zip")[0]]
    return out


@step
def s3(p: Cloud) -> dict:
    s = p.servers

    def file(name):
        code, said = s.bucket("GET", f"/{servers.BUCKET}/LNReader/{name}")
        return said if code == 200 else b""
    s.crowd("LNReader", 1005)
    return journey(p, S3, s.s3, file, "LNReader/")


@step
def self_host(p: Cloud) -> dict:
    """The folder "Old" is in LNReader's first format."""
    s, out = p.servers, {}
    with tempfile.TemporaryDirectory() as t:
        make_backups.build_fixture(Path(t))
        files, chapters = make_backups.read(Path(t))
    s.own("POST", "upload/Old.backup&&data.zip", make_backups.packed(files | {"Version.json": {"version": "2.1.5"}}))
    s.own("POST", "upload/Old.backup&&download.zip", make_backups.packed({"Novels/" + k: v for k, v in chapters.items()}))
    servers.docker("exec", "lnb-cloud-host", "mkdir", "/backups/Other things")
    p.restore(p.backups / "full.zip")
    p.dialog(OWN)
    p.picture("host-form")
    for name, host in (("another server", f"{HERE}:{servers.DAV}"), ("no server", f"{HERE}:8799")):
        p.write_only(host)
        p.button("Ok")
        time.sleep(4)
        out[name] = [w for w in p.words() if w not in ("Ok", "Host", host)]
        p.picture("host-" + name.replace(" ", "-"))
    p.write_only(GOOD[OWN][0])
    p.asked(s.host)
    p.button("Ok")
    p.find("Restore", 15)
    p.picture("host-connected")
    out["connected"] = [p.words(), p.asked(s.host)]
    p.button("Backup")
    p.write_only("What?")
    time.sleep(1)
    p.picture("host-question-mark")
    out["question mark"] = [[w for w in p.words() if "?" in w], p.find("Ok")["on"]]
    p.button("Cancel")
    offered = p.back_up(OWN, "Journey", "host-create")
    first = p.task(OWN, "Backup")
    made = {n: s.own("GET", f"download/Journey.backup&&{n}")[1] for n in servers.docker("exec", "lnb-cloud-host", "ls", "/backups/Journey.backup").split()}
    out["backup"] = {"offered": offered, "said": first, "asked": p.asked(s.host), "contents": {n: p.whole(f"host-{n[:-4]}", d) for n, d in sorted(made.items())}}
    p.stop()
    p.dialog(OWN)
    out["the next time"] = [n["words"] for n in p.boxes()]
    for name in ("Journey", "Old"):
        p.fresh()
        p.dialog(OWN)
        p.write_only(GOOD[OWN][0])
        p.button("Ok")
        p.find("Restore", 15)
        p.asked(s.host)
        p.button("Restore")
        time.sleep(3)
        p.picture(f"host-list-{name.lower()}")
        shown = [n["words"] for n in p.nodes() if n["tap"] and n["words"] in ("Journey", "Old", "Other things", "Cancel")]
        p.tap(name)
        out[f"restore {name}"] = {"list": shown, "said": p.task(OWN, "Restore"), "asked": p.asked(s.host)} | p.held(f"host-restored-{name.lower()}")
    return out


@step
def secrets(p: Cloud) -> dict:
    """Connected, closed and opened again, backed up, and disconnected."""
    s, out = p.servers, {}
    for place in (WEB, S3):
        p.connected(place)
        p.back()
    out["connected"] = p.secrets()
    out["sealed"] = p.sealed()
    for place, name in ((WEB, "Sealed"), (S3, "Sealed")):
        p.dialog(place)
        p.back_up(place, name)
        out[f"{place} after a restart"] = p.task(place, "Backup")
    made = [s.web("GET", "LNReader/Sealed.zip")[1], s.bucket("GET", f"/{servers.BUCKET}/LNReader/Sealed.zip")[1]]
    words = [json.dumps({k: v for k, v in json.loads(backup_drive.zipfile.ZipFile(backup_drive.io.BytesIO(m)).read("Setting.json")).items()}) for m in made]
    out["in the backups"] = [any(x in w for x in (servers.WEB_SECRET, servers.S3_SECRET, servers.NAME)) for w in words]
    for place in (WEB, S3):
        p.dialog(place)
        p.button("Disconnect")
        p.back()
    out["disconnected"] = p.secrets()
    out["sealed after disconnecting"] = p.sealed()
    return out


@step
def one_after_another(p: Cloud) -> dict:
    """The other places are connected after WebDAV, which then still signs in with its password."""
    s = p.servers
    p.connected(WEB)
    p.back()
    p.connected(S3)
    p.back()
    p.dialog(OWN)
    p.write_only(GOOD[OWN][0])
    p.button("Ok")
    p.find("Restore", 15)
    p.back()
    out = {"sealed": p.sealed()}
    for place, there in ((WEB, lambda: s.web("GET", "LNReader/After.zip")[0]), (S3, lambda: s.bucket("GET", f"/{servers.BUCKET}/LNReader/After.zip")[0])):
        p.dialog(place)
        p.back_up(place, "After")
        out[place] = [p.task(place, "Backup"), there()]
    return out


def changed(p: Cloud, place: str, gate, put) -> dict:
    """A backup waits behind a slow restore while the same connection is entered again."""
    put("Slow.zip", (p.backups / "full.zip").read_bytes())
    p.connected(place)
    go = gate.slow()
    try:
        p.button("Restore")
        p.rows_shown()
        p.tap("Slow")
        p.until(lambda: any(r["state"] == "running" for r in p.rows()), 20, "a restore at work")
        p.dialog(place)
        p.back_up(place, "Late")
        p.until(lambda: len(p.rows()) == 2, 20, "a backup in the queue")
        queue = p.states()
        p.dialog(place)
        p.button("Edit configuration")
        time.sleep(1)
        p.connect(place)
        p.find("Edit configuration", 20)
    finally:
        go.set()
        gate.go = None
    p.asked(gate)
    first = p.task(place, "Restore")
    said = p.task(place, "Backup")
    p.picture_of_shade(f"{place.split(' ')[0].lower()}-changed")
    return {"queue": queue, "restore": first, "backup": said, "sent": [r for r in p.asked(gate) if r["ask"].split(" ")[0] not in ("GET", "HEAD", "PROPFIND")]}


@step
def changed_webdav(p: Cloud) -> dict:
    s = p.servers
    s.web("MKCOL", "LNReader")
    return changed(p, WEB, s.dav, lambda n, d: s.web("PUT", f"LNReader/{n}", data=d))


@step
def changed_s3(p: Cloud) -> dict:
    s = p.servers
    return changed(p, S3, s.s3, lambda n, d: s.bucket("PUT", f"/{servers.BUCKET}/LNReader/{n}", d))


def main() -> int:
    a = argparse.ArgumentParser()
    a.add_argument("app", choices=("lnreader", "blood")), a.add_argument("out"), a.add_argument("--serial", required=True), a.add_argument("--only", default="")
    a = a.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    make_backups.make(out / "backups")
    p = Cloud(a.app, a.serial, out, out / "backups", "")
    subprocess.run(["adb", "-s", a.serial, "root"], check=True, capture_output=True)
    subprocess.run(["adb", "-s", a.serial, "wait-for-device"], check=True)
    p.sh("for a in com.google.android.inputmethod.latin com.google.android.tts; do pm disable-user --user 0 $a; done")  # A keyboard would cover the buttons.
    kept = out / "steps.json"
    all = json.loads(kept.read_text()) if kept.exists() else {}
    bad = 0
    for name in a.only.split(",") if a.only else STEPS:
        began = time.time()
        with servers.Servers() as p.servers:
            try:
                p.fresh()
                all[name] = STEPS[name](p)
            except Exception as e:
                all[name], bad = {"failed": repr(e)}, bad + 1
        kept.write_text(no_dates(json.dumps(all, ensure_ascii=False, indent=1)) + "\n")
        print(f"{name}: {time.time() - began:.0f} s {all[name].get('failed', '')}", flush=True)
    return min(bad, 1)


if __name__ == "__main__":
    sys.exit(main())
