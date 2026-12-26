// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
// curl 8.18 marks every socket close-on-exec with fcntl(F_SETFD, FD_CLOEXEC) and drops the connection
// when that fails (lib/cf-socket.c socket_open). A 14.23 console answers EINVAL to it on a title's
// sockets, so every request and every picture failed before a packet went out (curl's error buffer:
// "fcntl set CLOEXEC: Invalid argument"). A title never execs another program, so close-on-exec does
// nothing here: that refusal counts as done. Every other call reaches the real fcntl unchanged.
// Linked with --wrap=fcntl (tools/build_ps5.py); tools/test_fcntl_compat.py checks it on the host.
#include <errno.h>
#include <fcntl.h>
#include <stdarg.h>
#include <stdint.h>

int __real_fcntl(int fd, int command, ...);
int sceKernelDebugOutText(int channel, const char* text);

static volatile int told;

int __wrap_fcntl(int fd, int command, ...) {
    va_list arguments;
    va_start(arguments, command);
    // Every command's third argument fits a register: an int, a pointer or nothing (then unused).
    const intptr_t argument = va_arg(arguments, intptr_t);
    va_end(arguments);
    const int saved = errno;
    const int result = __real_fcntl(fd, command, argument);
    if (result < 0 && errno == EINVAL && command == F_SETFD && (argument & ~(intptr_t)FD_CLOEXEC) == 0) {
        if (!told) {
            told = 1;
            sceKernelDebugOutText(0, "[PS5-REACT] fcntl: F_SETFD refused with EINVAL; close-on-exec taken as set\n");
        }
        errno = saved;
        return 0;
    }
    return result;
}
