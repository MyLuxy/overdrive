#!/usr/bin/env python3
"""Import the FileKeeper links of SuperPSX's PS5 posts into Overdrive's catalog.

    python -P tools/import-superpsx-ps5.py fetch [--cache <dir>] [--incremental]
    python -P tools/import-superpsx-ps5.py import [--cache <dir>] [--new] [--write] [--force] [--report <file>]

import-superpsx.py reads the site's PS4 posts only. The PS5 ones (category 3660) mostly repeat what
Pegasus lists, but for their FileKeeper files: those, and no other host's, are what this adds.

fetch reads the PS5 posts into ps5-posts.json: a post names its game's title id, region and download page.
The download pages themselves are in dll-pages.json, which `import-superpsx.py crawl` keeps: run it first.

import reads only the cache. It keeps the full games ("Game ...") in one file, leaves out DLC, updates,
fixes, multi-part sets, the files the catalog already has and those tools/filekeeper-links.py found
deleted, and writes them as records tagged source "superpsx-ps5" on the catalog game with the post's
title id, or on the one PS5 game of the same title or edition. --new adds the games the catalog lacks, a
PS4 game's PS5 edition as its twin. Every run rebuilds the "superpsx-ps5" records and keeps the others'
byte for byte; one that would take away more than 5% of them (and more than ten) stops unless --force.
Without --write it only prints, and --report saves, what it would change.
"""
import argparse
import hashlib
import html
import importlib.util
import json
import os
import re
import sys
import time
import urllib.error

TOOLS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, TOOLS)  # this folder's own modules, under -P too
import catalog_editions as editions  # noqa: E402
from catalog_editions import edition_key  # noqa: E402


