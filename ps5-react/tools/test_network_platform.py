# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""The console's network start (native/ps5/network_platform.cpp) on the host: which certificate store
curl gets with and without console filesystem elevation, and the errors when there is none.

  python3 tools/test_network_platform.py
"""
import json
import shutil
import tempfile
from pathlib import Path

from common import ROOT, run

SCENARIOS = ["elevated-merges", "elevated-without-system-store", "sandboxed-bundle", "sandboxed-without-bundle",
             "sandboxed-bundle-not-pem", "elevated-without-any-store", "sandboxed-pool-fails"]


def main():
    build = ROOT / ".build/network-platform-test"
    shutil.rmtree(build, ignore_errors=True)
    headers = build / "headers"
    (headers / "platform/ps5").mkdir(parents=True)
    (headers / "app_config.hpp").write_text("#pragma once\n#define PS5_REACT_NETWORKING 1\n")
    (headers / "platform/ps5/system.hpp").write_text(
        "#pragma once\n#include <cstdio>\n#include <string>\nextern std::string logged;\n"
        "namespace hui::sys { template<class... T> void log(const char* format, T... values) {\n"
        "  char line[512]; std::snprintf(line, sizeof line, format, values...); logged += line; logged += '\\n'; } }\n")
    with tempfile.TemporaryDirectory() as root:
        executable = build / "test-network-platform"
        run(["clang++", "-std=c++20", "-Wall", "-Wextra", "-Werror", "-Wno-format-security", "-Wno-format-nonliteral",
             "-I", headers, "-I", ROOT / "native/shared", "-I", ROOT / "native/ps5",
             f"-DTEST_ROOT={json.dumps(root)}", f"-DPS5_REACT_SYSTEM_CA_STORE={json.dumps(root + '/CA_LIST.cer')}",
             ROOT / "tools/test_network_platform.cpp", "-o", executable])
        for scenario in SCENARIOS:
            run([executable, scenario])
    print(f"PASS: network start, {len(SCENARIOS)} cases (merged store, the app's bundle alone without elevation, old errors)")


if __name__ == "__main__":
    main()
