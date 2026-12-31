"""A made-up plugin repository and site for drive.py, on this computer only.

Both apps get the same lists, plugins and pages. `up`, `versions` and `slow` change what the next request gets;
`asked` keeps every request, so that two apps can be compared by what they sent.
"""

import base64
import json
import struct
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).parent
# Its picture is asked for in its own way, which not every picture library can.
POSTS = """
  popularNovels: async () => [{ name: 'Asks with a body', path: 'novel/1', cover: 'SITE/cover-posted.png' }],
  imageRequestInit: { method: 'POST', headers: { Referer: 'SITE/', 'Content-Type': 'text/plain' }, body: 'cover=1' },"""
PLAIN = """exports.default = {{
  id: '{id}', name: '{name}', site: '{site}/site/{id}', version: '{version}', icon: 'icon.png',
  popularNovels: async () => [], parseNovel: async path => ({{ path, name: path, chapters: [] }}),
  parseChapter: async () => '', searchNovels: async () => [],{more}
}};
"""
# Offered by the first repository, then by the second: "shared" is in both, with another name and version.
ONE = [("alpha", "Alpha", "English"), ("beta", "Beta", "English"), ("gamma", "Gamma", "English"), ("shared", "Shared of One", "English"),
       ("broken", "Broken", "English"), ("stalled", "Stalled", "English"), ("tester", "Tester", "English"), ("yomu", "Yomu", "日本語")]
TWO = [("shared", "Shared of Two", "English"), ("delta", "Delta", "English")]


def png(red: int, green: int, blue: int, side: int = 48) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    row = b"\0" + bytes((red, green, blue)) * side
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(row * side)) + chunk(b"IEND", b"")


class Shop:
    def __init__(self, host: str = "10.0.2.2", port: int = 0, long: int = 0):
        self.up = {"one": True, "two": True}
        self.versions, self.slow, self.asked, self.told = {}, {}, [], []
        self.long, self.news = long, threading.Condition()
        shop = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            log_message = lambda *_: None

            def do(self):
                shop.serve(self)

            do_GET = do_POST = do_HEAD = do

        self.server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        self.server.daemon_threads = True
        self.site = f"http://{host}:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def listing(self, name: str) -> list:
        rows = ONE if name == "one" else TWO
        if self.long:
            rows = [(f"made-{i:03}", f"Made up {i:03}", "English") for i in range(self.long)] if name == "one" else []
        out = []
        for id, title, lang in rows:
            p = {"id": id, "name": title, "site": f"{self.site}/site/{id}", "lang": lang, "version": self.version(id, name),
                 "url": f"{self.site}/{name}/{id}.js", "iconUrl": f"{self.site}/icon.png"}
            if id == "beta":
                p |= {"customJS": f"{self.site}/one/beta.custom.js", "customCSS": f"{self.site}/one/beta.custom.css"}
            out.append(p)
        return out

    def version(self, id: str, repository: str) -> str:
        return self.versions.get(id, "1.1.0" if id == "shared" and repository == "two" else "1.0.0")

    def code(self, id: str, repository: str) -> str:
        if id == "broken":
            return "exports.default = {; this does not run"
        if id == "tester":
            return (HERE / "tester.js").read_text().replace("SITE", self.site)
        title = dict((r[0], r[1]) for r in (ONE if repository == "one" else TWO)).get(id, id)
        return PLAIN.format(id=id, name=title, site=self.site, version=self.version(id, repository), more=POSTS.replace("SITE", self.site) if id == "gamma" else "")

    def page(self, path: str, headers) -> tuple[int, dict, bytes]:
        kind = {"Content-Type": "text/html; charset=utf-8"}
        name = path.split("?")[0].strip("/")
        if name in ("one", "two"):
            return 200, {"Content-Type": "application/json"}, json.dumps(self.listing(name), ensure_ascii=False).encode()
        if name == "icon.png":
            return 200, {"Content-Type": "image/png", "Cache-Control": "no-store"}, png(80, 120, 200)
        if name == "cover-posted.png":
            return 200, {"Content-Type": "image/png", "Cache-Control": "no-store"}, png(80, 200, 80)
        if name == "cover.png":
            allowed = headers.get("Referer") == f"{self.site}/"
            return (200 if allowed else 403), {"Content-Type": "image/png", "Cache-Control": "no-store"}, png(200, 80, 80) if allowed else b""
        if name.endswith((".custom.js", ".custom.css")):
            return 200, {}, f"/* made up: {name} */".encode()
        if name.endswith(".js"):
            repository, file = name.split("/")
            return 200, {"Content-Type": "text/javascript; charset=utf-8"}, self.code(file[:-3], repository).encode()
        if name == "gbk":
            return 200, {}, "第一章 开始".encode("gbk")
        if name == "sjis":
            return 200, {}, "第一章 始まり".encode("shift_jis")
        if name == "broken-page":
            return 500, kind, b"<html>broken</html>"
        if name == "moved":
            return 302, {"Location": "/echo?moved=1", "Set-Cookie": "visit=7; Path=/"}, b""
        if name == "proto":
            message = b"\x0a\x05Hello\x10\x2a"  # Answer { text: "Hello", count: 42 }
            return 200, {"Content-Type": "application/grpc-web+proto"}, b"\0" + struct.pack(">I", len(message)) + message
        if name == "site/tester":
            script = "localStorage.setItem('token','from the page');sessionStorage.setItem('visit','first')"
            return 200, kind, f"<html><head><title>Tester site</title></head><body>Logged in<script>{script}</script></body></html>".encode()
        if name.startswith("site/"):
            return 200, kind, f"<html><head><title>{name}</title></head><body>Made-up site</body></html>".encode()
        return 200, kind, b"echo"

    def serve(self, h: BaseHTTPRequestHandler) -> None:
        body = h.rfile.read(int(h.headers.get("Content-Length") or 0))
        name = h.path.split("?")[0].strip("/")
        with self.news:
            if name == "told":
                self.told.append(json.loads(body))
            elif f"http://{h.headers.get('Host')}" == self.site:  # Other programs on the computer knock on open ports.
                self.asked.append({"at": time.time(), "method": h.command, "path": h.path, "headers": [[k, v] for k, v in h.headers.items()], "body": base64.b64encode(body).decode()})
            self.news.notify_all()
        if not self.up.get(name, True):
            h.close_connection = True
            h.connection.close()
            return
        time.sleep(self.slow.get(name, 0))
        status, headers, out = self.page(h.path, h.headers)
        try:
            h.send_response(status)
            for k, v in headers.items():
                h.send_header(k, v)
            h.send_header("Content-Length", str(len(out)))
            h.end_headers()
            h.wfile.write(out)
        except OSError:
            pass  # The app gave up, as with the plugin that stalls.

    def paths(self, since: int = 0) -> list[str]:
        """What was asked for since `asked` had `since` entries, without pictures and the browser's own icon."""
        return sorted(r["path"] for r in self.asked[since:] if not r["path"].startswith(("/icon", "/favicon", "/cover")))

    def wait(self, test, seconds: float = 20) -> bool:
        with self.news:
            return self.news.wait_for(test, seconds)
