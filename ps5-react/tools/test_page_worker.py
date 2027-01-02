#!/usr/bin/env python3
# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The page's WebAssembly workers and the app's bridge to them, built for this machine. Needs clang and QuickJS."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import shlex, shutil, subprocess, sys, tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "tools"))
from common import dependency
import embed_text

# The engine passes from one operation to the next with clang's musttail.
CXX, CC = os.environ.get("CLANGXX", "clang++"), os.environ.get("CLANG", "clang")
HOST = shlex.split(os.environ.get("CXX", "c++"))
if not shutil.which(CXX):
    sys.exit("test_page_worker.py needs clang++")

quickjs = dependency("quickjsSource")
with tempfile.TemporaryDirectory() as folder:
    build = Path(folder)
    embed_text.embed(build)
    (build / "app_config.hpp").write_text("#define PS5_REACT_WEB_BROWSER 1\n")
    cxx = ["-std=c++20", "-Wall", "-Wextra", "-Werror", "-Wno-missing-field-initializers", "-Wno-unused-parameter", "-Wno-cast-function-type",
           "-I", build, "-isystem", quickjs, "-I", root / "native/ps5", "-I", root / "native/shared", "-c"]
    checked = [*HOST, *cxx, "-O1", "-g", "-fsanitize=address,undefined", "-fno-sanitize-recover=undefined"]
    jobs = {f"{name}.o": [CXX, *cxx, "-O1", root / f"native/page_worker/{name}.cpp"] for name in ("wasm_run", "wasm_compile", "wasm_native", "wasm_js", "worker", "page_worker")}  # The slowest first.
    jobs |= {f"{name}.o": [CC, "-D_GNU_SOURCE", "-DQUICKJS_NG_BUILD", "-O1", "-w", "-c", quickjs / f"{name}.c"] for name in ("quickjs", "dtoa", "libregexp", "libunicode")}
    jobs |= {"bridge.o": [*checked, root / "native/ps5/page_workers.cpp"], "test.o": [*checked, root / "tools/tests/page_worker_test.cpp"]}
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda job: subprocess.run([*job[1], "-o", build / job[0]], check=True), jobs.items()))
    subprocess.run([CXX, *(build / name for name in jobs if name not in ("bridge.o", "test.o")), "-lm", "-lpthread", "-o", build / "page-worker"], check=True)
    subprocess.run([*HOST, "-fsanitize=address,undefined", build / "bridge.o", build / "test.o", "-lpthread", "-o", build / "test"], check=True)
    subprocess.run([build / "test", build / "page-worker", root / "tools/tests/page_worker_test.js"], check=True, timeout=120)
