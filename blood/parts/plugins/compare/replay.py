#!/usr/bin/env python3
"""Runs every plugin and recorded call through the app's own engine on this computer, for quick work on it.

  python3 replay.py <plugins folder> <recordings folder> <output folder> [--as-recorded] [--only NAME]

It uses c/engine.c and the shipped runtime, but not the Blood code around them; replay_android.py does the same on Android
through all of it. Compare either result with reference.mjs by compare.py.
"""

import argparse
import collections
import ctypes as C
import json
import multiprocessing
import os
import subprocess
import sys
import tempfile
import time
import urllib.parse
from pathlib import Path

HERE = Path(__file__).resolve().parent
PART = HERE.parent
DONE, FAILED, ASKED, LOAD, RUN = 1, 2, 3, 4, 5
FROZEN = (HERE / "frozen.js").read_text()
lib = None


def build() -> str:
    out = Path(tempfile.gettempdir()) / f"lnb-engine-{os.getpid()}.so"
    subprocess.run(["clang", "-std=gnu23", "-O2", "-w", "-shared", "-fPIC", f"-I{PART / 'vendor'}", "-o", str(out),
                    str(PART / "c/engine.c"), str(PART / "vendor/quickjs-amalgam.c"), str(HERE / "bridge_here.c"),
                    "-licui18n", "-licuuc", "-lm", "-lpthread"], check=True)
    return str(out)


def start(path: str) -> None:
    global lib
    lib = C.CDLL(path)
    B, N, H, I = C.c_char_p, C.c_size_t, C.c_uint64, C.c_int64
    for name, args, res in [
        ("set_runtime", [B, N], C.c_int32), ("open", [B, N, I], H), ("close", [H], None),
        ("start", [H, B, N, B, N], I), ("answer", [H, I, C.c_int32, B, N, B, N], None),
        ("wait", [H, I, C.POINTER(H)], C.c_int32), ("begin", [H, B, N, B, N, B, N], C.c_int32),
        ("store", [H, H, B, N], None), ("load", [H, B, N, B, N], None), ("said", [H, B, N], H),
        ("run", [H], None), ("rest", [H, C.c_int32], None), ("write", [H], H), ("item_id", [H], I),
        ("item_op", [H, B, N], H), ("item_head", [H, B, N], H), ("item_body", [H, B, N], H),
        ("item_free", [H], None), ("memory", [H], I), ("forget", [B, N], None),
    ]:
        f = getattr(lib, "lnb_js_" + name)
        f.argtypes, f.restype = args, res
    code = (PART / "shell/assets/plugins_runtime.txt").read_bytes()
    assert lib.lnb_js_set_runtime(code, len(code))


def text(f, *at) -> bytes:
    n = f(*at, None, 0)
    b = C.create_string_buffer(n + 1)
    f(*at, b, n)
    return b.raw[:n]


def body_text(body: dict, raw: bytes) -> str:
    if body["kind"] == "bytes":
        return ",".join(map(str, raw))
    if body["kind"] != "form":
        return raw.decode()
    out, at = [], 0
    for p in body["parts"]:
        v = raw[at:at + p["size"]].decode()
        at += p["size"]
        out.append("=".join(urllib.parse.quote(x, safe="!'()*~") for x in (p["name"], v)))
    return "&".join(out)