def tool(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), os.path.join(TOOLS, name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ps4 = tool("import-superpsx")
pegasus = tool("import-pegasus")
SOURCE = "superpsx-ps5"
PS5_GAMES = 3660
PPSA = re.compile(r"\bPPSA\d{5}\b")
OURS = re.compile(r'"source": "%s" \},?$' % SOURCE)
BRAKE = 0.05


def fetch(args):
    path = os.path.join(args.cache, "ps5-posts.json")
    cached = {post["id"]: post for post in ps4.read_json(path, [])}
    after = max((post["modified"] for post in cached.values()), default=None) if args.incremental else None
    since = f"&modified_after={after}" if after else ""
    posts, page = dict(cached) if since else {}, 1
    while True:
        try:
            batch = ps4.fetch_json(f"{ps4.API}/posts?categories={PS5_GAMES}&per_page=100&page={page}"
                                   f"&_fields=id,modified,link,title,content{since}")
        except urllib.error.HTTPError as error:
            if error.code == 400:  # past the last page
                break
            raise
        for post in batch:
            body = post["content"]["rendered"]
            text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", body)))
            version = re.search(r"\bVersion\b\W*(PPSA\d{5}.{0,40})", text)
            posts[post["id"]] = {
                "id": post["id"], "modified": post["modified"], "link": post["link"],
                "title": html.unescape(post["title"]["rendered"]), "ids": sorted(set(PPSA.findall(text))),
                "region": ps4.region_of(version.group(1), "") if version else "",
                "downloads": sorted(set(re.findall(r'href="(https://(?:www\.)?superpsx\.com/dl[^"#?]*)', body)))}
        if len(batch) < 100:
            break
        page += 1
        time.sleep(ps4.PAUSE)
    ps4.write_json(path, [posts[key] for key in sorted(posts)])
    print(f"{len(posts)} PS5 posts")


def title_of(title):
    return re.sub(r"\s+", " ", re.sub(r"\s+PS5\s*$", "", title.strip(), flags=re.I))


def section_of(name):
    """(version, label words) of a full game's heading, or None: "Game (v01.002) (BackPort 4.xx) (EXFAT)"."""
    if ps4.section_kind(name) != ("Base", ""):
        return None
    version = re.search(r"\bv?\s*(\d{2}\.\d{3}(?:\.\d{3})?|\d{1,2}\.\d{2,3}(?:\.\d{1,3})*)\b", re.sub(r"back\s*port[^)]*", "", name, flags=re.I))
    backport = re.search(r"back\s*port\s*([\dx.]+(?:\s*\+)?)?", name, re.I)
    words = ["FPKG"] if re.search(r"\bFPKG\b", name, re.I) else ["exFAT"] if re.search(r"\bexfat\b", name, re.I) else []
    # "DLCs merged" stays out: the app takes a label with "DLC" for an add-on.
    if backport:
        words.append(("BackPort " + (backport.group(1) or "").replace(" ", "")).strip())
    return version.group(1) if version else "", words


# FileKeeper files that are PKGs by their own name, whatever their heading says: the label tells the app
# to ask where a PKG downloads.
PKG_FILES = ("2m9v9mec9jz5", "c6g6ot0chqv8")


def record_for(game_id, title_id, url, version, region, words, password):
    release_id = "r" + hashlib.sha256(("%s|%s" % (game_id, url)).encode("utf-8")).hexdigest()[:12]
    # As import-pegasus.py: anything but a .pkg or .rar is "binary", which the app tells by its content.
    extension = re.search(r"\.(rar|pkg)$", ps4.host_of(url)[1], re.I)
    kind = extension.group(1).lower() if extension else "binary"
    if any(code in url for code in PKG_FILES):
        words = ["FPKG" if word == "exFAT" else word for word in words]
    return {
        "id": release_id,
        "format": kind,
        "filename": "%s-game-%s-%s.%s" % (title_id, version or "unknown", release_id, kind),
        "url": url,
        "browserUrl": url,
        "requiresBrowser": True,
        "sizeBytes": None,
        "version": version,
        "category": "game",
        "provider": "filekeeper.net",
        "source": SOURCE,
        "flow": "browser",
        "label": " ".join(word for word in [region, version, "Base", *words] if word) + " - FileKeeper",
        "platform": "ps5",
        "record": "%s-%s-%s" % (SOURCE, title_id, version or "0"),
        **({"titleId": title_id} if title_id != game_id else {}),
        **({"archivePassword": password} if password else {}),
    }


def build_plan(posts, pages, games, releases, dead, new, file_ids=None):
    by_title, by_edition = {}, {}
    for game_id, game in games.items():
        by_title.setdefault((game["platform"], ps4.title_key(game["title"])), []).append(game_id)
        by_edition.setdefault((game["platform"], edition_key(game["title"])), []).append(game_id)
    seen = pegasus.known_files({tid: [r for r in rows if r.get("source") != SOURCE] for tid, rows in releases.items()})
    # known_files leaves out the Pegasus records its own importer rebuilds: here they count.
    seen |= {pegasus.file_id(r["url"]) for rows in releases.values() for r in rows if pegasus.ours(r) and r.get("url")}
    records, new_games, skipped = {}, {}, {}
    skip = lambda why: skipped.__setitem__(why, skipped.get(why, 0) + 1)
    for post in posts:
        title = title_of(post["title"])
        links = []
        for page in post["downloads"]:
            for section in ps4.parse_download_page((pages.get(ps4.slug_of(page)) or {}).get("content", "")):
                urls = [url for _, url in section["links"] if ps4.is_filekeeper(url)]
                game = section_of(section["name"])
                for url in urls:
                    if len(urls) > 1:
                        skip("part of a set")
                    elif not game:
                        skip("update, fix or dlc")
                    elif ps4.file_id(url) in dead:
                        skip("dead")
                    elif ps4.file_id(url) in seen:
                        skip("known")
                    else:
                        links.append((url, section, game))
        if not links:
            continue
        same = by_title.get(("ps5", ps4.title_key(title)), [])
        if len(same) != 1:
            same = by_edition.get(("ps5", edition_key(title)), [])
        for url, section, (version, words) in links:
            # The file's own name first (as its page gives it, then in its address), then the post's one title id; a post with several does not say which.
            known_id = (file_ids or {}).get(ps4.file_id(url).split(":")[1])
            named = ([known_id] if known_id else []) or PPSA.findall(url) or PPSA.findall(section["version"]) or (post["ids"] if len(post["ids"]) == 1 else [])
            if not named:
                skip("no title id")
                continue
            title_id = named[0]
            # The post's own game first: its file of another region is still that game's.
            own = post["ids"][0] if len(post["ids"]) == 1 and post["ids"][0] in games else None
            target = own if own else title_id if title_id in games or title_id in new_games else same[0] if len(same) == 1 else None
            if target in games and target in (title_id, own) and edition_key(games[target]["title"]) != edition_key(title) and same and target not in same:
                skip("title and id name two games")
                continue
            if not target:
                if not new or len(same) > 1:
                    skip("no catalog game")
                    continue
                target = title_id
                by_title[("ps5", ps4.title_key(title))] = by_edition[("ps5", edition_key(title))] = same = [target]
                other = by_edition.get(("ps4", edition_key(title)), [])
                new_games[target] = {"title": title, "region": post["region"], "twin": other[0] if len(other) == 1 else None}
            seen.add(ps4.file_id(url))
            passwords = section.get("passwords", [])
            region = ps4.region_of(section["version"], url) or post["region"]
            records.setdefault(target, []).append(
                record_for(target, title_id, url, version, region, words, passwords[0] if len(passwords) == 1 else None))
    return records, new_games, skipped


def new_line(game_id, game, work=None):
    """A catalog entry with what the app needs to list the game; enrich-catalog.py fills the rest."""
    fields = [("id", game_id), ("title", game["title"]), ("platform", "ps5"), ("providers", ["filekeeper"]), ("direct", False),
              ("developer", ""), ("publisher", ""), ("releaseDate", ""), ("genres", []), ("features", []),
              ("recommendations", 0), ("art", {"cover": ""})]
    fields += [("region", game["region"])] if game["region"] else []
    fields += [("added", editions.today()), ("source", SOURCE)]
    return editions.render_line(editions.with_work(fields, work))


def apply_plan(lines, games, releases, records, new):
    changed = 0
    for title_id in sorted(set(records) | {tid for tid, rows in releases.items() if any(r.get("source") == SOURCE for r in rows)}):
        rows = [r for r in releases.get(title_id, []) if r.get("source") != SOURCE] + records.get(title_id, [])
        if rows != releases.get(title_id):
            with open(os.path.join(ps4.RELEASES, title_id + ".json"), "w", encoding="utf-8", newline="") as handle:
                handle.write(json.dumps(rows, ensure_ascii=False, separators=(",", ":")))
            changed += 1
        game = games.get(title_id)
        if not game:
            continue
        keys = set(game["providers"]) - {"filekeeper"}
        if any("filekeeper.net/" in (r.get("browserUrl") or r.get("url") or "") for r in rows):
            keys.add("filekeeper")
        if keys != set(game["providers"]):
            rendered = "[" + ", ".join(json.dumps(key) for key in sorted(keys)) + "]"
            lines[game["index"]] = ps4.PROVIDERS.sub('"providers": ' + rendered, lines[game["index"]], count=1)
    editions.insert(lines, "twins", [new_line(tid, new[tid], editions.work_of(lines, new[tid]["twin"])) for tid in sorted(new) if new[tid]["twin"]])
    editions.insert(lines, "games", [new_line(tid, new[tid]) for tid in sorted(new) if not new[tid]["twin"]])
    with open(ps4.CATALOG, "w", encoding="utf-8", newline="") as handle:
        handle.write("\n".join(lines))
    return changed


def run_import(args):
    posts = ps4.read_json(os.path.join(args.cache, "ps5-posts.json"), None)
    pages = ps4.read_json(os.path.join(args.cache, "dll-pages.json"), None)
    if posts is None or pages is None:
        raise SystemExit("nothing in the cache: run import-superpsx.py crawl and this tool's fetch first")
    games, lines = pegasus.catalog_games()
    releases = ps4.read_releases()
    records, new, skipped = build_plan(posts, pages, games, releases, ps4.filekeeper_dead(), args.new,
                                       ps4.read_json(os.path.join(TOOLS, "filekeeper-ids.json"), {}))
    before = sum(1 for rows in releases.values() for r in rows if r.get("source") == SOURCE)
    after = sum(map(len, records.values()))
    print(f"FileKeeper records: {after} (now {before}) on {len(records)} PS5 games, {len(new)} new to the catalog")
    print("links left out:", skipped)
    for tid in sorted(new):
        twin = f", edition of {new[tid]['twin']} {games[new[tid]['twin']]['title']}" if new[tid]["twin"] else ""
        print(f"  new: {tid} {new[tid]['title']}{twin}")
    if args.report:
        ps4.write_json(args.report, {"new": new, "records": records, "skipped": skipped})
    if args.write:
        if before - after > max(10, before * BRAKE) and not args.force:
            raise SystemExit(f"stopped: {before - after} of {before} records would go; check the cache, or run again with --force")
        print(f"wrote {apply_plan(lines, games, releases, records, new)} release files and the catalog")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    default_cache = os.path.join(os.path.dirname(ps4.ROOT), ".superpsx-cache")
    f = sub.add_parser("fetch")
    f.add_argument("--cache", default=default_cache)
    f.add_argument("--incremental", action="store_true", help="read only the posts changed since the newest one kept")
    i = sub.add_parser("import")
    i.add_argument("--cache", default=default_cache)
    i.add_argument("--new", action="store_true", help="add the games the catalog lacks")
    i.add_argument("--write", action="store_true")
    i.add_argument("--force", action="store_true")
    i.add_argument("--report")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    fetch(args) if args.command == "fetch" else run_import(args)


if __name__ == "__main__":
    main()
