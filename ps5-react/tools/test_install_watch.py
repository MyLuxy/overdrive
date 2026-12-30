#!/usr/bin/env python3
"""When a package install counts as ended, in the payload's own code (native/ps5/payloads/install_watch.h)."""
from pathlib import Path
import subprocess
import tempfile
ROOT = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix="install-watch-test-") as directory:
    executable = Path(directory) / "install-watch-test"
    subprocess.run(["cc", "-std=gnu11", "-Wall", "-Wextra", "-Werror", "-I", str(ROOT / "native/ps5/payloads"),
        str(ROOT / "tools/tests/install_watch_test.c"), "-o", str(executable)], check=True)
    subprocess.run([str(executable)], check=True, timeout=15)
