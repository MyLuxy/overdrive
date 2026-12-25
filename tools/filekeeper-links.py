#!/usr/bin/env python3
"""Check the catalog's FileKeeper links and take out the ones whose file is gone.

    python -P tools/filekeeper-links.py [--report <file> ...] [--ids <file>] [--write] [--force]

FileKeeper answers HTTP 404 on the page of a deleted file. This reads the page of every FileKeeper link
in app/data/releases, and of those the importers are about to add (--report: the file each importer's
own --report wrote), and with --write

    adds the dead ones to tools/filekeeper-dead.json, which import-pegasus.py and import-superpsx.py skip
    takes their records out of app/data/releases, and "filekeeper" out of the providers of a game left
    with no FileKeeper link

    adds to tools/filekeeper-ids.json the PS5 title id each page's file name carries, which
    import-superpsx-ps5.py prefers to the post's: a post for one region can link another's file

A link is dead only after two 404s, the second one asked once every link has been read. Any other
answer (a timeout, HTTP 429 or 5xx) keeps it. More than 40% dead in one run looks like the site's own
trouble and writes nothing unless --force. Two requests at a time: six drew HTTP 429 (2026-12-25).
--ids reads only the codes in that file, one per line. Run tools/formats-index.mjs afterwards.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
import os
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG = os.path.join(ROOT, "app", "data", "catalog.js")
RELEASES = os.path.join(ROOT, "app", "data", "releases")
DEAD = os.path.join(ROOT, "tools", "filekeeper-dead.json")
IDS = os.path.join(ROOT, "tools", "filekeeper-ids.json")
# The page's whole file name: id="dl-filename">[SPSX]-Thymesia-PPSA05213-EUR-v01.004.000-EXFAT.exfat<.
FILE_ID = re.compile(r'id="dl-filename"[^>]*>[^<]*(PPSA\d{5})')
CODE = re.compile(r"https?://(?:www\.)?filekeeper\.net/([a-z0-9]{12})(?![a-z0-9])")
LINE = re.compile(r'^\s*\{ "id": "([^"]+)"')
PROVIDERS = re.compile(r'"providers": \[([^\]]*)\]')
BRAKE = 0.4


def codes_of(value):
    return set(CODE.findall(json.dumps(value)))


def dead_codes(path=DEAD):
    try:
        with open(path, encoding="utf-8") as handle:
            return set(json.load(handle))
    except FileNotFoundError:
        return set()


def without_dead(rows, dead):
    """The records left: one goes when every FileKeeper address it has is dead."""
    return [row for row in rows if not codes_of(row) or codes_of(row) - dead]


def without_provider(line):
    def left(match):
        keys = [key.strip() for key in match.group(1).split(",") if key.strip() and key.strip() != '"filekeeper"']
        return '"providers": [' + ", ".join(keys) + "]"
    return PROVIDERS.sub(left, line, count=1)


def status_of(code, attempts=3, ids=None):
    """The page's HTTP status, or 0 when the site gave no clear answer; ids gets its file's title id."""
    for attempt in range(attempts):
        try:
            connection = http.client.HTTPSConnection("filekeeper.net", timeout=20)
            # The code's own address redirects here and names the file in this cookie.
            connection.request("GET", "/download", headers={"User-Agent": "Overdrive/1.0 (catalog tool)",
                                                            "Cookie": "lang=english; file_code=" + code})
            response = connection.getresponse()
            named = FILE_ID.search(response.read().decode("utf-8", "replace"))
            connection.close()
            if named and ids is not None and response.status == 200:
                ids[code] = named.group(1)
            if response.status in (200, 404):
                return response.status
        except (OSError, http.client.HTTPException):
            pass
        if attempt < attempts - 1:
            time.sleep(15 * (attempt + 1))
    return 0


def check(codes, ask=status_of, pause=0.3):
    """(dead, unanswered) among the codes."""
    def one(code):
        time.sleep(pause)
        return code, ask(code)
    with ThreadPoolExecutor(2) as pool:
        first = dict(pool.map(one, sorted(codes)))
        again = dict(pool.map(one, [code for code, status in first.items() if status == 404]))
    return {code for code, status in again.items() if status == 404}, {code for code, status in first.items() if not status}


def read_releases():
    out = {}
    for name in sorted(os.listdir(RELEASES)):
        if name.endswith(".json"):
            with open(os.path.join(RELEASES, name), encoding="utf-8") as handle:
                out[name[:-5]] = json.load(handle)
    return out


def write(releases, dead):
    records, games, gone = 0, 0, set()
    for title_id, rows in releases.items():
        left = without_dead(rows, dead)
        if len(left) == len(rows):
            continue
        records += len(rows) - len(left)
        games += 1
        with open(os.path.join(RELEASES, title_id + ".json"), "w", encoding="utf-8", newline="") as handle:
            handle.write(json.dumps(left, ensure_ascii=False, separators=(",", ":")))
        if not codes_of(left):
            gone.add(title_id)
    with open(CATALOG, encoding="utf-8", newline="") as handle:
        lines = handle.read().split("\n")
    for index, line in enumerate(lines):
        match = LINE.match(line)
        if match and match.group(1) in gone:
            lines[index] = without_provider(line)
    with open(CATALOG, "w", encoding="utf-8", newline="") as handle:
        handle.write("\n".join(lines))
    with open(DEAD, "w", encoding="utf-8", newline="\n") as handle:
        json.dump(sorted(dead), handle, indent=0)
        handle.write("\n")
    print(f"removed {records} records from {games} games; {len(gone)} of them have no FileKeeper link left")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--report", action="append", default=[], help="an importer's --report file: its links are checked too")
    parser.add_argument("--ids", help="check only the codes in this file")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--force", action="store_true", help="write even when more than 40%% of the links are dead")
    args = parser.parse_args()
    releases = read_releases()
    codes = set().union(*(codes_of(rows) for rows in releases.values()))
    for path in args.report:
        with open(path, encoding="utf-8") as handle:
            codes |= codes_of(json.load(handle).get("records", {}))
    known = dead_codes()
    if args.ids:
        with open(args.ids, encoding="utf-8") as handle:
            codes &= set(handle.read().split())
    asked = codes - known
    ids = {}
    dead, unanswered = check(asked, ask=lambda code: status_of(code, ids=ids))
    print(f"FileKeeper links read: {len(asked)}; dead: {len(dead)}; no clear answer, kept: {len(unanswered)}; dead before: {len(known)}")
    if len(dead) > len(asked) * BRAKE and not args.force:
        raise SystemExit("stopped: too many dead links at once; check the site, or run again with --force")
    if args.write:
        write(releases, known | dead)
        if os.path.exists(IDS):
            with open(IDS, encoding="utf-8") as handle:
                ids = {**json.load(handle), **ids}
        with open(IDS, "w", encoding="utf-8", newline="\n") as handle:
            json.dump({code: ids[code] for code in sorted(ids) if code not in known | dead}, handle, indent=0)
            handle.write("\n")


if __name__ == "__main__":
    main()
