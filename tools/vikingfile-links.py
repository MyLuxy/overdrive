#!/usr/bin/env python3
"""Check the catalog's VikingFile links and take out the ones whose file is gone.

    python -P tools/vikingfile-links.py [--dead <file>] [--write] [--force]

VikingFile's own check (POST /api/check-file) says whether a file exists, a hundred files a request, so the
whole catalog takes about 115 requests; reading the pages drew HTTP 429 after some eighty (2026-12-29).
A link is dead only when two checks say so. A file whose storage is busy (HTTP 503 SlowDown) exists, and a
check without a clear answer stops the run: nothing is taken out on a guess.

--write adds the dead ones to tools/vikingfile-dead.json, which import-pegasus.py and import-superpsx.py
skip, and takes their records out of app/data/releases, and "vikingfile" out of the providers of a game
left with no VikingFile link. --dead takes the codes from a JSON list already checked. More than 40% dead
in one run writes nothing unless --force. Run tools/formats-index.mjs afterwards.
"""
import argparse
import json
import os
import re
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG = os.path.join(ROOT, "app", "data", "catalog.js")
RELEASES = os.path.join(ROOT, "app", "data", "releases")
DEAD = os.path.join(ROOT, "tools", "vikingfile-dead.json")
CODE = re.compile(r"https?://(?:www\.)?(?:vikingfile\.com|vik1ngfile\.site|vik1ngf1le\.online)/f/([A-Za-z0-9]{10})(?![A-Za-z0-9])")
LINE = re.compile(r'^\s*\{ "id": "([^"]+)"')
PART = re.compile(r"\bpart\s*(\d+)\b", re.I)
PROVIDERS = re.compile(r'"providers": \[([^\]]*)\]')
BATCH, PAUSE, BRAKE = 100, 6, 0.4


def codes_of(value):
    return set(CODE.findall(json.dumps(value)))


def dead_codes(path=DEAD):
    try:
        with open(path, encoding="utf-8") as handle:
            return set(json.load(handle))
    except FileNotFoundError:
        return set()


def without_dead(rows, dead):
    """The records left: one goes when every VikingFile address it has is dead, and so do the other parts
    of the split archive it belonged to, joined as app/state/release-sets.js joins them: a set without its
    last part would look whole and fail once downloaded."""
    gone = lambda row: bool(codes_of(row)) and not codes_of(row) - dead
    current, sets = {}, []
    for index, row in enumerate(rows):
        label = row.get("label") or row.get("volume") or ""
        part = PART.search(label)
        if not part or not codes_of(row):
            continue
        number = int(part.group(1))
        key = (row.get("record") or re.sub(r"-\d+$", "", row.get("id", "")), PART.sub("", label, count=1).strip().lower())
        # A second part 1 under the same name starts another copy of the set.
        if key not in current or number == 1 and 1 in current[key]:
            current[key] = {}
            sets.append(current[key])
        current[key].setdefault(number, []).append(index)
    left_out = {index for index, row in enumerate(rows) if gone(row)}
    for parts in sets:
        members = {index for indexes in parts.values() for index in indexes}
        if members & left_out:
            left_out |= members
    return [row for index, row in enumerate(rows) if index not in left_out]


def without_provider(line):
    def left(match):
        keys = [key.strip() for key in match.group(1).split(",") if key.strip() and key.strip() != '"vikingfile"']
        return '"providers": [' + ", ".join(keys) + "]"
    return PROVIDERS.sub(left, line, count=1)


def exists(codes):
    """{code: whether its file exists}; raises on anything but a full, clear answer."""
    body = urllib.parse.urlencode([("hash[]", code) for code in codes]).encode()
    request = urllib.request.Request("https://vikingfile.com/api/check-file", data=body, headers={"User-Agent": "Overdrive/1.0 (catalog tool)"})
    with urllib.request.urlopen(request, timeout=40) as response:
        answer = {row["hash"]: row["exist"] for row in json.load(response)}
    if set(answer) != set(codes) or not all(isinstance(value, bool) for value in answer.values()):
        raise ValueError("VikingFile's check gave no clear answer")
    return answer


def check(codes, ask=exists, pause=PAUSE):
    """The codes two checks in a row call missing."""
    left = sorted(codes)
    for _ in range(2):
        missing = []
        for start in range(0, len(left), BATCH):
            batch = left[start:start + BATCH]
            answer = ask(batch)
            missing += [code for code in batch if not answer[code]]
            time.sleep(pause)
        left = missing
    return set(left)


def write(dead):
    records, games, gone, empty = 0, 0, set(), []
    for name in sorted(os.listdir(RELEASES)):
        if not name.endswith(".json"):
            continue
        path = os.path.join(RELEASES, name)
        with open(path, encoding="utf-8") as handle:
            rows = json.load(handle)
        left = without_dead(rows, dead)
        if len(left) == len(rows):
            continue
        records += len(rows) - len(left)
        games += 1
        with open(path, "w", encoding="utf-8", newline="") as handle:
            handle.write(json.dumps(left, ensure_ascii=False, separators=(",", ":")))
        if not re.search(r"vik[i1]ngf[i1]le\.", json.dumps(left)):
            gone.add(name[:-5])
        if not left:
            empty.append(name[:-5])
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
    print(f"removed {records} records from {games} games; {len(gone)} of them have no VikingFile link left, {len(empty)} no source at all: {' '.join(empty)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--dead", help="a JSON list of codes already checked twice")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--force", action="store_true", help="write even when more than 40%% of the links are dead")
    args = parser.parse_args()
    codes = set()
    for name in os.listdir(RELEASES):
        if name.endswith(".json"):
            with open(os.path.join(RELEASES, name), encoding="utf-8") as handle:
                codes |= set(CODE.findall(handle.read()))
    known = dead_codes()
    asked = codes - known
    dead = dead_codes(args.dead) & asked if args.dead else check(asked)
    print(f"VikingFile links: {len(asked)}; dead: {len(dead)}; dead before: {len(known)}")
    if len(dead) > len(asked) * BRAKE and not args.force:
        raise SystemExit("stopped: too many dead links at once; check the site, or run again with --force")
    if args.write:
        write(known | dead)


if __name__ == "__main__":
    main()
