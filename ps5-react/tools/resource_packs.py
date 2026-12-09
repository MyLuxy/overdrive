# Copyright (C) 2026 PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""Pack small JSON resources as their original text, without changing their data."""
import json
from pathlib import Path

CHUNK_BYTES = 256 * 1024
RESERVED = {"sce_sys", "sce_module", "notices", "certs", "fonts"}


def safe_directory(value):
    if not isinstance(value, str) or not value or any(c in value for c in "\\\0:"):
        raise ValueError("JSON resource packs require safe relative directories")
    if Path(value).is_absolute() or any(p in ("", ".", "..") for p in value.split("/")):
        raise ValueError("JSON resource packs cannot escape the app directory")
    if value.split("/")[0] in RESERVED:
        raise ValueError("JSON resource packs cannot overwrite package infrastructure")
    return value


def pack_resources(files, groups, work):
    if not isinstance(groups, dict) or len(groups) > 4:
        raise ValueError("jsonResourcePacks must map at most four output directories to source directories")
    result = dict(files)
    claimed = set()
    for output, directories in groups.items():
        safe_directory(output)
        if not isinstance(directories, list) or not 1 <= len(directories) <= 16:
            raise ValueError("JSON resource packs need source directories")
        for directory in directories:
            safe_directory(directory)
        if any(p.as_posix() == output or p.as_posix().startswith(output + "/") for p in files):
            raise ValueError("JSON resource pack output overlaps an existing resource")
        selected = sorted(p for p in files if p.suffix == ".json" and
                          any(p.as_posix().startswith(d + "/") for d in directories))
        if not selected or claimed.intersection(selected):
            raise ValueError("JSON resource pack has no files or overlaps another pack")
        claimed.update(selected)
        index, batch = {}, {}
        batch_bytes, number = 2, 0

        def write(relative, data):
            target = work / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            if not target.exists() or target.read_bytes() != data:
                target.write_bytes(data)
            result[Path(relative)] = target

        def flush():
            nonlocal batch, batch_bytes, number
            if not batch:
                return
            name = f"pack-{number:04d}.json"
            data = json.dumps(batch, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            write(output + "/" + name, data)
            for path in batch:
                index[path] = name
            number += 1
            batch, batch_bytes = {}, 2

        for path in selected:
            raw = files[path].read_bytes()
            text = raw.decode("utf-8")
            json.loads(text)  # Refuse malformed source data before an expensive build.
            key = path.as_posix()
            entry = json.dumps(key, ensure_ascii=False) + ":" + json.dumps(text, ensure_ascii=False)
            size = len(entry.encode("utf-8")) + (1 if batch else 0)
            if size > CHUNK_BYTES - 2:
                raise ValueError(f"JSON resource exceeds the pack budget: {path}")
            if batch and batch_bytes + size > CHUNK_BYTES:
                flush()
            batch[key] = text
            batch_bytes += size
            del result[path]
        flush()
        write(output + "/index.json", json.dumps({"format": 1, "files": index},
              ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        print(f"JSON resources: {len(selected)} files -> {number} packs + index in {output}", flush=True)
    return result
