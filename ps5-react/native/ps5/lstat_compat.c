// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
// A 14.23 console answers EPERM to lstat() from a title without filesystem elevation, for every path: one the
// app just made and one that isn't there. Each download stopped before its first request ("inspect destination:
// Operation not permitted"), fs.remove refused the app's own files, and archives.cpp's checks on each entry it
// writes would have refused every extraction.
// The same file is still reachable by its path: an open() that won't follow a last-part link, then fstat(),
// answers what lstat would (a missing file stays ENOENT, a symbolic link still reads as one). Only an EPERM
// takes that way; every other answer, and every success, is lstat's own. Linked with --wrap=lstat
// (tools/build_ps5.py); tools/test_lstat_compat.py checks it on the host against a stand-in that refuses as the
// console does.
// Paths only, never an *at call (openat, fstatat): a title's libkernel has none of them, only libkernel_sys,
// so each one is a call to address 0 (archives.cpp says the same). The first build of this file opened with
// openat() and the app died at its first download on 14.23 (SIGSEGV, rip 0).
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

int __real_lstat(const char* path, struct stat* st);
int sceKernelDebugOutText(int channel, const char* text);

static volatile int told;

static void say(const char* answer) {
    if (told) return;
    told = 1;
    char line[200];
    snprintf(line, sizeof line, "[PS5-REACT] lstat: refused with EPERM; answered by path instead (%s)\n", answer);
    sceKernelDebugOutText(0, line);
}

// The file at `path`, looked at by opening it. A symbolic link as the last part is reported as a link, never
// followed: lstat's answer.
static int by_path(const char* path, struct stat* st) {
    const int fd = open(path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW);
    if (fd >= 0) {
        const int result = fstat(fd, st);
        const int error = errno;
        close(fd);
        if (result == 0) say(S_ISDIR(st->st_mode) ? "a folder" : "a file");
        errno = error;
        return result;
    }
    const int error = errno;
    if (error == ENOENT || error == ENOTDIR || error == ENAMETOOLONG) {
        say("not there");
        errno = error;
        return -1;
    }
    // O_NOFOLLOW meeting a link: FreeBSD says EMLINK, POSIX ELOOP. The caller learns it's a link, nothing more.
    if (error == EMLINK || error == ELOOP) {
        memset(st, 0, sizeof *st);
        st->st_mode = S_IFLNK | 0777;
        st->st_nlink = 1;
        say("a link");
        return 0;
    }
    // There but not openable for reading (no read permission, a socket): stat names the same file, and with the
    // link case above ruled out it is the file itself. stat() answers titles on 14.23 (host_platform.cpp
    // finds the drives with it).
    if (stat(path, st) == 0) {
        say("stat");
        return 0;
    }
    errno = (errno == ENOENT || errno == ENOTDIR) ? errno : EPERM;
    return -1;
}

int __wrap_lstat(const char* path, struct stat* st) {
    const int result = __real_lstat(path, st);
    if (result == 0 || errno != EPERM || !path || !st) return result;
    return by_path(path, st);
}
