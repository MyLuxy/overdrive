# SPDX-License-Identifier: GPL-3.0-or-later
"""Run with the two peer addresses configured in a private Linux net namespace."""
import base64
from hashlib import sha1, sha256, shake_256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import select
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, urlsplit
from urllib.request import Request, urlopen


def bencode(value):
    if isinstance(value, bytes):
        return str(len(value)).encode() + b":" + value
    if isinstance(value, int):
        return f"i{value}e".encode()
    if isinstance(value, list):
        return b"l" + b"".join(map(bencode, value)) + b"e"
    return b"d" + b"".join(bencode(k) + bencode(value[k]) for k in sorted(value)) + b"e"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def until(check, description, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if result := check():
            return result
        time.sleep(.15)
    raise RuntimeError(f"Timed out: {description}")


def main(driver, seed_binary):
    with tempfile.TemporaryDirectory(prefix="torrent-transfer-") as temp:
        root = Path(temp)
        data = shake_256(b"Overdrive BitTorrent test fixture").digest(4 << 20)
        piece, name = 1 << 16, "fixture.bin"
        folder, note = "preview-fixture", b"Independent nested test file.\n"
        payload = data + note
        expected = "744d52c85b29243d22649f7adba48e2284a0a2ee854db815c9c9b5b8426de618"
        assert sha256(data).hexdigest() == expected
        info = {b"name": folder.encode(), b"piece length": piece,
                b"pieces": b"".join(sha1(payload[i:i + piece]).digest() for i in range(0, len(payload), piece)),
                b"files": [{b"path": [name.encode()], b"length": len(data)},
                           {b"path": [b"extras", b"release.txt"], b"length": len(note)}]}
        digest = sha1(bencode(info)).hexdigest()
        second = sha1(b"Overdrive queued torrent test fixture").hexdigest()
        peer_port, rpc_port = free_port(), free_port()
        while peer_port == rpc_port:
            rpc_port = free_port()

        class Tracker(BaseHTTPRequestHandler):
            hits = 0
            ports = set()

            def log_message(self, *_):
                pass

            def do_GET(self):
                request = urlsplit(self.path)
                if request.path != "/announce":
                    self.send_error(404)
                    return
                Tracker.hits += 1
                port = int(parse_qs(request.query)["port"][0])
                Tracker.ports.add(port)
                peer = b"" if port == peer_port else socket.inet_aton("192.0.2.1") + struct.pack("!H", peer_port)
                body = bencode({b"interval": 1, b"min interval": 1, b"peers": peer})
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        tracker = ThreadingHTTPServer(("127.0.0.1", 0), Tracker)
        threading.Thread(target=tracker.serve_forever, daemon=True).start()
        announce = f"http://127.0.0.1:{tracker.server_port}/announce"
        metainfo = base64.b64encode(bencode({b"announce": announce.encode(), b"info": info})).decode()
        magnet = f"magnet:?xt=urn:btih:{digest}&tr={quote(announce, safe='')}"
        seed_files = root / "seed-files"
        (seed_files / folder / "extras").mkdir(parents=True)
        (seed_files / folder / name).write_bytes(data)
        (seed_files / folder / "extras/release.txt").write_bytes(note)
        with (root / "seed.log").open("wb") as log:
            seed = subprocess.Popen([seed_binary, "-f", "-g", str(root / "seed-conf"), "-w", str(seed_files),
                                     "-r", "127.0.0.1", "-p", str(rpc_port), "-P", str(peer_port),
                                     "-i", "192.0.2.1", "-I", "::1", "-O", "-Y", "-M", "-C", "--no-utp"],
                                    stdin=subprocess.DEVNULL, stdout=log, stderr=log)
        dest = None
        session = ""

        def seed_rpc(method, **args):
            nonlocal session
            for _ in range(2):
                try:
                    with urlopen(Request(f"http://127.0.0.1:{rpc_port}/transmission/rpc",
                                         data=json.dumps({"method": method, "arguments": args}).encode(),
                                         headers={"X-Transmission-Session-Id": session}), timeout=2) as response:
                        reply = json.load(response)
                    assert reply["result"] == "success", reply
                    return reply["arguments"]
                except HTTPError as error:
                    if error.code != 409:
                        raise
                    session = error.headers["X-Transmission-Session-Id"]
            raise AssertionError("seed RPC challenge not resolved")

        def ready():
            if seed.poll() is not None:
                raise RuntimeError(f"seed exited: {seed.returncode}")
            try:
                return seed_rpc("session-get")
            except URLError:
                return None

        def start():
            return subprocess.Popen([driver, str(root / "dest")], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    text=True, bufsize=1)

        def command(value):
            dest.stdin.write(value + "\n")
            dest.stdin.flush()
            if not select.select([dest.stdout], [], [], 12)[0]:
                raise RuntimeError("embedded command timed out")
            return dest.stdout.readline().strip()

        def rows():
            return json.loads(command("snapshot"))["result"]["torrents"]

        def row(info_hash=digest):
            return next((item for item in rows() if item["hash_string"] == info_hash), {})

        def quit_dest():
            dest.stdin.write("quit\n")
            dest.stdin.flush()
            assert dest.wait(timeout=10) == 0

        try:
            until(ready, "seed daemon")
            seed_rpc("torrent-add", metainfo=metainfo)
            seed_rpc("torrent-set", ids=[digest], uploadLimited=True, uploadLimit=256)
            until(lambda: seed_rpc("torrent-get", ids=[digest],
                                   fields=["percentDone"])["torrents"][0]["percentDone"] == 1,
                  "seed verification")
            dest = start()
            assert command("add file:///etc/passwd").startswith("error:")
            assert command("open") == "ok"
            assert rows() == []
            assert command("download " + digest).startswith("error:")
            assert command("add magnet:?xt=urn:btih:" + second) == "ok"
            assert command("add magnet:?xt=urn:btih:" + second) == "ok"
            assert len(rows()) == 1 and row(second)["status"] == 0
            assert command("preview magnet:?xt=urn:btih:" + second) == "ok"
            assert json.loads(command("files")) == {"status": "loading"}
            assert command("cancel") == "ok"
            assert json.loads(command("files")) is None
            assert command("download " + second).startswith("error:")

            def ready_files():
                result = json.loads(command("files"))
                return result if result and result["status"] == "ready" else None

            assert command("preview " + magnet) == "ok"
            view = until(ready_files, "metadata-only preview", timeout=65)
            assert view["hash_string"] == digest
            assert view["total_size"] == len(payload)
            assert view["files"] == [{"name": f"{folder}/{name}", "length": len(data)},
                                     {"name": f"{folder}/extras/release.txt", "length": len(note)}], view
            time.sleep(2)
            assert not row()
            assert not (root / "dest/files" / digest).exists()
            seeded = seed_rpc("torrent-get", ids=[digest], fields=["uploadedEver"])["torrents"][0]
            assert seeded["uploadedEver"] == 0, seeded
            assert command("cancel") == "ok"
            assert json.loads(command("files")) is None
            assert command("download " + digest).startswith("error:")
            assert not row()
            assert not list((root / "dest/preview").rglob("*.torrent"))
            assert command("preview " + magnet) == "ok"
            assert until(ready_files, "reopened preview", timeout=65) == view
            assert command("download " + second).startswith("error:")
            with socket.socket() as sock:
                assert sock.connect_ex(("127.0.0.1", 9091)) != 0
            assert command("download " + digest) == "ok"
            assert json.loads(command("files")) is None
            until(lambda: row().get("status") == 4, "active first torrent")
            assert command("resume " + second) == "ok"
            until(lambda: row(second).get("status") == 3, "second torrent waiting for its slot")
            assert command("pause " + second) == "ok"
            until(lambda: row(second).get("status") == 0, "paused queued torrent")

            def partial():
                item = row()
                return item if item.get("metadata_percent_complete") == 1 and 0 < item["percent_done"] < 1 else None

            # The seed is TCP-only. Transmission tries uTP first, then falls back to
            # TCP after a timeout. Magnet metadata may also trigger a reconnect.
            before = until(partial, "metadata and partial download", timeout=55)
            assert command("pause " + digest) == "ok"
            paused = until(lambda: item if (item := row()).get("status") == 0 else None, "pause")
            time.sleep(1.2)
            assert row()["percent_done"] == paused["percent_done"]
            quit_dest()
            dest = start()
            assert command("open") == "ok"
            restored = row()
            assert restored["status"] == 0 and 0 < restored["percent_done"] < 1, restored
            assert command("resume " + digest) == "ok"
            until(lambda: row().get("percent_done") == 1, "resume to completion", timeout=65)
            downloaded = root / "dest/files" / digest / folder
            assert sha256((downloaded / name).read_bytes()).hexdigest() == expected
            assert (downloaded / "extras/release.txt").read_bytes() == note
            print(f"PASS: cancel loading and ready previews, exact file list, zero payload before approval, approved download, "
                  f"paused add, dedup, pause at {before['percent_done']:.1%}, "
                  f"restart at {restored['percent_done']:.1%}, resume, {len(data)} bytes, SHA-256 {expected}; "
                  f"{Tracker.hits} tracker requests")
            quit_dest()
        except Exception:
            print(f"Tracker hits: {Tracker.hits}; announced peer ports: {Tracker.ports}; seed port: {peer_port}", flush=True)
            if dest is not None and dest.poll() is None:
                print("Embedded queue:", rows(), flush=True)
            if seed.poll() is None:
                print("Seed:", seed_rpc("torrent-get", ids=[digest], fields=[
                    "status", "percentDone", "peersConnected", "rateUpload", "trackerStats"]), flush=True)
            raise
        finally:
            for process in (dest, seed):
                if process is not None and process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=8)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
            tracker.shutdown()
            tracker.server_close()


if __name__ == "__main__":
    main(*sys.argv[1:])
