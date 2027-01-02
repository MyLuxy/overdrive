#!/usr/bin/env python3
# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""Writes the page_worker scripts as C++ string literals, for native code to include."""
import re
import sys
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1] / "native/page_worker"
# What each include is made of, as the body of one function.
SCRIPTS = {
    "worker_scope.inc": ("(function (native, environment) {'use strict';\n", ("clone.js", "worker.js"), "})"),
    "page_script.inc": ("(function (token, when) {'use strict';\n", ("clone.js", "page.js"), "})"),
}


def embed(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name, (head, parts, tail) in SCRIPTS.items():
        # The licence header and the comments of a file's own line are for its readers.
        body = "".join(re.sub(r"(?m)^\s*//.*\n", "", (SOURCE / part).read_text("utf-8")) for part in parts)
        text = head + body + tail
        assert ')script"' not in text
        # Compilers limit one literal's length: adjacent ones are joined.
        pieces = [text[i:i + 12000] for i in range(0, len(text), 12000)]
        out = "\n".join(f'R"script({piece})script"' for piece in pieces) + "\n"
        target = folder / name
        if not target.exists() or target.read_text("utf-8") != out:
            target.write_text(out, "utf-8", newline="\n")


if __name__ == "__main__":
    embed(Path(sys.argv[1]))
