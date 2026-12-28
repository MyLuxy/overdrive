#!/usr/bin/env python3
# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""Vikingfile's cookies out of a browser jar (issue #224), against jars SQLite itself writes."""
import os
from pathlib import Path
import random
import shlex
import sqlite3
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
NOW = 1_800_000_000
LATER = NOW + 86400
TABLE = """CREATE TABLE Cookie (id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT ('a,b'), value TEXT,
  "domain" TEXT, path TEXT, expires INTEGER, size INTEGER, session INTEGER, httpOnly INTEGER, secure INTEGER,
  UNIQUE (name, domain, path))"""


def add(db, name, value, domain="vikingfile.com", path="/", expires=LATER, session=0, secure=1):
    db.execute("INSERT INTO Cookie (name,value,domain,path,expires,size,session,httpOnly,secure) VALUES (?,?,?,?,?,?,?,1,?)",
               (name, value, domain, path, expires, len(value), session, secure))


def jar(path, page=4096, wal=False):
    db = sqlite3.connect(path, isolation_level=None)
    db.execute(f"PRAGMA page_size={page}")
    db.execute(f"PRAGMA journal_mode={'WAL' if wal else 'DELETE'}")
    db.execute("PRAGMA wal_autocheckpoint=0")
    return db


def main():
    with tempfile.TemporaryDirectory(prefix="browser-cookies-") as folder:
        folder = Path(folder)
        client = folder / "client"
        subprocess.run([*shlex.split(os.environ.get("CXX", "c++")), "-std=c++20", "-g", "-Wall", "-Wextra", "-Werror",
                        "-fsanitize=address,undefined", "-fno-sanitize-recover=all", "-I", str(ROOT / "native/shared"),
                        str(ROOT / "tools/tests/browser_cookies_test.cpp"), "-o", str(client)], check=True)

        def read(*paths):
            done = subprocess.run([client, str(NOW), *map(str, paths)], capture_output=True, timeout=120)
            assert done.returncode == 0, done.stderr.decode(errors="replace")
            return done.stdout.decode()

        for page in (512, 1024, 4096, 65536):
            path = folder / f"plain-{page}.db"
            db = jar(path, page)
            db.execute(TABLE)
            db.execute("CREATE INDEX byDomain ON Cookie (domain)")
            for i in range(900):
                add(db, f"other{i}", "secret" * (i % 40), f"site{i}.example")
            long = "L" * 3000  # Longer than a small page: read from overflow pages.
            add(db, "PHPSESSID", "abc123", session=1, expires=0)
            add(db, "long", long, ".vikingfile.com", secure=0)
            add(db, "old", "x", expires=NOW - 1)
            add(db, "bad", "x;y")
            add(db, "near", "x", "notvikingfile.com")
            add(db, "sub", "x", "vikingfile.com.example")
            db.close()
            out = read(path)
            assert out == f"jar 1 \nPHPSESSID\tabc123\tvikingfile.com\t/\t1\nlong\t{long}\t.vikingfile.com\t/\t0\n", (page, out[:400])

        # A browser still open: the table and the sign-in exist only in its log.
        path = folder / "wal.db"
        db = jar(path, wal=True)
        db.execute(TABLE)
        add(db, "PHPSESSID", "first")
        assert "\tfirst\t" not in read(folder / "missing.db") and read(folder / "missing.db") == "jar 1 \n"
        assert "PHPSESSID\tfirst\t" in read(path)
        db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        db.execute("UPDATE Cookie SET value='second' WHERE name='PHPSESSID'")
        assert "PHPSESSID\tsecond\t" in read(path)
        # Started over: older frames stay behind the new ones in the log and must not count.
        for i in range(60):
            add(db, f"fill{i}", "f" * 500, "other.example")
        db.execute("PRAGMA wal_checkpoint(RESTART)")
        db.execute("UPDATE Cookie SET value='third' WHERE name='PHPSESSID'")
        assert "PHPSESSID\tthird\t" in read(path)
        # Not committed yet: not there.
        db.execute("PRAGMA cache_size=1"); db.execute("BEGIN")
        db.execute("UPDATE Cookie SET value='fourth' WHERE name='PHPSESSID'")
        for i in range(400):
            add(db, f"more{i}", "m" * 900, "other.example")
        assert "PHPSESSID\tthird\t" in read(path)
        db.execute("COMMIT")
        assert "PHPSESSID\tfourth\t" in read(path)
        db.execute("DELETE FROM Cookie WHERE name='PHPSESSID'")
        assert read(path) == "jar 1 \n"
        add(db, "PHPSESSID", "fifth")

        other = folder / "other.db"
        plain = jar(other); plain.execute("CREATE TABLE Other (name TEXT)"); plain.close()
        assert read(other).startswith("jar 0 unexpected format")
        link = folder / "link.db"
        link.symlink_to(path)
        assert read(link).startswith("jar 0 ")

        # Damaged files are refused or read in part, never past their end (the sanitizers watch).
        chance = random.Random(224)
        data, log = path.read_bytes(), Path(f"{path}-wal").read_bytes()
        small = (folder / "plain-512.db").read_bytes()
        damaged = []
        for i in range(400):
            source, extra = (small, b"") if i % 2 else (data, log)
            broken = bytearray(source)
            for _ in range(chance.randint(1, 30)):
                broken[chance.randrange(16, len(broken)) if chance.random() < .5 else chance.randrange(16, min(8192, len(broken)))] = chance.randrange(256)
            target = folder / f"broken-{i}.db"
            target.write_bytes(bytes(broken[:chance.randint(0, len(broken))]) if i % 5 == 0 else bytes(broken))
            if extra: Path(f"{target}-wal").write_bytes(extra[:chance.randint(0, len(extra))])
            damaged.append(target)
        read(*damaged)
        db.close()
    print("browser cookies: only Vikingfile's, from the file and its log; 400 damaged jars read safely")


if __name__ == "__main__":
    main()
