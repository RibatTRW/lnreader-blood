"""The backup servers drive.py uses: Apache's WebDAV, MinIO and LNReader's companion server, each in Docker.

Each answers on a port of this computer only, behind a gate that writes down every request. The emulator reaches this
computer as 10.0.2.2. Names and passwords are made up.
"""

import base64
import hashlib
import http.client
import json
import re
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

NAME, WEB_SECRET, S3_SECRET = "madeupreader", "madeup-web-7431-pass", "madeup-s3-7431-secret"
BUCKET = "novels"
DAV, S3, HOST = 8790, 8791, 8792
METHODS = "GET HEAD PUT POST DELETE PROPFIND MKCOL MOVE COPY OPTIONS".split()
APACHE = """
ServerRoot /usr/local/apache2
ServerName localhost
Listen 80
LoadModule mpm_event_module modules/mod_mpm_event.so
LoadModule unixd_module modules/mod_unixd.so
LoadModule authn_core_module modules/mod_authn_core.so
LoadModule authn_file_module modules/mod_authn_file.so
LoadModule authz_core_module modules/mod_authz_core.so
LoadModule authz_user_module modules/mod_authz_user.so
LoadModule auth_basic_module modules/mod_auth_basic.so
LoadModule dav_module modules/mod_dav.so
LoadModule dav_fs_module modules/mod_dav_fs.so
User daemon
Group daemon
ErrorLog /proc/self/fd/2
DocumentRoot /dav
DavLockDB /locks/db
<Directory /dav>
  Dav On
  AuthType Basic
  AuthName Backups
  AuthUserFile /usr/local/apache2/conf/people
  Require valid-user
</Directory>
"""
# LNReader's companion server, github.com/LNReader/remote-service, without the window its own image installs Qt for.
COMPANION = """
FROM python:3.10-slim
RUN pip install --no-cache-dir flask==3.0.1 werkzeug==3.0.1 gunicorn==23.0.0
ADD https://raw.githubusercontent.com/LNReader/remote-service/374f7b8619325e51b20cf94704b1e14bbd591434/src/server/server.py /app/server.py
ADD https://raw.githubusercontent.com/LNReader/remote-service/374f7b8619325e51b20cf94704b1e14bbd591434/docker/gunicorn.conf.py /app/gunicorn.conf.py
RUN echo "2df469384924e44643c94b96a9b50b5df81a8e0f9304b6ba46ea81aca9448542  /app/server.py" | sha256sum -c && mkdir -p /root/.LNReader && echo '{"workspace": "/backups"}' > /root/.LNReader/config.json
WORKDIR /app
CMD ["gunicorn", "--config", "gunicorn.conf.py", "server:app"]
"""


def handler(answer):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *_):
            pass

        def body(self) -> bytes:
            if "chunked" not in self.headers.get("Transfer-Encoding", ""):
                return self.rfile.read(int(self.headers.get("Content-Length") or 0))
            out = b""
            while size := int(self.rfile.readline().split(b";")[0], 16):
                out += self.rfile.read(size)
                self.rfile.readline()
            self.rfile.readline()
            return out

        def any(self):
            answer(self, self.body())

        def say(self, status: int, headers: dict, body: bytes, slowly=None) -> None:
            self.send_response_only(status)
            for k, v in headers.items():
                self.send_header(k, v)
            if "Content-Length" not in headers:
                self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            at = 0
            while slowly and not slowly.is_set() and at < len(body) - 1:
                self.wfile.write(body[at:at + 64])
                at += 64
                slowly.wait(0.5)
            self.wfile.write(body[at:])
    for m in METHODS:
        setattr(Handler, f"do_{m}", Handler.any)
    return Handler


