# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""Interrupted large ranges (issue #212): what a range already saved is never downloaded again."""
import hashlib
import http.server
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time

from test_network import compile_client

MIB = 1024*1024
# Random, so a byte written at the wrong offset cannot pass for the right one.
DATA = os.urandom(48*MIB)
DIGEST = hashlib.sha256(DATA).hexdigest()
RANGE = 16*MIB


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    guard = threading.Lock()
    sent = 0          # File bytes served, probes aside.
    cut_after = 0     # Every connection dies after this many bytes of a range.
    expired = False   # Ranges answer 403, like a signed link that ran out.
    expire_at = 0     # Expires once this many bytes were served.
    validator = "etag"
    swapped = False   # Another file of the same size, with no validator to tell.
    pause = 0.004
    samples = 0       # Pieces asked again to compare a partial.
    busy = 0          # This many of them answer 503 first.
    refuse_samples = False

    def log_message(self, *_):
        pass

    def do_GET(self):
        first, last = map(int, re.fullmatch(r"bytes=(\d+)-(\d+)", self.headers["Range"]).groups())
        probe = last-first+1 <= 65536 and "If-Range" not in self.headers
        if last > first and probe:
            Handler.samples += 1
            if Handler.busy:
                Handler.busy -= 1
                self.send_response(503); self.send_header("Content-Length", "0"); self.end_headers(); return
            if Handler.refuse_samples:
                self.send_response(403); self.send_header("Content-Length", "0"); self.end_headers(); return
        if Handler.expired:
            self.send_response(403); self.send_header("Content-Length", "0"); self.end_headers(); return
        self.send_response(206)
        self.send_header("Content-Length", str(last-first+1))
        self.send_header("Content-Range", f"bytes {first}-{last}/{len(DATA)}")
        if Handler.validator in ("etag", "etag2"): self.send_header("ETag", '"file"' if Handler.validator == "etag" else '"another-server"')
        if Handler.validator.startswith("date"): self.send_header("Last-Modified", f"Sat, 26 Dec 2026 10:00:0{Handler.validator[-1]} GMT")
        self.end_headers()
        served = 0
        try:
            for offset in range(first, last+1, 65536):
                piece = DATA[offset:min(offset+65536, last+1)]
                if Handler.swapped: piece = bytes(b ^ 1 for b in piece)
                self.wfile.write(piece)
                served += len(piece)
                if not probe:
                    with self.guard:
                        Handler.sent += len(piece)
                        if Handler.expire_at and Handler.sent >= Handler.expire_at: Handler.expired = True
                    if Handler.cut_after and served >= Handler.cut_after or Handler.expired:
                        self.close_connection = True
                        self.connection.shutdown(2)
                        return
                    time.sleep(Handler.pause)
        except OSError:
            self.close_connection = True

    def handle(self):
        try: super().handle()
        except OSError: pass


def reset(**values):
    for name, value in {"sent": 0, "cut_after": 0, "expired": False, "expire_at": 0, "validator": "etag", "swapped": False, "pause": 0.004, "samples": 0, "busy": 0, "refuse_samples": False, **values}.items():
        setattr(Handler, name, value)


