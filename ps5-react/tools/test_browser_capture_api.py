#!/usr/bin/env python3
"""Check browser capture argument validation with the desktop test's QuickJS."""
from pathlib import Path
import os
import shlex
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
quickjs = ROOT / ".deps/quickjsSource"
library = ROOT / ".build/starter/desktop/_deps/quickjs-build/libqjs.a"
if not library.is_file():
    raise SystemExit("Browser capture API test needs the desktop starter test's libqjs.a.")
with tempfile.TemporaryDirectory(prefix="browser-capture-api-test-") as directory:
    executable = Path(directory) / "api-test"
    subprocess.run([*shlex.split(os.environ.get("CXX", "c++")), "-std=c++20",
        "-Wall", "-Wextra", "-Werror", "-pthread", "-I", str(ROOT / "native/shared"),
        "-I", str(quickjs), str(ROOT / "tools/tests/browser_capture_api_test.cpp"),
        str(ROOT / "native/shared/browser_capture_api.cpp"), str(library), "-lm",
        *(["-ldl"] if sys.platform == "linux" else []), "-o", str(executable)], check=True)
    subprocess.run([str(executable)], check=True, timeout=15)
