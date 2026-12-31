#!/usr/bin/env python3
"""Runs every plugin and recorded call through the app itself, for the proof on Android.

  python3 replay_android.py <plugins folder> <recordings folder> <output folder> [--serial S] [--only NAME] [--calls-only]

The debug build must be installed. Its receiver takes one call after another from a server here, installs the
plugin, runs the call through the app's Blood code and network, and gets every recorded page from this server.
Compare the result with reference.mjs by compare.py. Pages of real sites stay on this computer.
"""

import argparse
import collections
import email
import email.policy
import json
import subprocess
import sys
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from replay import DESCRIBE, FROZEN, code_of, trials

APP = "io.github.ribattrw.lnreaderblood.debug"


def body_text(raw: bytes, kind: str) -> str:
    """The body in the recordings' form, where a multipart form stands as name=value pairs."""
    if not kind.startswith("multipart/form-data"):
        return raw.decode(errors="replace")
    form = email.message_from_bytes(b"Content-Type: " + kind.encode() + b"\r\n\r\n" + raw, policy=email.policy.HTTP)
    pairs = [(p.get_param("name", header="content-disposition"), p.get_payload(decode=True).decode()) for p in form.iter_parts()]
    return "&".join("=".join(urllib.parse.quote(x, safe="!'()*~") for x in pair) for pair in pairs)


class Board:
    """The calls still to run, the pages of each, and the answers so far."""

    def __init__(self, jobs):
        self.jobs, self.next, self.done, self.unseen = jobs, 0, {}, collections.defaultdict(list)
        self.lock, self.all_done, self.last = threading.Lock(), threading.Event(), time.time()
        self.left = []
        for j in jobs:
            pages = collections.defaultdict(list)
            for r in j["reqs"]:
                pages[(r["method"].upper(), r["url"], r["body"])].append(r)
            self.left.append(pages)

    def take(self):
        with self.lock:
            if self.next == len(self.jobs):
                return None
            self.next += 1
            return self.next - 1


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    board = None

    def log_message(self, *_):
        pass

    def answer(self, status: int, body: bytes = b"") -> None:
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do(self) -> None:
        b, at = self.board, urllib.parse.urlsplit(self.path)
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        b.last = time.time()
        if at.path == "/next":
            n = b.take()
            if n is None:
                return self.answer(204)
            j = b.jobs[n]
            args = j["args"] if isinstance(j["args"], str) else json.dumps(j["args"])
            return self.answer(200, json.dumps({"number": n, "id": j.get("id", f"replay-{n}"), "code": j["code"], "flow": j.get("flow", "raw"), "args": args}).encode())
        if at.path == "/done":
            told = json.loads(raw)
            b.done[told["number"]] = told
            if len(b.done) == len(b.jobs):
                b.all_done.set()
            return self.answer(200)
        if at.path != "/ask":
            return self.answer(404)  # The WebView's own wish for the site's icon.
        ask = dict(urllib.parse.parse_qsl(at.query, keep_blank_values=True, errors="surrogatepass"))
        n = int(ask["number"])
        key = (self.command, ask["url"], body_text(raw, self.headers.get("Content-Type", "")))
        plain = (*key[:2], ",".join(map(str, raw)))  # A body of bytes stands as their numbers in the recordings.
        with b.lock:
            left = b.left[n][key] or b.left[n][plain]
            r = left.pop(0) if left else None
        if r is None:
            if "page" not in ask:
                b.unseen[n].append(json.dumps(key, ensure_ascii=False, separators=(",", ":")))
            return self.answer(599)  # NOT_RECORDED in probe.blood
        self.answer(200, r["resp"].encode(ask.get("encoding") or "utf8", "replace"))

    do_GET = do_POST = do_PUT = do_HEAD = do


def adb(serial: str, *args: str) -> str:
    return subprocess.run(["adb", *(["-s", serial] if serial else []), *args], check=True, capture_output=True, text=True).stdout