class Gate:
    """Hands each request on unchanged and writes it down with its answer."""

    def __init__(self, port: int, to: int):
        self.asked, self.to, self.go = [], to, None
        self.server = ThreadingHTTPServer(("127.0.0.1", port), handler(self.answer))
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def answer(self, h, body: bytes) -> None:
        c = http.client.HTTPConnection("127.0.0.1", self.to, timeout=60)
        c.putrequest(h.command, h.path, skip_host=True, skip_accept_encoding=True)
        for k, v in h.headers.items():
            if k.lower() not in ("connection", "transfer-encoding", "content-length", "expect"):
                c.putheader(k, v)
        c.putheader("Content-Length", str(len(body)))
        c.endheaders(body)
        r = c.getresponse()
        said = r.read()
        kept = {k: v for k, v in r.getheaders() if k.lower() not in ("connection", "transfer-encoding", "keep-alive", "content-length")}
        if h.command == "HEAD" and r.headers.get("Content-Length"):
            kept["Content-Length"] = r.headers["Content-Length"]
        c.close()
        self.note(h, r.status)
        h.say(r.status, kept, said, self.go if h.command == "GET" and "list-type" not in h.path else None)

    def note(self, h, status: int) -> None:
        if h.path == "/v1/models":  # Programs on this computer that look for language models ask every port.
            return
        row = {"ask": f"{h.command} {unquote(re.sub(r'continuation-token=[^&]+', 'continuation-token=...', h.path))}", "said": status}
        for k in ("Depth", "Overwrite", "If-None-Match", "Destination", "Content-Type"):
            if h.headers.get(k):
                row[k] = h.headers[k]
        auth = h.headers.get("Authorization", "")
        row["signed"] = base64.b64decode(auth[6:]).decode().split(":")[0] if auth.startswith("Basic ") else auth.split(" ")[0]
        self.asked.append(row)

    def slow(self) -> threading.Event:
        """Files come a few bytes at a time until the event is set."""
        self.go = threading.Event()
        return self.go

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


def docker(*args: str, said: str = "") -> str:
    return subprocess.run(["docker", *args], check=True, capture_output=True, text=True, input=said).stdout.strip()


