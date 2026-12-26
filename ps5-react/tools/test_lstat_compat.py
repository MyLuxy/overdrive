# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""native/ps5/lstat_compat.c on the host, against a stand-in lstat that refuses every path with EPERM, as a
14.23 console does for a title without filesystem elevation; also checks the answers match the real lstat.
The calls only libkernel_sys has (openat, fstatat, fchdir...) are traps here, as they are a call to address 0 in
a title: the first build used openat() and the app died at its first download on 14.23. The object's imports are
checked for them too.

  python3 tools/test_lstat_compat.py
"""
import shutil
import subprocess

from common import ROOT, run

# What a title's libkernel lacks (libkernel_sys only); tools/build_ps5.py checks every object against the SDK's stubs.
KERNEL_SYS_ONLY = {"openat", "fstatat", "fchdir", "pathconf", "mkdirat", "unlinkat", "renameat", "readlinkat",
                   "linkat", "symlinkat", "faccessat", "fchmodat", "fchownat", "utimensat", "mkfifoat", "mknodat",
                   "fstatfs", "statfs", "getfsstat"}

HARNESS = r"""
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
#include <stdlib.h>
int __wrap_lstat(const char* path, struct stat* st);
static int refuse, real_calls, lines;
int __real_lstat(const char* path, struct stat* st) {          /* the console: EPERM for every path */
    ++real_calls;
    if (refuse) { errno = EPERM; return -1; }
    return lstat(path, st);
}
/* A title has none of these: each is a call to address 0 (SIGSEGV, rip 0) on the console. */
static void address_zero(const char* call) { printf("FAIL: %s() called: address 0 in a title\n", call); abort(); }
int openat(int d, const char* p, int f, ...) { (void)d; (void)p; (void)f; address_zero("openat"); return -1; }
int fstatat(int d, const char* p, struct stat* s, int f) { (void)d; (void)p; (void)s; (void)f; address_zero("fstatat"); return -1; }
int fchdir(int d) { (void)d; address_zero("fchdir"); return -1; }
int sceKernelDebugOutText(int channel, const char* text) { (void)channel; ++lines; fputs(text, stdout); return 0; }
static int failures;
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s (errno %d)\n", __LINE__, #c, errno); ++failures; } } while (0)
static int same(const char* path) {                             /* the wrapper's answer under refusal = lstat's own */
    struct stat want, got;
    refuse = 0; if (lstat(path, &want)) return 0;
    refuse = 1; if (__wrap_lstat(path, &got)) return 0;
    if ((want.st_mode & S_IFMT) != (got.st_mode & S_IFMT)) return 0;
    if (S_ISLNK(want.st_mode)) return 1;                        /* a link: only that it is one */
    return want.st_size == got.st_size && want.st_dev == got.st_dev && want.st_ino == got.st_ino;
}
int main(int argc, char** argv) {
    if (argc != 2 || chdir(argv[1])) return 2;
    FILE* f = fopen("file.bin", "wb"); fputs("fourteen point", f); fclose(f);
    mkdir("folder", 0755);
    symlink("file.bin", "link");
    symlink("nowhere", "dangling");
    f = fopen("locked", "wb"); fputs("x", f); fclose(f); chmod("locked", 0);
    struct stat st;
    /* not refused: lstat's own answer, the stand-in called once */
    real_calls = 0; refuse = 0;
    CHECK(__wrap_lstat("file.bin", &st) == 0 && st.st_size == 14 && real_calls == 1 && lines == 0);
    errno = 0; CHECK(__wrap_lstat("missing", &st) == -1 && errno == ENOENT && lines == 0);
    /* refused everywhere, as on the console */
    CHECK(same("file.bin"));
    CHECK(same("folder"));
    CHECK(same("link"));                                         /* a link, not its target */
    CHECK(same("dangling"));
    CHECK(same("locked"));                                       /* no read permission: stat's answer */
    CHECK(lines == 1);                                           /* said once */
    refuse = 1;
    errno = 0; CHECK(__wrap_lstat("missing", &st) == -1 && errno == ENOENT);       /* the download's case */
    errno = 0; CHECK(__wrap_lstat("missing/deeper", &st) == -1 && errno == ENOENT);
    errno = 0; CHECK(__wrap_lstat("file.bin/below", &st) == -1 && errno == ENOTDIR);
    CHECK(__wrap_lstat("link", &st) == 0 && S_ISLNK(st.st_mode));
    /* an absolute path, as the downloads give it */
    char here[1024], full[1100];
    CHECK(getcwd(here, sizeof here) != NULL);
    snprintf(full, sizeof full, "%s/file.bin", here);
    CHECK(__wrap_lstat(full, &st) == 0 && S_ISREG(st.st_mode) && st.st_size == 14);
    snprintf(full, sizeof full, "%s/uevr.zip", here);
    errno = 0; CHECK(__wrap_lstat(full, &st) == -1 && errno == ENOENT);
    /* other errors pass through untouched */
    refuse = 0; errno = 0; CHECK(__wrap_lstat("missing", &st) == -1 && errno == ENOENT);
    chmod("locked", 0600);
    return failures != 0;
}
"""


def main():
    build = ROOT / ".build/lstat-compat-test"
    shutil.rmtree(build, ignore_errors=True)
    (build / "files").mkdir(parents=True)
    harness = build / "harness.c"
    harness.write_text(HARNESS)
    executable = build / "test-lstat-compat"
    compat = build / "lstat_compat.o"
    run(["clang", "-std=c11", "-Wall", "-Wextra", "-Werror", "-c", ROOT / "native/ps5/lstat_compat.c", "-o", compat])
    imports = {line.split()[-1].removeprefix("_") for line in
               subprocess.run(["nm", "-u", compat], capture_output=True, text=True, check=True).stdout.splitlines()
               if line.strip()}
    if imports & KERNEL_SYS_ONLY:
        raise SystemExit(f"FAIL: lstat_compat.c calls {sorted(imports & KERNEL_SYS_ONLY)}: address 0 in a title")
    run(["clang", "-std=c11", "-Wall", "-Wextra", "-Werror", compat, harness, "-o", executable])
    run([executable, build / "files"])
    print("PASS: lstat refused with EPERM answered by path (files, folders, links, missing, unreadable, absolute); "
          "other answers unchanged; no call a title lacks")


if __name__ == "__main__":
    main()