def make_plugins_folder(serial: str) -> None:
    """Makes the folder the app keeps plugins in. An x86_64 emulator's ARM translation lets Blood make one folder but
    not two at once, see BLOOD-ISSUES.md. The app still makes each plugin's own folder."""
    adb(serial, "root"), adb(serial, "wait-for-device")
    adb(serial, "shell", f"cd /data/data/{APP} && su $(stat -c %u .) mkdir -p files/Plugins")


def through_app(serial: str, jobs: list, workers: int = 1) -> Board:
    """Runs `jobs` in the installed debug app, each in its own thread there, and waits for the answers."""
    board = Handler.board = Board(jobs)
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_address[1]
    make_plugins_folder(serial)
    adb(serial, "reverse", f"tcp:{port}", f"tcp:{port}")
    try:
        adb(serial, "shell", "am", "broadcast", "-n", f"{APP}/io.github.ribattrw.lnreaderblood.plugins.ProbeReceiver",
            "--es", "url", f"http://127.0.0.1:{port}", "--ei", "workers", str(workers))
        # Android stops an app that works out of sight after some seconds. Before Android 14 there is no such command.
        subprocess.run(["adb", "-s", serial, "shell", f"am unfreeze --sticky {APP}"], capture_output=True)
        while not board.all_done.wait(5):
            if time.time() - board.last > 180:
                print("the app stopped asking", file=sys.stderr)
                break
    finally:
        adb(serial, "reverse", "--remove", f"tcp:{port}")
        server.shutdown()
    return board


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("plugins"), p.add_argument("recordings"), p.add_argument("out")
    p.add_argument("--serial", default=""), p.add_argument("--only", default=""), p.add_argument("--workers", type=int, default=4)
    p.add_argument("--calls-only", action="store_true")
    a = p.parse_args()
    jobs = []
    if not a.calls_only:
        urls = [x["url"] for x in json.loads((Path(a.plugins) / ".dist/plugins.min.json").read_text()) if a.only in x["url"]]
        jobs += [{"load": u, "code": code_of(a.plugins, u) + DESCRIBE, "args": ["parseNovel", []], "reqs": []} for u in urls]
    files = sorted(f for f in Path(a.recordings).glob("*.json") if a.only in f.name)
    for f in files:
        d = json.loads(f.read_text())
        jobs += [{"file": f.name, "url": d["url"], "step": s, "code": FROZEN + code_of(a.plugins, d["url"]), "args": args, "reqs": s["reqs"]} for s, args in trials(d)]
    began = time.time()
    board = through_app(a.serial, jobs, a.workers)
    loads, logs = {}, {f.name: {"url": "", "log": []} for f in files}
    for n, j in enumerate(jobs):
        told = board.done.get(n, {"ok": False, "said": "the app gave no answer"})
        if "load" in j:
            loads[j["load"]] = json.loads(told["said"]) if told["ok"] else {"error": told["said"]}
            continue
        out = '{"ok":' + told["said"] + "}" if told["ok"] else json.dumps({"err": told["said"]}, ensure_ascii=False)
        log = logs[j["file"]]
        log["url"] = j["url"]
        log["log"].append({"method": j["step"]["method"], "args": j["step"]["args"], "out": out, "unseen": board.unseen[n]})
    folder = Path(a.out) / "all-200"
    folder.mkdir(parents=True, exist_ok=True)
    (Path(a.out) / "loads.json").write_text(json.dumps(loads, ensure_ascii=False))
    for name, d in logs.items():
        (folder / name).write_text(json.dumps(d, ensure_ascii=False))
    print(f"{len(board.done)} of {len(jobs)} answered in {time.time() - began:.0f} s")
    for t in sorted(board.done.values(), key=lambda t: -t["ms"])[:5]:
        print(f"{t['ms'] / 1000:.2f} s: {jobs[t['number']].get('file') or jobs[t['number']]['load'].split('/')[-1]}")
    return 0 if len(board.done) == len(jobs) else 1


if __name__ == "__main__":
    sys.exit(main())
