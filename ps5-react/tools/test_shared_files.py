# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""native/shared/shared_files.hpp on the host, under a umask that takes every group and other bit off: what the
app makes is open to every user anyway (a 14.23 console refused a payload a file in a 0755 folder the app made),
and what was there keeps its bits. Also checks fs.writeFile, fs.mkdir and the downloads' partial file make
theirs through it.

  python3 tools/test_shared_files.py
"""
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from common import ROOT

HARNESS = r"""
#include "shared_files.hpp"
#include <cstdio>
#include <cstring>
#include <string>
#include <unistd.h>
static int failed;
static void expect(const char* name, bool ok) { std::printf("%s %s\n", ok ? "ok  " : "FAIL", name); failed += !ok; }
static unsigned bits(const std::string& path) { struct stat st; return stat(path.c_str(), &st) ? 0xffff : st.st_mode & 07777; }
int main(int, char** argv) {
  const std::string top = argv[1];
  umask(077);
  expect("a new folder is 0777 whatever the umask", shared_files::make_folder((top + "/new").c_str()) && bits(top + "/new") == 0777);
  mkdir((top + "/mine").c_str(), 0700);
  errno = 0;
  expect("an existing folder: EEXIST, its bits kept", !shared_files::make_folder((top + "/mine").c_str()) && errno == EEXIST && bits(top + "/mine") == 0700);
  int fd = shared_files::open_file((top + "/new.txt").c_str(), O_WRONLY | O_TRUNC);
  expect("a new file is 0666 whatever the umask", fd >= 0 && write(fd, "one", 3) == 3 && bits(top + "/new.txt") == 0666);
  close(fd);
  fd = open((top + "/private.txt").c_str(), O_WRONLY | O_CREAT, 0600);
  close(fd);
  fd = shared_files::open_file((top + "/private.txt").c_str(), O_WRONLY | O_APPEND);
  expect("an existing file is opened as it is, bits kept", fd >= 0 && write(fd, "two", 3) == 3 && bits(top + "/private.txt") == 0600);
  close(fd);
  fd = shared_files::open_file((top + "/new.txt").c_str(), O_WRONLY | O_TRUNC);
  struct stat st;
  expect("O_TRUNC still truncates an existing file", fd >= 0 && fstat(fd, &st) == 0 && st.st_size == 0);
  close(fd);
  fd = shared_files::open_file((top + "/part").c_str(), O_RDWR | O_EXCL | O_NOFOLLOW);
  expect("O_EXCL: a new file is made open", fd >= 0 && bits(top + "/part") == 0666);
  close(fd);
  errno = 0;
  expect("O_EXCL: an existing file is EEXIST", shared_files::open_file((top + "/part").c_str(), O_RDWR | O_EXCL) < 0 && errno == EEXIST);
  // What the app's other user made: its folder and file are opened and the call goes through (SHARED_FILES_ANYWHERE);
  // outside the console's data drives nothing is touched and the refusal stands.
#ifdef SHARED_FILES_ANYWHERE
  const bool repairs = true;
#else
  const bool repairs = false;
#endif
  mkdir((top + "/locked").c_str(), 0700);
  close(open((top + "/locked/old.resume").c_str(), O_WRONLY | O_CREAT, 0600));
  chmod((top + "/locked/old.resume").c_str(), 0);
  chmod((top + "/locked").c_str(), 0500);
  fd = shared_files::open_file((top + "/locked/new.part").c_str(), O_RDWR | O_EXCL | O_NOFOLLOW);
  expect("a create in a folder that refuses it", (fd >= 0) == repairs && bits(top + "/locked") == (repairs ? 0777u : 0500u));
  close(fd);
  chmod((top + "/locked").c_str(), 0500);
  expect("a folder made in a folder that refuses it", shared_files::make_folder((top + "/locked/inner").c_str()) == repairs);
  fd = shared_files::open_existing((top + "/locked/old.resume").c_str(), O_RDONLY | O_NOFOLLOW);
  expect("a private file read", (fd >= 0) == repairs && bits(top + "/locked/old.resume") == (repairs ? 0666u : 0u));
  close(fd);
  errno = 0;
  expect("a missing file stays ENOENT", shared_files::open_existing((top + "/none").c_str(), O_RDONLY) < 0 && errno == ENOENT);
  chmod((top + "/locked").c_str(), 0700);
  return failed != 0;
}
"""


def main():
    failed = 0
    with tempfile.TemporaryDirectory() as temporary:
        work = Path(temporary)
        (work / "harness.cpp").write_text(HARNESS)
        compiler = shutil.which("c++") or shutil.which("clang++")
        for folder, flags in (("system", ["-DSHARED_FILES_TEST"]), ("data", ["-DSHARED_FILES_TEST", "-DSHARED_FILES_ANYWHERE"])):
            subprocess.run([compiler, "-std=c++17", "-Wall", "-Werror", *flags, f"-I{ROOT / 'native/shared'}",
                            str(work / "harness.cpp"), "-o", str(work / "harness")], check=True)
            (work / folder).mkdir()
            result = subprocess.run([str(work / "harness"), str(work / folder)], capture_output=True, text=True)
            print(f"-- {folder} path\n{result.stdout}", end="")
            failed += result.returncode != 0

    # The app's own creates go through it: no literal mode left in fs.writeFile / fs.mkdir, the partial is made by it.
    host_api = (ROOT / "native/shared/host_api.cpp").read_text()
    network = (ROOT / "native/shared/network.cpp").read_text()
    checks = {
        "fs.writeFile and fs.mkdir make nothing with a mode of their own": not re.search(r"\bmkdir\([^)]*0[0-7]{3}|O_CREAT[^;]*0[0-7]{3}", host_api),
        "fs.writeFile opens through shared_files": "shared_files::open_file(path.real()" in host_api,
        "a download's partial is made through shared_files": "job.fd = shared_files::open_file(partial.c_str()" in network,
    }
    for name, ok in checks.items():
        print(f"{'ok  ' if ok else 'FAIL'} {name}")
        failed += not ok
    print("shared files: " + ("FAIL" if failed else "PASS"))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
