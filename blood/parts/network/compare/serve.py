"""One local server for LNReader and this app, which records every request byte for byte.

usage: serve.py OUT PORT HOST    (HOST is how the phone reaches this computer: 10.0.2.2 or 127.0.0.1)

An app asks /plan for groups of calls, runs each group's calls side by side and posts the answers
back. OUT gets one JSON line per request (wire.jsonl), one per group of answers (such as plan.jsonl), and
in expected.json how many answers each list owes. /plan is handed out once per start of the server.
PORT + 1 is the same server as another origin.
"""
import gzip, json, os, pathlib, socket, socketserver, subprocess, sys, threading, time, zlib

out, port, host = pathlib.Path(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
out.mkdir(parents=True, exist_ok=True)
site, other = f"http://{host}:{port}", f"http://{host}:{port + 1}"
lock = threading.Lock()
text = "<html><head><title>Página</title></head><body>Глава 1 — 第一章 \u200f سلام 😀</body></html>"
CHECK = "<html><head><title>Just a moment...</title></head><body><form id=challenge-form></form></body></html>"


def pipe(tool, data):
    return subprocess.run(tool, input=data, capture_output=True, check=True).stdout


def page(body, title="Page", script=""):
    return f"<html><head><title>{title}</title></head><body>{body}<script>{script}</script></body></html>"


late = "setTimeout(function(){document.getElementById('x').textContent='made by a script'},%d)"
bytes_ = bytes(range(256))
raw = text.encode()
long = "".join(f"<p>Line {i}: {i * i % 9973}</p>\n" for i in range(4000)).encode()
# path: (status and reason, headers, body), or a function of the request.
PAGES = {
    "/text": ("200 OK", ["Content-Type: text/html; charset=utf-8", "X-Two: a", "X-Two: b", "x-lower: é"], raw),
    "/bytes": ("200 OK", ["Content-Type: application/octet-stream"], bytes_),
    "/bad-utf8": ("200 OK", ["Content-Type: text/html"], b"ok \xff\xfe \xe2\x82 end"),
    "/bom": ("200 OK", [], b"\xef\xbb\xbfwith a mark"),
    "/gzip": ("200 OK", ["Content-Encoding: gzip"], gzip.compress(raw, mtime=0)),
    "/GZIP": ("200 OK", ["content-encoding: GZIP"], gzip.compress(raw, mtime=0)),
    "/br": ("200 OK", ["Content-Encoding: br"], pipe(["brotli", "-c"], raw)),
    "/zstd": ("200 OK", ["Content-Encoding: zstd"], pipe(["zstd", "-c"], raw)),
    "/deflate": ("200 OK", ["Content-Encoding: deflate"], zlib.compress(raw)),
    "/not-gzip": ("200 OK", ["Content-Encoding: gzip"], raw),
    "/gzip-file": ("200 OK", ["Content-Type: application/gzip"], gzip.compress(raw, mtime=0)),
    "/gbk": ("200 OK", ["Content-Type: text/html; charset=gbk"], "第一章 开始".encode("gbk")),
    "/sjis": ("200 OK", [], "第一章 始まり".encode("shift_jis")),
    "/1251": ("200 OK", [], "Глава первая".encode("cp1251")),
    "/404": ("404 Not Found", ["Content-Type: text/html"], page("gone", "Gone").encode()),
    "/403": ("403 Forbidden", ["Content-Type: text/html"], page("no", "Forbidden").encode()),
    "/500": ("500 Internal Server Error", [], b"broken"),
    "/503": ("503 ", [], b"no reason phrase"),
    "/204": ("204 No Content", [], b""),
    "/302": ("302 Found", [f"Location: /text?n=302"], b"moved"),
    "/303": ("303 See Other", [f"Location: /text?n=303"], b"moved"),
    "/307": ("307 Temporary Redirect", [f"Location: /text?n=307"], b"moved"),
    "/308": ("308 Permanent Redirect", [f"Location: /text?n=308"], b"moved"),
    "/away": ("302 Found", [f"Location: {other}/text?n=away"], b"moved"),
    "/to-file": ("302 Found", ["Location: http://filesystem.local/system/etc/hosts"], b"moved"),
    "/loop": ("302 Found", ["Location: /loop"], b""),
    "/set": ("200 OK", ["Set-Cookie: a=1; Path=/", "Set-Cookie: secret=2; Path=/; HttpOnly", "Set-Cookie: deep=3; Path=/deep"], b"set"),
    "/unset": ("200 OK", ["Set-Cookie: a=; Path=/; Max-Age=0"], b"unset"),
    "/set-and-go": ("302 Found", ["Set-Cookie: moved=4; Path=/", "Location: /echo?n=set-and-go"], b""),
    "/cached": ("200 OK", ["Cache-Control: max-age=600"], b"kept"),
    "/validated": ("200 OK", ["Cache-Control: max-age=600", 'ETag: "one"'], b"kept while it is the same"),
    "/plain-page": ("200 OK", ["Content-Type: text/html"], page("<p>still</p>").encode()),
    "/js-page": ("200 OK", ["Content-Type: text/html"], page("<div id=x></div>", "Before", "document.title='After';" + late % 50).encode()),
    "/late-page": ("200 OK", ["Content-Type: text/html"], page("<div id=x></div>", "Late", late % 1500).encode()),
    "/empty-page": ("200 OK", ["Content-Type: text/html"], page("<div id=x> </div>", "Empty").encode()),
    "/cookie-page": ("200 OK", ["Content-Type: text/html"], page("<div id=x></div>", "Cookies", "document.cookie='page=5; path=/';document.getElementById('x').textContent=document.cookie").encode()),
    "/leaving-page": ("200 OK", ["Content-Type: text/html"], page("bye", "Leaving", f"setTimeout(function(){{location.href='{other}/text?n=left'}},20)").encode()),
    "/moving-page": ("200 OK", ["Content-Type: text/html"], page("first", "First", "location.href='/plain-page?n=moved'").encode()),
    "/framed-page": ("200 OK", ["Content-Type: text/html"], page(f"<iframe src='{other}/plain-page?n=frame'></iframe>", "Framed").encode()),
    "/spoof-page": ("200 OK", ["Content-Type: text/html"], page("real", "Spoof", "window.ReactNativeWebView.postMessage('not json')").encode()),
    "/check-403": ("403 Forbidden", ["Content-Type: text/html", "Server: cloudflare"], CHECK.encode()),
    "/": ("200 OK", ["Content-Type: text/html"], page(
        "<h1>Home</h1><p><a href='/two'>Second page</a></p><p><a href='/slow'>Slow page</a></p><p id=x></p>", "Home",
        "localStorage.setItem('token','kept');sessionStorage.setItem('visit','1');document.getElementById('x').textContent=navigator.userAgent").encode()),
    "/two": ("200 OK", ["Content-Type: text/html"], page("<h1>Second</h1><a href='/three'>Third page</a>", "Second").encode()),
    "/three": ("200 OK", ["Content-Type: text/html"], page("<h1>Third</h1>", "Third").encode()),
    "/style.css": ("200 OK", ["Content-Type: text/css", "Content-Encoding: gzip"], gzip.compress(b"p{color:red}", mtime=0)),
}
COOKIE = "<script>setTimeout(function(){document.cookie='%s=1; path=/';location.reload()},%d)</script>"
# Stand-ins for a site check: each lets a visitor through once its own script has set a cookie.
# path: (what the check page also holds, how many ms it takes, the page behind it). /never keeps a page loading.
GUARDED = {
    "/guarded": ("", 1500, page("inside", "Inside")),
    "/guarded-page": ("", 1500, page("inside", "Inside")),
    "/endless-frame": ("", 1500, page("inside", "Inside", "onload=function(){document.body.appendChild(document.createElement('iframe')).src='/never'}")),
    "/endless-picture": ("", 1500, page("inside<img src='/never'>", "Inside")),
    "/endless-script": ("", 1500, page("inside<script src='/never'></script>", "Inside")),
    "/endless-check": ("<img src='/never'>", 12000, page("inside", "Inside")),
}


# Bodies that end early, whole length promised: (headers, all bytes, bytes sent).
CUT = {
    "/cut": ([], bytes(100), b"only this much"),
    "/cut-gzip": (["Content-Encoding: gzip"], PACKED := gzip.compress(long, mtime=0), PACKED[:len(PACKED) // 2]),
    "/cut-zstd": (["Content-Encoding: zstd"], PACKED := pipe(["zstd", "-c"], long), PACKED[:len(PACKED) // 2]),
    "/cut-br": (["Content-Encoding: br"], PACKED := pipe(["brotli", "-c"], long), PACKED[:len(PACKED) // 2]),
}


def answer(method, path, head, body):
    if path == "/validated" and 'if-none-match: "one"' in head.lower():
        return "304 Not Modified", ['ETag: "one"'], b""
    if path == "/echo":
        return "200 OK", ["Content-Type: text/plain"], b"%s %d\n" % (method.encode(), len(body)) + body
    if path in GUARDED:
        more, takes, inside = GUARDED[path]
        if f"{path[1:]}=1" in head:
            return "200 OK", ["Content-Type: text/html"], inside.encode()
        return "403 Forbidden", ["Content-Type: text/html", "Server: cloudflare", "cf-mitigated: challenge"], CHECK.replace("</body>", more + COOKIE % (path[1:], takes) + "</body>").encode()
    return PAGES.get(path, PAGES["/404"])


def c(call, path="", n=None, **more):
    url = path if ":" in path.split("/")[0] else f"{site}{path}"
    if n is not None:
        url += ("&" if "?" in url else "?") + f"n={n}"
    return {"call": call, "url": url, **more}


def h(*pairs):
    return [{"name": a, "value": b} for a, b in pairs]


def plan():
    alone, many = [], []
    api = lambda path, **more: alone.append(c("fetch_api", path, len(alone), **more))
    said = lambda path, **more: alone.append(c("fetch_text", path, len(alone), **more))
    seen = lambda path, site_=site, **page_: alone.append(c("fetch_via_webview", path, len(alone), site=site_, page=page_))
    for path in ("/text", "/bytes", "/bad-utf8", "/bom", "/gzip", "/GZIP", "/br", "/zstd", "/deflate", "/not-gzip",
                 "/gzip-file", "/404", "/403", "/500", "/503", "/204", "/302", "/away", "/loop", *CUT, "/chunked", "/drop"):
        api(path)
    for path in ("/302", "/303", "/307", "/308"):
        api(path, method="POST", body="a=1&b=2")
    api("/302", redirect="manual")
    api("/302", redirect="error")
    api("/to-file")
    api("/echo", headers=h(("Accept", "text/html"), ("user-agent", "mine"), ("Referer", site + "/x"), ("X-Many", "1")))
    api("/echo", headers=h(("User-Agent", "mine"), ("Accept-Encoding", "br")))
    api("/echo", standard=True, headers=h(("X-One", "1"), ("Accept", "text/plain")))
    api("/br", standard=True, headers=h(("X-One", "1"), ("User-Agent", "mine")))
    api("/echo", method="post", body="q=سلام", headers=h(("Content-Type", "application/x-www-form-urlencoded")))
    api("/echo", method="POST", body="{}")
    api("/echo", method="POST")
    api("/echo", method="PUT", body="x")
    api("/echo", method="patch", body="x")
    api("/echo", method="PATCH", body="x")
    api("/echo", method="DELETE")
    api("/text", method="HEAD")
    api("/echo", method="OPTIONS")
    api("/echo", body="with GET")
    api("/echo", method="POST", bytes="00ff10")
    api("/echo", method="POST", blob="text/x-made", body="blob")
    api("/echo", method="POST", blob="text/x-made", body="blob", headers=h(("Content-Type", "text/own")))
    form = [{"name": "q", "text": "سلام"}, {"name": "file", "text": "file body", "file": "a/b é.txt", "kind": "text/plain"}]
    api("/echo", method="POST", form=form)
    api("/echo", method="POST", form=form[:1], headers=h(("Content-Type", "text/own")))
    api("/echo", headers=h(("Bad Name", "x")))
    api("/echo", headers=h(("X-Bad", "a\nb")))
    api("/echo", headers=h(("X-Wide", "é世")))
    api("/a b/ü?q=1 2&r=[]|")
    for url in ("http://nowhere.invalid/", f"http://{host}:9/", "http://", "nonsense", "ftp://x.test/", "HTTP://" + site[7:] + "/text", "file:///system/etc/none", "file:///system/etc/hosts", "file:///android_asset/none"):
        alone.append(c("fetch_api", url))
    # Cookies, both ways between requests and pages.
    api("/set")
    api("/echo")
    api("/deep/er")
    api("/echo", credentials="omit")
    api("/echo", credentials="same-origin")
    api("/set-and-go")
    api("/echo", headers=h(("Cookie", "own=9")))
    seen("/cookie-page")
    api("/echo")
    api("/unset")
    api("/echo")
    api("/cached")
    alone.append(c("fetch_api", "/cached", len(alone) - 1))
    api("/validated")
    alone.append(c("fetch_api", "/validated", len(alone) - 1))
    # The bare fetch of trackers, updates and backups, and the time limits its callers set.
    bare = lambda path, **more: alone.append(c("fetch", path, len(alone), **more))
    bare("/echo")
    bare("/echo", headers=h(("pragma", "no-cache"), ("cache-control", "no-cache")))
    bare("/echo", standard=True, headers=h(("X-One", "1")))
    bare("/echo", method="POST", body='{"a":1}', headers=h(("Content-Type", "application/json"), ("Authorization", "Bearer x")))
    bare("/check-403")
    for send in (bare, api):
        send("/slow", timeout_ms=300)
        send("/stall", timeout_ms=600)
        send("/slow", timeout_ms=5000)
    for path, encoding in (("/text", ""), ("/gbk", "gbk"), ("/gbk", ""), ("/sjis", "shift_jis"), ("/1251", "windows-1251"),
                           ("/1251", "latin1"), ("/text", "utf-16"), ("/text", "nonsense"), ("/404", ""), ("/bom", ""), ("/bad-utf8", "utf-8"), ("/cut", "")):
        said(path, encoding=encoding)
    alone.append(c("fetch_text", "http://nowhere.invalid/"))
    # The hidden page.
    for path in ("/plain-page", "/js-page", "/text", "/404", "/403", "/500", "/503", "/302", "/moving-page", "/framed-page", "/spoof-page", "/away", "/drop"):
        seen(path)
    seen("/plain-page", settle_ms=0)
    seen("/late-page", selector="#x")
    seen("/empty-page", selector="#x", timeout_ms=900)
    seen("/empty-page", selector="#x", timeout_ms=1700)
    seen("/404", selector="body")
    seen("/slow", timeout_ms=700)
    seen("/leaving-page", settle_ms=600)
    seen("/plain-page", user_agent="mine")
    seen("/plain-page", site_=other)
    seen("/plain-page", site_="")
    seen("/plain-page", site_="nonsense")
    for url in ("nonsense", "file:///etc/hosts", "http://nowhere.invalid/"):
        alone.append(c("fetch_via_webview", url, site=url if "nowhere" in url else site, page={}))
    many.append([c("fetch_via_webview", p, f"q{i}", site=site, page=o) for i, (p, o) in enumerate(
        [("/late-page", {"selector": "#x"}), ("/slow", {"timeout_ms": 8000}), ("/js-page", {}), ("/404", {}), ("/plain-page", {"timeout_ms": 1})])])
    many.append([c("fetch_api", "/slow", f"s{i}") for i in range(8)])
    # A site check that passes by itself: two requests share one page, then a hidden page has its own.
    many.append([c("fetch_api", "/guarded", "g") for _ in range(2)])
    many.append([c("fetch_via_webview", "/guarded-page", "gp", site=site, page={})])
    return [[a] for a in alone] + many


def handle(sock, at):
    f = sock.makefile("rb")
    while True:
        head = b""
        while not head.endswith(b"\r\n\r\n"):
            line = f.readline()
            if not line:
                return
            head += line
        first, *lines = head.decode("latin1").split("\r\n")
        method, target, _ = first.split(" ", 2) if first.count(" ") >= 2 else (first, "/", "")
        fields = {l.split(":", 1)[0].lower(): l.split(":", 1)[1].strip() for l in lines if ":" in l}
        body = b""
        if fields.get("transfer-encoding") == "chunked":
            while size := int(f.readline(), 16):
                body += f.read(size)
                f.readline()
            f.readline()
        else:
            body = f.read(int(fields.get("content-length", 0)))
        path = target.split("?")[0]
        send = lambda status, headers, data: sock.sendall(
            "\r\n".join([f"HTTP/1.1 {status}", *headers, f"Content-Length: {len(data)}", "", ""]).encode() + (b"" if method == "HEAD" else data))
        if path in STATIC:
            if method == "POST":
                with lock, open(out / f"{path[1:]}.jsonl", "a") as log:
                    log.write(json.dumps({"at": time.time(), **json.loads(body)}, ensure_ascii=False) + "\n")
                send("200 OK", [], b"")
                print("group", path[1:], json.loads(body)["group"], flush=True)
            else:
                with lock:
                    told = STATIC[path]
                    # LNReader runs it whenever the plugin is opened.
                    if path == "/plan": STATIC[path] = b"[]"
                send("200 OK", ["Content-Type: application/json"], told)
            continue
        with lock, open(out / "wire.jsonl", "a") as log:
            log.write(json.dumps({"at": time.time(), "port": at, "head": head.decode("latin1"), "body": body.hex()}) + "\n")
        if path == "/drop":
            return
        if path == "/never":
            # Longer than a check may stay open.
            time.sleep(400)
            return
        if path in CUT:
            headers, whole, part = CUT[path]
            sock.sendall("\r\n".join(["HTTP/1.1 200 OK", *headers, f"Content-Length: {len(whole)}", "", ""]).encode() + part)
            time.sleep(0.2)
            return
        if path == "/stall":
            sock.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 16\r\n\r\nbegun and ")
            time.sleep(2)
            sock.sendall(b"ended.")
            continue
        if path == "/chunked":
            sock.sendall(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nfirst\r\n")
            time.sleep(0.2)
            sock.sendall(b"6\r\n then \r\n4\r\nlast\r\n0\r\n\r\n")
            continue
        if path == "/slow":
            time.sleep(1)
            send("200 OK", ["Content-Type: text/html"], page("slow", "Slow").encode())
            continue
        send(*answer(method, path, head.decode("latin1"), body))


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = daemon_threads = True


class One(socketserver.BaseRequestHandler):
    def handle(self):
        self.request.settimeout(60)
        try:
            handle(self.request, self.server.server_address[1])
        except (ConnectionError, TimeoutError, socket.timeout):
            pass


here = pathlib.Path(__file__).parent


def agents(when):
    return [[c("fetch_api", "/echo", f"{when}-request")], [c("fetch_via_webview", "/plain-page", f"{when}-page", site=site, page={})]]


# Lists both apps answer: in LNReader the plugin's opening runs the first, and a search for its name each other.
SHARED = {
    "plan": plan(),
    # A check that never passes: the person closes it, and the next request must not show it again.
    "closing": [[{"call": "fetch_api", "url": site + "/check-403"}], [{"call": "fetch_api", "url": site + "/check-403"}]],
    "agent-default": agents("default"), "agent-own": agents("own"), "agent-reset": agents("reset"),
}
(out / "expected.json").write_text(json.dumps({name: [len(g) for g in groups] for name, groups in SHARED.items()}))
# The ones after the two plugin files are for this app alone.
STATIC = {
    **{f"/{name}": json.dumps(groups).encode() for name, groups in SHARED.items()},
    "/plugins.min.json": json.dumps([{"id": "compare", "name": "Compare", "site": site, "lang": "English", "version": "1.1.0",
                                "url": site + "/plugin.js", "iconUrl": "", "customJS": site + "/plain-page?n=js", "customCSS": site + "/style.css?n=css"}]).encode(),
    "/downloads": json.dumps([[{"call": "download_file", "url": site + "/plain-page?n=js", "path": "FILES/custom.js"}],
                              [{"call": "download_file", "url": site + "/style.css?n=css", "path": "FILES/custom.css"}],
                              [{"call": "download_file", "url": site + "/404?n=none", "path": "FILES/none"}]]).replace(
                                  "FILES", "/data/user/0/io.github.ribattrw.lnreaderblood.debug/cache").encode(),
    # LNReader opens the same screen from the plugin's globe button.
    "/open": json.dumps([[{"call": "open_web_page", "url": site, "site": "Compare", "keep_for": "compare"}]]).encode(),
    "/open-novel": json.dumps([[{"call": "open_web_page", "url": site + "/three?n=novel", "site": "Third"}]]).encode(),
    "/set-agent": json.dumps([[{"call": "set_user_agent", "method": "Mine/1.0"}]]).encode(),
    "/reset-agent": json.dumps([[{"call": "set_user_agent", "method": ""}]]).encode(),
    "/named": json.dumps([[{"call": "fetch", "url": "https://example.com/"}]]).encode(),
    "/choose": json.dumps([[{"call": "set_dns_provider", "method": "3"}], [{"call": "fetch", "url": "https://example.com/"}]]).encode(),
    # Each opens one check, whose page or the page behind it never finishes loading.
    **{f"/{kind}": json.dumps([[c("fetch_api", f"/endless-{kind}")]]).encode() for kind in ("frame", "picture", "script", "check")},
    "/kept": json.dumps([[{"call": "kept_storage", "keep_for": "compare"}]]).encode(),
    "/plugin.js": (here / "plugin.js").read_text().replace("SITE", site).encode(),
}
second = Server(("0.0.0.0", port + 1), One)
threading.Thread(target=second.serve_forever, daemon=True).start()
print("ready", len(SHARED["plan"]), "groups", flush=True)
Server(("0.0.0.0", port), One).serve_forever()
