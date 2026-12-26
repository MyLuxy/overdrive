# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""Checks that each program the build sends to the payload loader starts on every firmware listed for the SDK.

The SDK's start code compares the console's firmware with each version it knows and returns before main() on any
other, without a word. The app itself is a title and starts through the console's own loader; its helpers (lapy, the
PKG installer and server, the RAR unpacker, the relauncher, the browser capture) and the background service are
payloads. Built with an SDK that stops at 13.60, none of them starts on 14.x.

  python3 tools/helper_firmware.py <elf or folder>...     the check alone
"""
import struct
import sys
from pathlib import Path

from common import LOCK

FIRMWARE = LOCK["sdk"]["firmware"]


def missing(data):
    """The firmware versions (dependencies.lock.json, sdk) a helper's start code never compares with."""
    table, size, count = struct.unpack_from("<Q", data, 32)[0], *struct.unpack_from("<HH", data, 54)
    code = []
    for i in range(count):
        kind, flags, start = struct.unpack_from("<IIQ", data, table + i * size)
        if kind == 1 and flags & 1:
            code.append(data[start:start + struct.unpack_from("<Q", data, table + i * size + 32)[0]])

    def compared(part, value):   # cmp eax, value (3d) or cmp r32, value (81 /7)
        wanted, at = struct.pack("<I", value), -1
        while (at := part.find(wanted, at + 1)) >= 0:
            if (at >= 1 and part[at - 1] == 0x3d) or (at >= 2 and part[at - 2] == 0x81 and part[at - 1] >> 3 == 0x1f):
                return True
        return False

    def number(name):   # "14.23" -> 0x14230000, the kernel's own form
        major, minor = name.split(".")
        return int(major, 16) << 24 | int(minor, 16) << 16
    return [name for name in FIRMWARE if not any(compared(part, number(name)) for part in code)]


def check(paths):
    """Stops the build when a helper under `paths` doesn't start on every listed firmware."""
    files = [file for path in map(Path, paths) for file in (sorted(path.rglob("*.elf")) if path.is_dir() else [path])]
    late = {file.name: lacks for file in files if (lacks := missing(file.read_bytes()))}
    if not files or late:
        raise RuntimeError("Helpers that quit before main(): " + ("; ".join(
            f"{name} on {', '.join(lacks)}" for name, lacks in late.items()) or "no helper found"))
    print(f"Helpers start on {FIRMWARE[0]} to {FIRMWARE[-1]}: {', '.join(file.name for file in files)}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    check(sys.argv[1:])