def main():
    report = "--report" in sys.argv  # Prints what each case costs instead of stopping at the first failure.
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/file"
    failures = []

    def check(name, condition, detail):
        print(("ok   " if condition else "FAIL ")+name+": "+detail, flush=True)
        if not condition:
            failures.append(name)
            if not report: raise AssertionError(name+": "+detail)

    with tempfile.TemporaryDirectory(prefix="ps5-react-resume-") as temporary:
        directory = Path(temporary)
        binary = compile_client(directory)

        def command(path, cancel=0, digest=DIGEST, connections=3):
            return [str(binary), url, str(path), str(connections), str(MIB), str(cancel), digest, "GET", "0", "0", "single"]

        environment = {**os.environ, "NETWORK_TEST_RANGE_BYTES": str(RANGE), "NETWORK_TEST_DEADLINE_MS": "40000"}

        def run(path, **options):
            result = subprocess.run(command(path, **options), capture_output=True, text=True, timeout=50, env=environment)
            return json.loads(result.stdout)

        def whole(path):
            return path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == DIGEST

        mib = lambda value: f"{value/MIB:.1f} MiB"
        slack = 3*MIB  # Bytes on the wire when a connection dies are lost, whatever the client saves.

        # Paused before any range is whole, then resumed: with 128 MiB ranges that is up to 2 GiB.
        for validator in ("etag", "none"):
            reset(validator=validator)
            path = directory / ("pause-"+validator)
            paused = run(path, cancel=600)
            before = Handler.sent
            check("pause keeps its progress ("+validator+")", paused["state"] == "cancelled" and before > 6*MIB and paused["completedBytes"] >= before-slack,
                  f"{mib(before)} served, {mib(paused['completedBytes'])} kept")
            resumed = run(path)
            check("resume downloads only the rest ("+validator+")", resumed["state"] == "completed" and whole(path) and Handler.sent <= len(DATA)+slack,
                  f"{resumed['state']} {resumed['error']}, {mib(Handler.sent)} served for {mib(len(DATA))}")

        # Several pauses in a row, each inside the ranges the last one cut.
        reset()
        path = directory / "pauses"
        for _ in range(4): run(path, cancel=350)
        out = run(path)
        check("four pauses", out["state"] == "completed" and whole(path) and Handler.sent <= len(DATA)+5*slack, f"{out['state']}, {mib(Handler.sent)} served")

        # A connection that never lives long enough for a whole range.
        reset(cut_after=3*MIB, pause=0.001)
        path = directory / "unstable"
        out = run(path)
        check("unstable connection finishes", out["state"] == "completed" and whole(path), f"{out['state']} {out['error']}, {out['retries']} retries, {mib(Handler.sent)} served")
        check("unstable connection never goes back", out["regressed"] == 0, f"fell by {mib(out['regressed'])}")

        # The link runs out mid-download; the app resolves a new one and resumes.
        reset(expire_at=20*MIB)
        path = directory / "expired"
        out = run(path)
        check("expired link", out["state"] == "failed" and "HTTP 403" in out["error"] and out["completedBytes"] >= 20*MIB-2*slack, f"{out['error']}; {mib(out['completedBytes'])} kept")
        Handler.expired, Handler.expire_at = False, 0
        out = run(path)
        check("new link resumes", out["state"] == "completed" and whole(path) and Handler.sent <= len(DATA)+3*slack, f"{out['state']}, {mib(Handler.sent)} served")

        # The new link is on another server of the host: same file, another ETag or date (issue #226).
        for first, second in (("etag", "etag2"), ("date1", "date2"), ("etag", "none"), ("none", "etag")):
            reset(validator=first, expire_at=20*MIB)
            path = directory / f"moved-{first}-{second}"
            kept = run(path)["completedBytes"]
            Handler.expired, Handler.expire_at, Handler.validator, Handler.busy = False, 0, second, 2
            out = run(path, digest="")
            check(f"another server ({first} to {second})", kept >= 14*MIB and out["state"] == "completed" and whole(path) and
                  Handler.sent <= len(DATA)+3*slack and 10 <= Handler.samples <= 24, f"{out['state']} {out['error']}, {mib(kept)} kept, {mib(Handler.sent)} served, {Handler.samples} pieces")

        # Another file of the same size behind the new link: nothing of the partial is used.
        reset(expire_at=20*MIB)
        path = directory / "moved-swapped"
        run(path, digest="")
        Handler.expired, Handler.expire_at, Handler.validator, Handler.swapped = False, 0, "etag2", True
        out = run(path, digest="")
        check("another server, another file", out["state"] == "completed" and path.read_bytes() == bytes(b ^ 1 for b in DATA), out["state"]+" "+out["error"])

        # The new link dies during the comparison: the partial waits for the next one.
        reset(expire_at=20*MIB)
        path = directory / "moved-refused"
        kept = run(path)["completedBytes"]
        Handler.expired, Handler.expire_at, Handler.validator, Handler.refuse_samples = False, 0, "etag2", True
        refused = run(path)
        Handler.refuse_samples = False
        out = run(path)
        check("refused while comparing", refused["state"] == "failed" and "HTTP 403" in refused["error"] and out["state"] == "completed" and whole(path) and
              Handler.sent <= len(DATA)+3*slack, f"{refused['error']}; {mib(kept)} kept, {mib(Handler.sent)} served")

        # The app is killed: the last checkpoint, at most five seconds old, is what is left.
        reset(pause=0.03)
        path = directory / "killed"
        client = subprocess.Popen(command(path), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=environment)
        time.sleep(6.5)
        client.kill(); client.wait()
        before = Handler.sent
        Handler.pause = 0.001
        out = run(path)
        check("killed", out["state"] == "completed" and whole(path) and Handler.sent <= len(DATA)+before*0.45, f"{out['state']}, {mib(before)} before, {mib(Handler.sent)} in all")

        # The saved pieces are an addition at the checkpoint's end: one without them, or with a damaged
        # list, still resumes from its whole ranges, and never trusts a piece it cannot check.
        header = 8+8+8+4+65
        for name, damage in (("no list", lambda raw, size: raw[:size]), ("half a list", lambda raw, size: raw[:size+20]),
                             ("damaged list", lambda raw, size: raw[:size]+raw[size:].replace(b"\0\0\0\0\0", b"\xff\0\0\0\0")),
                             ("trailing noise", lambda raw, size: raw[:size]+os.urandom(200))):
            reset(pause=0.002)
            path = directory / name.replace(" ", "-")
            run(path, cancel=500)
            saved = Path(str(path)+".resume")
            raw = saved.read_bytes()
            size = (header+7)//8*8+3  # The header is padded to eight bytes; one byte a range follows.
            saved.write_bytes(damage(raw, size))
            out = run(path)
            check(name, out["state"] == "completed" and whole(path), f"{out['state']} {out['error']} ({len(raw)-size} bytes of list)")

        # No validator and only unfinished ranges: the file is compared before anything is appended.
        reset(validator="none")
        path = directory / "swapped"
        kept = run(path, cancel=600, digest="")
        Handler.swapped = True
        out = run(path, digest="")
        check("another file is not appended to", kept["completedBytes"] == 0 or out["state"] == "failed" and "changed since this partial" in out["error"], f"{out['state']} {out['error']}")
    server.shutdown()
    print("failures: "+(", ".join(failures) or "none"))
    return bool(failures)


if __name__ == "__main__":
    sys.exit(main())
