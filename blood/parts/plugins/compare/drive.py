#!/usr/bin/env python3
"""Does the same steps on the Plugins tab of LNReader and of this app, and writes down what each did.

  python3 drive.py lnreader|blood <output folder> --serial emulator-5554 [--only STEP,STEP]

Needs a rooted emulator with the app installed; the app's own data is wiped. LNReader is its x86_64 release build of
the reference commit, this app its debug build. shop.py is the repository and the site, and nothing else is asked.
Every step gives one entry of steps.json; pictures of the screens go beside it.
"""

import argparse
import base64
import hashlib
import json
import re
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from replay_android import through_app
from shop import Shop

PACKAGES = {"lnreader": "com.rajarsheechatterjee.LNReader.preRelease", "blood": "io.github.ribattrw.lnreaderblood.debug"}
TABS = ["Library", "Updates", "History", "Browse", "More"]
STEPS = {}


def step(f):
    STEPS[f.__name__] = f
    return f


class Phone:
    def __init__(self, app: str, serial: str, out: Path, shop: Shop):
        self.app, self.serial, self.out, self.shop = app, serial, out, shop
        self.package = PACKAGES[app]
        self.files = f"/data/data/{self.package}/files"

    def raw(self, command: str, stdin: bytes = b"") -> bytes:
        return subprocess.run(["adb", "-s", self.serial, "exec-out" if not stdin else "shell", command], input=stdin, capture_output=True, timeout=90).stdout

    def sh(self, command: str, stdin: str = "") -> str:
        return self.raw(command, stdin.encode()).decode(errors="replace")

    # ---- the screen ----

    def nodes(self) -> list[dict]:
        for _ in range(6):
            said = self.sh("uiautomator dump /data/local/tmp/w.xml >/dev/null 2>&1 && cat /data/local/tmp/w.xml && rm /data/local/tmp/w.xml")
            if "<hierarchy" in said:
                break
        else:
            raise RuntimeError("the screen could not be read")
        out = []
        for n in ET.fromstring(said[said.index("<"):]).iter("node"):
            box = [int(x) for x in re.findall(r"\d+", n.get("bounds"))]
            words = "".join(c for c in n.get("text") or n.get("content-desc") if not 0xE000 <= ord(c) <= 0x10FFFF or 0x20000 <= ord(c) < 0xE0000)
            out.append({"words": words.strip(), "box": box, "on": n.get("enabled") == "true", "tap": n.get("clickable") == "true", "checked": n.get("checked") == "true", "class": n.get("class"), "package": n.get("package")})
        return out

    def words(self) -> list[str]:
        """What the screen says from top to bottom, without the phone's own bars."""
        # LNReader gives the words of its banner and of Retry twice, first as the button's after a comma.
        own = [n for n in self.nodes() if n["words"] and not n["words"].startswith(", ") and n["package"] != "com.android.systemui"]
        own.sort(key=lambda n: ((n["box"][1] + n["box"][3]) // 2 // 24, n["box"][0]))
        out = []
        for n in own:
            if n["words"] not in out[-3:]:
                out.append(n["words"])
        # LNReader's bottom bar gives the name of each tab twice, for its button and for the text in it, and a badge's
        # number on its own before them. Blood gives a tab's name and number as one.
        bar = [w.partition(", ") for w in out[-5:]]
        if [name for name, _, _ in bar] != TABS or not all(n.isdigit() for _, comma, n in bar if comma):
            return out
        rest = out[:-5]
        return rest if rest[-5:] == TABS else rest + [n for _, _, n in bar if n] + TABS

    def find(self, words: str, seconds: float = 15, near: str = "") -> dict:
        end = time.time() + seconds
        while True:
            all = [n for n in self.nodes() if n["words"] == words or (words.endswith("*") and n["words"].startswith(words[:-1]))]
            if all:
                return sorted(all, key=lambda n: not n["tap"])[0]
            if time.time() > end:
                self.picture("lost")
                raise RuntimeError(f"no {words!r} on the screen: {self.words()}")

    def seen(self, words: str) -> bool:
        return any(n["words"] == words for n in self.nodes())

    def tap(self, words: str) -> None:
        b = self.find(words)["box"]
        self.sh(f"input tap {(b[0] + b[2]) // 2} {(b[1] + b[3]) // 2}")
        time.sleep(1)

    def back(self) -> None:
        self.sh("input keyevent 4")
        time.sleep(1)

    def pull(self) -> None:
        self.sh("input swipe 540 900 540 1900 500")

    def picture(self, name: str) -> None:
        (self.out / f"{name}.png").write_bytes(self.raw("screencap -p"))

    def toasts(self, act, until=None, seconds: float = 8) -> list[str]:
        """The toasts that show while `act` runs and for some time after."""
        got, stop = [], threading.Event()

        def look():
            while not stop.is_set():
                for t in re.findall(r"ToastRecord\{.*?text=(.*?) duration=", self.sh("for i in 1 2 3 4 5 6; do dumpsys notification | grep ToastRecord; sleep 0.1; done")):
                    if t not in got:
                        got.append(t)
        w = threading.Thread(target=look)
        w.start()
        act()
        end = time.time() + seconds
        while time.time() < end and not (until and len(got) >= until):
            time.sleep(0.2)
        stop.set()
        w.join()
        return got

    # ---- the app and what it keeps ----

    def open(self) -> None:
        self.sh(f"am start -W -n $(cmd package resolve-activity --brief {self.package} | tail -1)")
        time.sleep(4)

    def stop(self) -> None:
        self.sh(f"am force-stop {self.package}")

    def sql(self, file: str, query: str) -> list:
        return [json.loads(l) for l in self.sh(f"sqlite3 {self.files}/SQLite/{file}", query).splitlines() if l.startswith("{")]

    def mmkv(self, name: str) -> dict:
        """Reads LNReader's settings file: each key with its value; a later one replaces an earlier. MMKV brings the size at
        the file's start up to date only now and then, and keeps the true one at byte 28 of the file beside it."""
        d, at, out = self.raw(f"cat {self.files}/mmkv/{name}"), 0, {}
        end = 4 + int.from_bytes(self.raw(f"cat {self.files}/mmkv/{name}.crc")[28:32], "little")

        def number():
            nonlocal at
            n = shift = 0
            while True:
                b, at = d[at], at + 1
                n |= (b & 127) << shift
                shift += 7
                if b < 128:
                    return n

        def part():
            nonlocal at
            n = number()
            at += n
            return d[at - n:at]
        at = 4
        number()
        while at < end:
            key, value = part().decode(), part()
            if not value:
                out.pop(key, None)
                continue
            keep, at, d = (at, d), 0, value
            n = number()
            out[key] = value[at:].decode(errors="replace") if len(value) - at == n else value.hex()
            at, d = keep
        return out

    def kept(self, store: str = "app") -> dict:
        if self.app == "lnreader":
            return self.mmkv("mmkv.default" if store == "app" else "plugin_db")
        return {r["k"]: r["v"] for r in self.sql("settings.db", f"SELECT json_object('k', key, 'v', value) FROM Setting WHERE store = '{store}';")}

    def list(self, key: str) -> list:
        return json.loads(self.kept().get(key) or "[]")

    def installed(self) -> list:
        return [f"{p['id']} {p['version']}{' update' if p.get('hasUpdate') else ''}{' settings' if p.get('hasSettings') else ''}" for p in self.list("INSTALL_PLUGINS")]

    def code(self) -> dict:
        said = self.sh(f"cd {self.files}/Plugins 2>/dev/null && find . -type f -exec md5sum {{}} +")
        return {l.split()[1][2:]: l.split()[0] for l in sorted(said.splitlines(), key=lambda l: l.split()[1])}

    def repositories(self, *urls: str) -> None:
        self.stop()
        rows = "".join(f"INSERT INTO Repository (url) VALUES ('{u}');" for u in urls)
        self.sh(f"sqlite3 {self.files}/SQLite/lnreader.db", "DELETE FROM Repository;" + rows + "PRAGMA wal_checkpoint(TRUNCATE);")
        self.sh(f"chown -R $(stat -c %u:%g {self.files}) {self.files}/SQLite")

    def plugins(self) -> None:
        """Opens the app on its Plugins tab."""
        self.open()
        self.tap("Browse*")
        self.tap("Plugins")
        time.sleep(2)

    def refresh(self) -> list[str]:
        before = len(self.shop.asked)
        self.pull()
        time.sleep(4)
        return self.shop.paths(before)

    def popular(self) -> None:
        """Has the installed plugin `tester` run its list of popular novels, from the Sources tab where there is one."""
        before = len(self.shop.told)
        if self.app == "blood":
            said = through_app(self.serial, [{"id": "tester", "code": "", "flow": "popular", "args": [1, False, None], "reqs": []}]).done
            if len(self.shop.told) == before:
                raise RuntimeError(f"the plugin told nothing: {said}")
        else:
            self.tap("Sources")
            self.tap("Tester")
        if not self.shop.wait(lambda: len(self.shop.told) > before, 40):
            self.picture("lost")
            raise RuntimeError(f"the plugin told nothing: {self.words()}")
        time.sleep(3)


def hashed(text: str) -> str:
    return hashlib.md5(text.encode()).hexdigest()


# ---- the steps, in this order ----

@step
def empty(p: Phone) -> dict:
    p.stop()
    p.sh(f"pm clear {p.package}")
    p.open()
    p.tap("Complete")
    time.sleep(3)
    p.tap("Browse*")
    p.tap("Plugins")
    time.sleep(2)
    out = {"screen": p.words()}
    p.picture("empty")
    for button in ("Repositories", "Browse Settings"):
        if p.seen(button):
            p.tap(button)
            out[button] = p.words()[:4]
            p.back()
    return out


@step
def two_repositories(p: Phone) -> dict:
    s = p.shop
    p.repositories(f"{s.site}/one", f"{s.site}/two")
    before = len(s.asked)
    p.plugins()
    time.sleep(3)
    opening = s.paths(before)
    pulled = p.refresh()
    p.picture("list")
    return {"asked on opening": opening, "asked on a pull": pulled, "available": [f"{a['id']} {a['version']} {a['name']}" for a in p.list("AVAILABLE_PLUGINS")], "screen": p.words()}


@step
def website(p: Phone) -> dict:
    before = len(p.shop.asked)
    p.tap("Open the website for Alpha")
    time.sleep(5)
    out = {"asked": p.shop.paths(before), "screen": [w for w in p.words() if "Made-up" in w or "Alpha" in w or "alpha" in w]}
    p.picture("website")
    p.back()
    p.find("Install Alpha")
    return out


@step
def install(p: Phone) -> dict:
    s, out = p.shop, {}
    s.slow["one/alpha.js"] = 6
    before = len(s.asked)
    out["alpha"] = {"toasts": p.toasts(lambda: (p.tap("Install Alpha"), p.tap("Install Alpha")), 1, 12)}
    # LNReader's code means to switch the button off while it installs, but the second tap downloads again. Blood switches it off.
    out["downloads after two taps"] = s.paths(before).count("/one/alpha.js")
    s.slow.clear()
    first = next(r for r in s.asked[before:] if r["path"] == "/one/alpha.js")
    out["alpha"]["headers"] = sorted(k.lower() + ": " + v for k, v in first["headers"] if k.lower() in ("pragma", "cache-control", "user-agent"))
    for name in ("Beta", "Gamma", "Tester"):
        out[name.lower()] = {"toasts": p.toasts(lambda: p.tap(f"Install {name}"), 1)}
        time.sleep(3)
    out["broken"] = {"toasts": p.toasts(lambda: p.tap("Install Broken"), 1)}
    time.sleep(3)
    s.slow["one/stalled.js"] = 40
    began = time.time()
    out["stalled"] = {"toasts": p.toasts(lambda: p.tap("Install Stalled"), 1, 30)}
    out["stalled"]["gave up after about 15 s"] = 14 < time.time() - began < 22
    s.slow.clear()
    out |= {"installed": p.installed(), "code": p.code(), "right code": p.code().get("alpha/index.js") == hashed(s.code("alpha", "one"))}
    p.picture("installed")
    out["screen"] = p.words()
    return out


@step
def update(p: Phone) -> dict:
    s, out = p.shop, {}
    s.versions |= {"alpha": "1.0.1", "beta": "1.0.10", "gamma": "2.0.0"}
    p.refresh()
    p.picture("updates")
    out |= {"screen": p.words(), "marked": p.installed()}
    out["alpha"] = {"toasts": p.toasts(lambda: p.tap("Update Alpha"), 1), "installed": p.installed(), "right code": p.code().get("alpha/index.js") == hashed(s.code("alpha", "one"))}
    time.sleep(3)
    before = len(s.asked)
    out["all"] = {"toasts": sorted(p.toasts(lambda: p.tap("Update all"), 2)), "asked": s.paths(before)}
    out |= {"installed": p.installed(), "code": p.code()}
    out["screen after"] = p.words()
    return out


@step
def unreachable(p: Phone) -> dict:
    s, out = p.shop, {}
    listed = lambda: [a["id"] for a in p.list("AVAILABLE_PLUGINS")]
    for name, up in (("one repository away", {"one": True, "two": False}), ("both away", {"one": False, "two": False})):
        s.up.update(up)
        out[name] = {"asked": sorted(set(p.refresh())), "available": listed(), "banner": [w for w in p.words() if "reach" in w]}
    p.picture("unreachable")
    s.up.update(one=True, two=True)
    before = len(s.asked)
    p.tap("Couldn't reach plugin repositories*")
    time.sleep(4)
    out["banner tapped"] = {"asked": s.paths(before), "available": listed(), "banner": [w for w in p.words() if "reach" in w]}
    p.repositories(f"{s.site}/one", f"{s.site}/two", f"{s.site}/three")
    s.up["three"] = False
    p.plugins()
    p.refresh()
    p.picture("never-reached")
    out["one that was never reached"] = {"available": listed(), "installed": p.installed(), "banner": [w for w in p.words() if "reach" in w]}
    p.repositories(f"{s.site}/one", f"{s.site}/two")
    p.plugins()
    p.refresh()
    return out


@step
def details(p: Phone) -> dict:
    p.tap("Open details for Beta")
    out = {"screen": p.words()}
    p.picture("details")
    before = len(p.shop.asked)
    p.tap("Website")
    time.sleep(5)
    out["website asks"] = p.shop.paths(before)
    p.back()
    p.back()
    return out


@step
def settings(p: Phone) -> dict:
    values = lambda: {k: json.loads(v)["value"] for k, v in sorted(p.kept("plugins").items()) if k.startswith("tester_DB_")}
    p.tap("Open settings for Tester")
    out = {"screen": p.words(), "at first": values()}
    p.picture("settings")
    p.tap("Hide locked chapters")
    out["switch"] = values()
    p.tap("Edit Chapter order")
    out["choices"] = p.words()
    p.picture("settings-choices")
    p.tap("Oldest first")
    out["select"] = values()
    p.tap("Toggle Groups")
    p.tap("Group B")
    p.tap("Group A")
    out["groups"] = values()
    p.tap("main")  # LNReader's label "Server name" is a node above the field's edge.
    p.sh("input keyevent 123 && input text -2")
    time.sleep(1)
    p.sh("input keyevent 66")
    time.sleep(1)
    out["text"] = values()
    p.picture("settings-after")
    p.stop()  # An open keyboard may take a Back or not, so the app starts again.
    p.plugins()
    p.tap("Open settings for Tester")
    p.tap("Toggle Groups")
    out["reopened"] = p.words()
    p.back()
    return out


@step
def modules(p: Phone) -> dict:
    s = p.shop
    before = len(s.asked)
    p.popular()
    asked = {}
    for r in s.asked[before:]:
        if r["path"].startswith(("/echo", "/moved", "/gbk", "/sjis", "/broken", "/proto", "/told")):
            sent = [f"{k}: {v}" for k, v in r["headers"] if k.lower() not in ("content-length",)]
            asked.setdefault(f"{r['method']} {r['path']}", {"headers": sorted(sent, key=str.lower), "body": r["body"] if "told" not in r["path"] else ""})  # LNReader loads its next page too, with what the first one left.
    told = json.loads(json.dumps(s.told[-1]).replace(s.site, "SITE"))
    asked = json.loads(json.dumps(asked).replace(s.site.split("//")[1], "HOST").replace(s.site, "SITE"))
    if p.app == "lnreader":
        p.picture("cover")
        p.back()
    else:
        through_app(p.serial, [{"id": "tester", "code": "", "flow": "image", "args": f"{s.site}/cover.png", "reqs": []}])
    cover = [r for r in s.asked[before:] if r["path"] == "/cover.png"][-1]
    asked["cover"] = sorted(f"{k}: {v}".replace(s.site.split("//")[1], "HOST") for k, v in cover["headers"])
    return {"told": told, "asked": asked}


@step
def posted_picture(p: Phone) -> dict:
    """The cover of a plugin that wants its pictures asked for with a method and a body of its own."""
    s = p.shop
    since = len(s.asked)
    if p.app == "lnreader":
        p.stop()
        p.open()
        p.tap("Browse*")
        p.tap("Gamma")
        s.wait(lambda: any(r["path"] == "/cover-posted.png" for r in s.asked[since:]))
        p.picture("posted-cover")
        p.back()
    else:
        through_app(p.serial, [{"id": "gamma", "code": "", "flow": "image", "args": f"{s.site}/cover-posted.png", "reqs": []}])
    r = [r for r in s.asked[since:] if r["path"] == "/cover-posted.png"][-1]
    headers = sorted(f"{k}: {v}".replace(s.site.split("//")[1], "HOST") for k, v in r["headers"])
    return {"method": r["method"], "headers": headers, "body": base64.b64decode(r["body"]).decode()}


@step
def web_storage(p: Phone) -> dict:
    p.stop()
    p.plugins()
    p.tap("Open details for Tester")
    p.tap("Website")
    time.sleep(8)
    p.back()
    p.back()
    p.popular()
    told = p.shop.told[-1]
    return {"local": told["local"], "session": told["session"]}


def remove(p: Phone) -> None:
    """Uninstalls the plugin whose details are open."""
    p.tap("Uninstall")
    p.find("Are you sure you want to uninstall*")
    yes = [n for n in p.nodes() if n["words"] in ("OK", "Ok", "Uninstall")][-1]["box"]
    p.sh(f"input tap {(yes[0] + yes[2]) // 2} {(yes[1] + yes[3]) // 2}")


@step
def uninstall(p: Phone) -> dict:
    p.stop()
    p.plugins()
    out = {"last used before": p.kept().get("LAST_USED_PLUGIN")}
    p.tap("Open details for Tester")
    p.tap("Uninstall")
    out["question"] = p.words()
    p.picture("uninstall")
    p.tap("Cancel")
    out["kept on Cancel"] = "tester/index.js" in p.code()
    out["toasts"] = p.toasts(lambda: remove(p), 1)
    time.sleep(2)
    out |= {"code": sorted(p.code()), "installed": p.installed(), "values left": sorted(k for k in p.kept("plugins") if k.startswith("tester")), "last used": p.kept().get("LAST_USED_PLUGIN"), "screen": p.words()}
    return out


@step
def missing_code(p: Phone) -> dict:
    p.stop()
    p.sh(f"rm {p.files}/Plugins/alpha/index.js")
    p.shop.slow["one/alpha.js"] = 40
    p.open()
    out = {"first screen shows while the download stalls": bool(p.find("Browse*", 6))}
    p.picture("stalled-start")
    time.sleep(16)
    out |= {"code after it gave up": p.code(), "installed after it gave up": p.installed()}
    p.shop.slow.clear()
    p.stop()
    before = len(p.shop.asked)
    p.open()
    time.sleep(8)
    return out | {"asked": [x for x in p.shop.paths(before) if x.endswith(".js")], "code": p.code(), "installed": p.installed()}


@step
def old_folder(p: Phone) -> dict:
    p.stop()
    old = f"/sdcard/Android/data/{p.package}/files/Plugins"
    owner = p.sh(f"stat -c %u {p.files}").strip()
    p.sh(f"mkdir -p {old} && mv {p.files}/Plugins/beta {old}/beta && chown -R {owner} /data/media/0/Android/data/{p.package}/files/Plugins")
    before = len(p.shop.asked)
    p.open()
    time.sleep(6)
    return {"asked": [x for x in p.shop.paths(before) if x.endswith((".js", ".css"))], "code": p.code(), "old files stay": sorted(p.sh(f"ls {old}/beta").split())}


@step
def restored(p: Phone) -> dict:
    """A backup's list of plugins came back without gamma's code. LNReader's own function answers in Node, as its restore needs
    the system's file picker; this app's answers on the phone."""
    p.stop()
    p.sh(f"rm {p.files}/Plugins/gamma/index.js")
    if p.app == "blood":
        p.shop.up["one/gamma.js"] = False  # Its start would fetch the code again.
        p.open()
        time.sleep(4)
        said = through_app(p.serial, [{"id": "", "code": "", "flow": "reload", "args": "", "reqs": []}]).done[0]["said"]
        p.shop.up.clear()
        return {"dropped": json.loads(said), "installed": p.installed()}
    all = p.list("INSTALL_PLUGINS")
    code = {f[:-9]: p.sh(f"cat {p.files}/Plugins/{f}") for f in p.code() if f.endswith("/index.js")}
    said = subprocess.run(["node", Path(__file__).with_name("restored.cjs")], input=json.dumps({"installed": all, "code": code}), capture_output=True, text=True, check=True).stdout
    kept = json.loads(said)["installed"]
    return {"dropped": json.loads(said)["dropped"], "installed": [i for i, a in zip(p.installed(), all) if a in kept]}


@step
def removed_while_updating(p: Phone) -> dict:
    p.shop.versions["beta"] = "1.0.20"
    p.plugins()
    p.refresh()
    p.shop.slow["one/beta.js"] = 14
    p.tap("Update Beta")
    p.tap("Open details for Beta")
    remove(p)
    time.sleep(2)
    out = {"installed at once": p.installed()}
    time.sleep(16)
    p.shop.slow.clear()
    return out | {"installed after the download": p.installed(), "code": p.code(), "screen": p.words()}


def thumb(p: Phone) -> int:
    """How far the scrollbar's thumb stands below the top of the list, in pixels."""
    said = p.raw("screencap")
    wide, at = int.from_bytes(said[:4], "little"), p.edge - 25
    top = p.find("Plugins")["box"][3]
    for y in range(top + 10, len(said) // 4 // wide):
        r, g, b, _ = said[16 + (y * wide + at) * 4:][:4]
        if r < 60 and b > 150:
            return y - top
    raise RuntimeError("no thumb on the screen")


@step
def skeleton_and_thumb(p: Phone) -> dict:
    p.shop.long = 400
    p.repositories(f"{p.shop.site}/one")
    p.plugins()
    time.sleep(3)
    p.refresh()
    p.picture("long-list")
    p.stop()
    p.open()
    p.tap("Browse*")
    b = p.find("Plugins")["box"]
    film = subprocess.Popen(["adb", "-s", p.serial, "shell", "screenrecord --time-limit 4 /data/local/tmp/tab.mp4"])
    time.sleep(1.5)
    p.sh(f"input tap {(b[0] + b[2]) // 2} {(b[1] + b[3]) // 2}")
    film.wait()
    (p.out / "tab.mp4").write_bytes(p.raw("cat /data/local/tmp/tab.mp4 && rm /data/local/tmp/tab.mp4"))
    names = lambda: [w for w in p.words() if w.startswith("Made up")]
    out = {"at the top": names()[:3]}
    for to in (1300, 2050):
        # A short scroll brings the thumb out for a moment; it then sits near the top of the list, at the right edge. The
        # drag is slow, as both apps lose the finger's first jump, which is longer for a quick one.
        p.sh(f"input swipe 500 1500 500 1300 200; input swipe {p.edge} {p.top} {p.edge} {to} 5000")
        time.sleep(0.4)
        at = thumb(p)  # Before the picture, as the thumb fades after 1.2 seconds.
        p.picture(f"thumb-{to}")
        out[f"dragged to {to}"] = {"rows": names()[:3], "thumb": at}
        p.stop()
        p.plugins()
    # To the very end and back to the top, in quick drags. The list is nudged in between, to bring the thumb out again.
    # The pause is a person's: a touch 0.03 s after the nudge can come before a slow emulator has drawn the thumb.
    p.sh(f"input swipe 500 1500 500 1300 200; input swipe {p.edge} {p.top} {p.edge} 2380 1500")
    out["dragged to the end"] = names()[-3:]
    p.sh(f"input swipe 500 1300 500 1400 200; sleep 0.3; input swipe {p.edge} 2060 {p.edge} 300 1500")
    out["dragged back"] = names()[:3]
    return out


def main() -> int:
    a = argparse.ArgumentParser()
    a.add_argument("app", choices=PACKAGES), a.add_argument("out"), a.add_argument("--serial", required=True)
    a.add_argument("--only", default=""), a.add_argument("--edge", type=int, default=1070), a.add_argument("--top", type=int, default=560)
    a.add_argument("--port", type=int, default=18473)
    a = a.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    # The apps remember the addresses, so a later run with --only needs the same port and versions.
    p = Phone(a.app, a.serial, out, Shop(port=a.port))
    p.edge, p.top = a.edge, a.top
    subprocess.run(["adb", "-s", a.serial, "root"], check=True, capture_output=True)
    subprocess.run(["adb", "-s", a.serial, "wait-for-device"], check=True)
    kept, versions = out / "steps.json", out / "versions.json"
    if a.only and versions.exists():
        p.shop.versions = json.loads(versions.read_text())
    all = json.loads(kept.read_text()) if kept.exists() else {}
    bad = 0
    for name in a.only.split(",") if a.only else STEPS:
        began = time.time()
        try:
            all[name] = json.loads(json.dumps(STEPS[name](p)).replace(p.shop.site, "SITE"))
        except Exception as e:
            all[name], bad = {"failed": repr(e)}, bad + 1
        kept.write_text(json.dumps(all, ensure_ascii=False, indent=1))
        versions.write_text(json.dumps(p.shop.versions))
        (out / "asked.json").write_text(json.dumps(p.shop.asked, indent=1))
        print(f"{name}: {time.time() - began:.0f} s {all[name].get('failed', '')}", flush=True)
    return min(bad, 1)


if __name__ == "__main__":
    sys.exit(main())
