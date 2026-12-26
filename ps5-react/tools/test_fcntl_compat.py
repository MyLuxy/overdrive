# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""native/ps5/fcntl_compat.c on the host, against a stand-in fcntl that answers as a 14.23 console does.

  python3 tools/test_fcntl_compat.py
"""
import shutil

from common import ROOT, run

HARNESS = r"""
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
int __wrap_fcntl(int fd, int command, ...);
static int refuse_setfd, calls, lines; static intptr_t last;
int __real_fcntl(int fd, int command, ...) {   /* the console: EINVAL to F_SETFD when refusing */
    __builtin_va_list a; __builtin_va_start(a, command); last = __builtin_va_arg(a, intptr_t); __builtin_va_end(a);
    ++calls;
    if (fd < 0) { errno = EBADF; return -1; }
    if (command == F_SETFD && refuse_setfd) { errno = EINVAL; return -1; }
    if (command == F_GETFL) return O_NONBLOCK | O_RDWR;
    return 0;
}
int sceKernelDebugOutText(int channel, const char* text) { (void)channel; ++lines; fputs(text, stdout); return 0; }
static int failures;
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); ++failures; } } while (0)
int main(void) {
    errno = 0; CHECK(__wrap_fcntl(5, F_SETFD, FD_CLOEXEC) == 0 && calls == 1 && last == FD_CLOEXEC);
    refuse_setfd = 1;
    errno = 42; CHECK(__wrap_fcntl(5, F_SETFD, FD_CLOEXEC) == 0 && errno == 42);   /* refused: taken as set, errno kept */
    CHECK(__wrap_fcntl(6, F_SETFD, FD_CLOEXEC) == 0 && lines == 1);                 /* said once */
    CHECK(__wrap_fcntl(5, F_SETFD, 0) == 0);                                         /* clearing it: also no effect */
    CHECK(__wrap_fcntl(5, F_SETFD, 0x40) == -1 && errno == EINVAL);                  /* an unknown flag stays refused */
    CHECK(__wrap_fcntl(-1, F_SETFD, FD_CLOEXEC) == -1 && errno == EBADF);            /* a bad descriptor stays an error */
    CHECK(__wrap_fcntl(5, F_GETFL) == (O_NONBLOCK | O_RDWR));                        /* other commands pass through */
    CHECK(__wrap_fcntl(5, F_SETFL, O_NONBLOCK) == 0 && last == O_NONBLOCK);
    return failures != 0;
}
"""


def main():
    build = ROOT / ".build/fcntl-compat-test"
    shutil.rmtree(build, ignore_errors=True)
    build.mkdir(parents=True)
    harness = build / "harness.c"
    harness.write_text(HARNESS)
    executable = build / "test-fcntl-compat"
    run(["clang", "-std=c11", "-Wall", "-Wextra", "-Werror", ROOT / "native/ps5/fcntl_compat.c", harness, "-o", executable])
    run([executable])
    print("PASS: fcntl F_SETFD close-on-exec refusal taken as set; other calls and errors unchanged")


if __name__ == "__main__":
    main()