def call(code: str, flow: str, args: list, reqs: list, recorded: bool, limit: int = 600_000):
    """One call in a new engine. Answers its words, what went unanswered, and the engine's size."""
    left = collections.defaultdict(list)
    for r in reqs:
        left[(r["method"], r["url"], r["body"])].append(r)
    name = b"replay"
    lib.lnb_js_forget(name, len(name))
    h = lib.lnb_js_open(name, len(name), limit)
    a = json.dumps(args).encode()
    id_ = lib.lnb_js_start(h, flow.encode(), len(flow), a, len(a))
    unseen, size, took, spent = [], 0, C.c_uint64(), 0.0
    while True:
        what = lib.lnb_js_wait(h, id_, C.byref(took))
        t = time.time()
        if what == LOAD:
            ok = lib.lnb_js_begin(h, b"UA", 2, b"Asia/Singapore", 14, b"en-US", 5)
            lib.lnb_js_store(h, 0, b"[]", 2)
            src = (FROZEN + code).encode("utf8", "surrogatepass")
            lib.lnb_js_load(h, name, len(name), src, len(src))
            lib.lnb_js_rest(h, ok and len(text(lib.lnb_js_said, h)) > 0)
        elif what == RUN:
            lib.lnb_js_run(h)
            while w := lib.lnb_js_write(h):
                lib.lnb_js_item_free(w)
            size = max(size, lib.lnb_js_memory(h))
            lib.lnb_js_rest(h, 1)
        elif what == ASKED:
            i = took.value
            op, id2 = text(lib.lnb_js_item_op, i).decode(), lib.lnb_js_item_id(i)
            head, raw = json.loads(text(lib.lnb_js_item_head, i)), text(lib.lnb_js_item_body, i)
            lib.lnb_js_item_free(i)
            key = (head.get("method", "GET"), head["url"], body_text(head.get("body", {"kind": "none"}), raw))
            r = left[key].pop(0) if left[key] else None
            if r is None and op != "fetch_via_webview":
                unseen.append(json.dumps(key, ensure_ascii=False, separators=(",", ":")))
            if r is None or (recorded and not r["status"]):
                why = b"fetch failed: not recorded"
                lib.lnb_js_answer(h, id2, 0, why, len(why), b"", 0)
            else:
                status = r["status"] if recorded else 200
                page = r["resp"].encode("utf8", "surrogatepass")
                if op == "fetch_text" and not 200 <= status < 300:
                    page = b""
                told = json.dumps({"status": status, "status_text": "", "url": "", "redirected": False, "headers": [],
                                   "ok": 200 <= status < 300, "title": ""}).encode()
                lib.lnb_js_answer(h, id2, 1, told, len(told), page, len(page))
        else:
            said = text(lib.lnb_js_item_head, took.value).decode()
            lib.lnb_js_item_free(took.value)
            lib.lnb_js_close(h)
            return what == DONE, said, unseen, size, spent
        spent += time.time() - t


# Makes a plugin tell its fields and which calls it has.
DESCRIBE = ";const __p=exports.default;" + "exports.default={parseNovel:async()=>{const p=__p,v={};for(const k of Object.keys(p).sort())if(typeof p[k]!=='function'&&k!=='imageRequestInit')v[k]=p[k];return{values:v,calls:['popularNovels','parseNovel','parseChapter','searchNovels','parsePage','resolveUrl','getFilterSuggestions'].map(k=>typeof p[k])}}}"


def code_of(plugins: str, url: str) -> str:
    return (Path(plugins) / urllib.parse.unquote(url.split("/plugins/v3.0.0/")[1])).read_text()


def trials(d: dict) -> list:
    """The calls of one recording, each with what `raw` takes."""
    out = []
    for s in d["log"]:
        if "method" in s:
            out.append((s, [s["method"], [{**a, "filters": "$filters"} if isinstance(a, dict) and a.get("filters") == "$" else a for a in s["args"]]]))
    return out


def one(job):
    plugins, path, recorded = job
    if isinstance(path, str) and path.startswith("http"):
        ok, said, *_ = call(code_of(plugins, path) + DESCRIBE, "raw", ["parseNovel", []], [], False)
        return path, json.loads(said) if ok else {"error": said}
    d = json.loads(Path(path).read_text())
    log, times = [], []
    for s, args in trials(d):
        ok, said, unseen, size, spent = call(code_of(plugins, d["url"]), "raw", args, s["reqs"], recorded)
        out = '{"ok":' + said + "}" if ok else json.dumps({"err": said}, ensure_ascii=False)
        log.append({"method": s["method"], "args": s["args"], "out": out, "unseen": unseen})
        times.append((spent, size >> 20, Path(path).name, s["method"]))
    return path, {"url": d["url"], "log": log}, times


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("plugins"), p.add_argument("recordings"), p.add_argument("out")
    p.add_argument("--as-recorded", action="store_true"), p.add_argument("--only", default="")
    a = p.parse_args()
    folder = Path(a.out) / ("as-recorded" if a.as_recorded else "all-200")
    folder.mkdir(parents=True, exist_ok=True)
    path = build()
    urls = [x["url"] for x in json.loads((Path(a.plugins) / ".dist/plugins.min.json").read_text()) if a.only in x["url"]]
    files = sorted(str(f) for f in Path(a.recordings).glob("*.json") if a.only in f.name)
    with multiprocessing.Pool(6, start, (path,)) as pool:
        loads = dict(pool.map(one, [(a.plugins, u, False) for u in urls], chunksize=8))
        (Path(a.out) / "loads.json").write_text(json.dumps(loads, ensure_ascii=False))
        times = []
        for f, d, t in pool.imap_unordered(one, [(a.plugins, f, a.as_recorded) for f in files]):
            (folder / Path(f).name).write_text(json.dumps(d, ensure_ascii=False))
            times += t
    os.unlink(path)
    for t in sorted(times, reverse=True)[:5]:
        print("%.2f s, %d MB: %s %s" % t)


if __name__ == "__main__":
    sys.exit(main())
