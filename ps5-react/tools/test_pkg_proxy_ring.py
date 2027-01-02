#!/usr/bin/env python3
# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The package server's read-ahead against an origin as slow per connection, and as moody, as a file host."""
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import re, shlex, subprocess, sys, tempfile, threading, time
from urllib.parse import urlsplit

root = Path(__file__).resolve().parents[1]
MIB = 1024 * 1024
SIZE = 600 * MIB + 12345
BLOCK = os.urandom(MIB + 7)  # Its length is no divisor of a chunk's: a byte out of place shows.
ASK = 5 * MIB + 72 * 1024    # What the console's queue asks at a time.
RATE = float(os.environ.get("RING_TEST_RATE", "0.5")) * MIB  # Each origin connection.

def data(first, last):
    at = first % len(BLOCK)
    return (BLOCK * ((last - first) // len(BLOCK) + 2))[at:at + last - first + 1]

class Origin(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    lock = threading.Lock()
    active = peak = asked = refused = sockets = 0
    mode = ""
    def setup(self):
        super().setup()
        with self.lock: Origin.sockets += 1
    def log_message(self, *_): pass
    def empty(self, status):
        self.send_response(status); self.send_header("Content-Length", "0"); self.end_headers()
    def do_GET(self):
        first, last = map(int, re.fullmatch(r"bytes=(\d+)-(\d+)", self.headers["Range"]).groups())
        with self.lock:
            Origin.asked += 1; number = Origin.asked
            Origin.active += 1; Origin.peak = max(Origin.peak, Origin.active)
            busy = Origin.mode == "busy" and Origin.active > 12
        try:
            if Origin.mode == "expired" and number > 60: return self.empty(403)
            if busy or Origin.mode == "moody" and number % 9 == 0 or Origin.mode == "down":
                with self.lock: Origin.refused += 1
                return self.empty(503)
            # A host that counts requests, as TorBox's CDN does.
            if Origin.mode == "stream-counted" and number > 3:
                with self.lock: Origin.refused += 1
                self.send_response(429); self.send_header("Retry-After", "300"); self.send_header("Content-Length", "0"); self.end_headers(); return
            if Origin.mode.startswith("stream"):
                self.send_response(206)
                self.send_header("Content-Range", f"bytes {first}-{last}/{SIZE}")
                self.send_header("Content-Length", str(last - first + 1))
                self.end_headers()
                for at in range(first, last + 1, 4 * 65536):
                    if Origin.mode in ("stream-cut", "stream-counted") and at - first >= 40 * MIB or Origin.mode == "down":
                        self.close_connection = True; self.connection.shutdown(2); return
                    self.wfile.write(data(at, min(at + 4 * 65536 - 1, last)))
                    time.sleep(4 * 65536 / (30 * MIB))
                return
            body = data(first, last)
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {first}-{last}/{SIZE}")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            for at in range(0, len(body), 65536):
                if Origin.mode == "moody" and number % 9 == 4 and at >= len(body) // 2:
                    self.close_connection = True; self.connection.shutdown(2); return
                if Origin.mode == "moody" and number % 40 == 7 and at: time.sleep(9)
                self.wfile.write(body[at:at + 65536])
                time.sleep(65536 / RATE)
        except OSError: self.close_connection = True
        finally:
            with self.lock: Origin.active -= 1
    def handle(self):
        try: super().handle()
        except OSError: pass

class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 256

def main():
    origin = Server(("127.0.0.1", 0), Origin)
    threading.Thread(target=origin.serve_forever, daemon=True).start()
    old = "--old" in sys.argv  # A server from before `limit`, to compare with.
    with tempfile.TemporaryDirectory(prefix="pkg-ring-") as folder:
        binary = Path(folder) / "proxy-test"
        flags = shlex.split(subprocess.check_output(["pkg-config", "--cflags", "--libs", "libcurl", "openssl", "libarchive"], text=True))
        subprocess.run([*shlex.split(os.environ.get("CXX", "c++")), "-std=c++20", "-g", "-O1", "-Wall", "-Wextra", "-Werror", "-pthread",
            *shlex.split(os.environ.get("RING_TEST_FLAGS", "")), "-DTEST_LOG", "-I", str(root / "native/shared"),
            str(root / "tools/tests/pkg_proxy_test.cpp"), str(root / "native/shared/pkg_proxy.cpp"),
            str(root / "native/shared/archive_reader.cpp"), str(root / "native/shared/archive_http.cpp"),
            "-o", str(binary), *flags], check=True)

        def case(name, mode, seconds, limit=0, minimum=0.0, peak=(0, 99), expect=None, readers=1, most=0, nap=0.0, order=None):
            if not re.search(os.environ.get("RING_TEST_ONLY", ""), name): return
            # The last case's connections end first, or they would count against this one.
            Origin.mode = "down"
            for _ in range(300):
                if not Origin.active: break
                time.sleep(0.05)
            Origin.mode, Origin.active, Origin.peak, Origin.asked, Origin.refused, Origin.sockets = mode, 0, 0, 0, 0, 0
            log = Path(folder) / "log"
            with log.open("w") as errors:
                process = subprocess.Popen([str(binary)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors, text=True)
                port = int(process.stdout.readline())
                control = "/control/test-secret-with-more-than-sixteen-bytes"
                consoles = [http.client.HTTPConnection("127.0.0.1", port, timeout=60) for _ in range(readers)]
                def post(command, body):
                    other = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
                    other.request("POST", control + command, body=body); answer = other.getresponse(); text = answer.read().decode(); other.close()
                    return answer.status, text
                status, text = post("/add", f"-\n{SIZE}\nhttp://127.0.0.1:{origin.server_port}/file\ngame.pkg\n")
                assert status == 200, text
                served = dict(line.split("=", 1) for line in text.splitlines())
                if limit and not old: assert post("/limit", f"{served['token']}\n{limit}")[0] == 200
                path = urlsplit(served["local"]).path
                started, statuses, waits, wrong, read = time.time(), [], [0], [], [0] * readers
                def reader(which):
                    at = begin = which * 300 * MIB
                    while at < SIZE and time.time() - started < seconds:
                        last = min(at + ASK, SIZE) - 1
                        asked = time.time()
                        consoles[which].request("GET", path, headers={"Range": f"bytes={at}-{last}"})
                        answer = consoles[which].getresponse(); body = answer.read()
                        waits.append(time.time() - asked)
                        statuses.append(answer.status)
                        if answer.status != 206: break
                        if body != data(at, last): wrong.append(at)
                        at = last + 1
                        time.sleep(nap)
                        read[which] = at - begin
                # Two connections that share one line of ranges, the second always answered out of step.
                turn = iter(range(0, SIZE, ASK)); turns = threading.Lock()
                def pair(which):
                    while time.time() - started < seconds:
                        with turns: at = next(turn, None)
                        if at is None: break
                        last = min(at + ASK, SIZE) - 1
                        asked = time.time()
                        consoles[which].request("GET", path, headers={"Range": f"bytes={at}-{last}"})
                        answer = consoles[which].getresponse(); body = answer.read()
                        waits.append(time.time() - asked); statuses.append(answer.status)
                        if body != data(at, last): wrong.append(at)
                        read[which] += len(body)
                threads = [threading.Thread(target=pair if order == "shared" else reader, args=(which,)) for which in range(readers)]
                for thread in threads: thread.start()
                for thread in threads: thread.join()
                at, longest = sum(read), max(waits)
                speed = at / MIB / (time.time() - started)
                process.communicate("\n", timeout=30)
                assert process.returncode == 0, log.read_text()
            print(f"{name}: {speed:.1f} MiB/s, {at / MIB:.0f} MiB, up to {Origin.peak} connections ({Origin.sockets} opened), {Origin.asked} requests, "
                  f"{Origin.refused} refused, longest wait {longest:.1f} s, {len(wrong)} of {len(statuses)} ranges wrong", flush=True)
            if os.environ.get("RING_TEST_VERBOSE"): print(log.read_text())
            if "--report" in sys.argv: return
            assert not wrong, f"{name}: wrong bytes at {wrong}"
            assert speed >= minimum, f"{name}: too slow"
            assert peak[0] <= Origin.peak <= peak[1], f"{name}: {Origin.peak} connections"
            if most: assert Origin.asked <= most, f"{name}: {Origin.asked} requests"
            if expect: assert expect(statuses, log.read_text()), (name, statuses, log.read_text())

        one = RATE / MIB
        case("steady", "", 12, minimum=one * 25, peak=(60, 65))
        case("limited to 8", "", 8, limit=8, minimum=one * 5, peak=(7, 9))
        case("cuts, refusals and silences", "moody", 12, minimum=one * 4)
        case("a host that takes twelve at a time", "busy", 12, minimum=one * 4)
        case("two readers far apart", "", 8, readers=2, expect=lambda statuses, log: set(statuses) == {206})
        case("the link expires", "expired", 14, expect=lambda statuses, log: statuses[-1] == 502 and "HTTP 403" in log)
        # One connection is one long request (TorBox): few of them, whatever the console asks.
        case("one stream", "stream", 10, limit=1, minimum=12, most=1, peak=(1, 1))
        case("one stream, a slow console", "stream", 14, limit=1, nap=0.5, most=1, peak=(1, 1))
        case("one stream, cut every 40 MiB", "stream-cut", 10, limit=1, minimum=8, most=9, peak=(1, 2))
        case("one stream, two connections in turn", "stream", 10, limit=1, minimum=12, most=2, readers=2, order="shared", peak=(1, 2))
        case("one stream, the host has counted enough", "stream-counted", 12, limit=1,
             expect=lambda statuses, log: "read-ahead stopped (HTTP 429)" in log and "the next 300 s" in log)
    origin.shutdown()

if __name__ == "__main__":
    main()