class Servers:
    def __enter__(self):
        self.stop()
        self.temp = tempfile.TemporaryDirectory()
        conf = Path(self.temp.name)
        conf.chmod(0o755)
        (conf / "httpd.conf").write_text(APACHE)
        (conf / "people").write_text(f"{NAME}:{{SHA}}{base64.b64encode(hashlib.sha1(WEB_SECRET.encode()).digest()).decode()}\n")
        # The Alpine image of 2.4.72 crashes on every DELETE, and a client then asks twice.
        docker("run", "-d", "--rm", "--name", "lnb-cloud-dav", "-p", "127.0.0.1::80", "--memory", "256m", "--tmpfs", "/dav:mode=777", "--tmpfs", "/locks:mode=777",
               "-v", f"{conf}/httpd.conf:/usr/local/apache2/conf/httpd.conf:ro", "-v", f"{conf}/people:/usr/local/apache2/conf/people:ro", "httpd:2.4.62")
        docker("run", "-d", "--rm", "--name", "lnb-cloud-s3", "-p", "127.0.0.1::9000", "--memory", "1g", "--tmpfs", "/data:mode=777",
               "-e", f"MINIO_ROOT_USER={NAME}", "-e", f"MINIO_ROOT_PASSWORD={S3_SECRET}", "cgr.dev/chainguard/minio:latest", "server", "/data")
        docker("build", "-q", "-t", "lnb-cloud-host", "-", said=COMPANION)
        docker("run", "-d", "--rm", "--name", "lnb-cloud-host", "-p", "127.0.0.1::8000", "--memory", "512m", "--tmpfs", "/backups", "lnb-cloud-host")
        ports = [int(docker("port", n, p).split(":")[-1]) for n, p in (("lnb-cloud-dav", "80"), ("lnb-cloud-s3", "9000"), ("lnb-cloud-host", "8000"))]
        self.dav, self.s3, self.host = Gate(DAV, ports[0]), Gate(S3, ports[1]), Gate(HOST, ports[2])
        for _ in range(60):
            if self.web("PROPFIND", "", ("-H", "Depth: 0"))[0] == 207 and self.bucket("GET", "/")[0] == 200 and self.own("GET", "")[0] == 200:
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("the servers did not start")
        self.bucket("PUT", f"/{BUCKET}")
        return self

    def __exit__(self, *_):
        for g in (self.dav, self.s3, self.host):
            g.close()
        self.stop()
        self.temp.cleanup()

    def stop(self) -> None:
        subprocess.run(["docker", "rm", "-f", "lnb-cloud-dav", "lnb-cloud-s3", "lnb-cloud-host"], capture_output=True)

    # ---- past the gates, for what a step needs ready or wants to see ----

    def curl(self, *args: str, data: bytes = b"") -> tuple[int, bytes]:
        out = subprocess.run(["curl", "-s", "-g", "-w", "\n%{http_code}", *args], input=data, capture_output=True).stdout
        said, _, code = out.rpartition(b"\n")
        return int(code), said

    def web(self, method: str, path: str, more=(), data: bytes = b"") -> tuple[int, bytes]:
        sent = ("--data-binary", "@-") if data else ()
        return self.curl("-X", method, "-u", f"{NAME}:{WEB_SECRET}", *more, *sent, f"http://127.0.0.1:{self.dav.to}/{path}", data=data)

    def bucket(self, method: str, path: str, data: bytes = b"") -> tuple[int, bytes]:
        sent = ("-H", "x-amz-content-sha256: " + hashlib.sha256(data).hexdigest(), "--data-binary", "@-") if data else ()
        return self.curl("-X", method, "--aws-sigv4", "aws:amz:us-east-1:s3", "-u", f"{NAME}:{S3_SECRET}", *sent, f"http://127.0.0.1:{self.s3.to}{path}", data=data)

    def own(self, method: str, path: str, data: bytes = b"") -> tuple[int, bytes]:
        return self.curl("-X", method, *(("--data-binary", "@-") if data else ()), f"http://127.0.0.1:{self.host.to}/{path}", data=data)

    def crowd(self, folder: str, count: int) -> None:
        """Small objects that are no backups before any backup's name, so that the first page of a list holds none."""
        whole = [l for i in range(count) for l in (f'url = "http://127.0.0.1:{self.s3.to}/{BUCKET}/{folder}/0{i:05}.txt"', f'output = "/dev/null"')]
        with tempfile.NamedTemporaryFile("w", suffix=".curl") as f:
            f.write("\n".join(whole))
            f.flush()
            subprocess.run(["curl", "-s", "-Z", "-X", "PUT", "--data-binary", "x", "--aws-sigv4", "aws:amz:us-east-1:s3", "-u", f"{NAME}:{S3_SECRET}", "-K", f.name], check=True)


if __name__ == "__main__":
    with Servers() as s:
        print("put", s.web("PUT", "a.zip", data=b"abc")[0], "got", s.web("GET", "a.zip"))
        s.crowd("lnreader", 1005)
        print("put", s.bucket("PUT", f"/{BUCKET}/lnreader/b.zip", b"abc")[0], "got", s.bucket("GET", f"/{BUCKET}/lnreader/b.zip"))
        listed = s.bucket("GET", f"/{BUCKET}?list-type=2&prefix=lnreader%2F")[1]
        print("listed", listed.count(b"<Key>"), b"<IsTruncated>true" in listed)
        for gate, how in ((DAV, ("-u", f"{NAME}:{WEB_SECRET}")), (S3, ("--aws-sigv4", "aws:amz:us-east-1:s3", "-u", f"{NAME}:{S3_SECRET}")), (HOST, ())):
            print("through the gate", s.curl(*how, "-H", "Host: 10.0.2.2:%d" % gate, f"http://127.0.0.1:{gate}/" + ("a.zip" if gate == DAV else ""))[0])
        print("put", s.own("POST", "upload/b.backup&&data.zip", b"abc")[0], "got", s.own("GET", "download/b.backup&&data.zip"), "listed", s.own("GET", "list"))
        print(s.dav.asked, s.s3.asked, s.host.asked)
