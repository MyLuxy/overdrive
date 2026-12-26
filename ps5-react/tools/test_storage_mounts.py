# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""storage::append_mount_points on the host: drives found by stat when every statfs is refused.

  python3 tools/test_storage_mounts.py
"""
import shutil

from common import ROOT, run

HARNESS = r"""
#include "storage_stats.hpp"
#include <sys/stat.h>
#include <cstdio>
#include <cstring>
#include <iterator>
struct Entry { char device[128] = ""; char path[128] = ""; char type[16] = ""; };
// A console as a title without filesystem access sees it: / and /mnt on one device, /data and a
// USB drive on their own, an empty USB slot a plain folder of /mnt, and no ext1 at all.
static bool console_device(const char* path, std::uint64_t& device) {
    static const struct { const char* path; std::uint64_t device; } known[] = {
        {"/", 1}, {"/mnt", 2}, {"/data", 3}, {"/mnt/usb0", 4}, {"/mnt/usb1", 2}, {"/mnt/ext0", 5}};
    for (const auto& item : known)
        if (!std::strcmp(item.path, path)) { device = item.device; return true; }
    return false;
}
static bool host_device(const char* path, std::uint64_t& device) {
    struct stat info{};
    if (stat(path, &info) != 0 || !S_ISDIR(info.st_mode)) return false;
    device = static_cast<std::uint64_t>(info.st_dev);
    return true;
}
static int failures;
#define CHECK(c) do { if (!(c)) { std::printf("FAIL line %d: %s\n", __LINE__, #c); ++failures; } } while (0)
int main() {
    static const char* const drives[] = {"/data", "/mnt/ext0", "/mnt/ext1", "/mnt/usb0", "/mnt/usb1", "/mnt/usb2"};
    Entry entries[8];
    int count = 0;
    storage::append_mount_points(entries, 8, count, drives, std::size(drives), console_device);
    CHECK(count == 3);
    CHECK(!std::strcmp(entries[0].path, "/data") && !*entries[0].device && !*entries[0].type);
    CHECK(!std::strcmp(entries[1].path, "/mnt/ext0"));
    CHECK(!std::strcmp(entries[2].path, "/mnt/usb0"));   /* usb1 shares /mnt's device: an empty slot */
    storage::append_mount_points(entries, 8, count, drives, std::size(drives), console_device);
    CHECK(count == 3);                                    /* asked twice, listed once */
    Entry two[2];
    int full = 0;
    storage::append_mount_points(two, 2, full, drives, std::size(drives), console_device);
    CHECK(full == 2);                                     /* stops at capacity */
    static const char* const odd[] = {"/", "relative", "/trailing/", ""};
    int none = 0;
    storage::append_mount_points(entries, 8, none, odd, std::size(odd), console_device);
    CHECK(none == 0);                                     /* no parent folder: nothing to compare */
    // The host's own stat: /dev is devfs, /usr shares its parent's device, /nonexistent is no folder.
    static const char* const host[] = {"/dev", "/usr", "/nonexistent-ps5-react"};
    int found = 0;
    storage::append_mount_points(entries, 8, found, host, std::size(host), host_device);
    CHECK(found == 1 && !std::strcmp(entries[0].path, "/dev"));
    return failures != 0;
}
"""


def main():
    build = ROOT / ".build/storage-mounts-test"
    shutil.rmtree(build, ignore_errors=True)
    build.mkdir(parents=True)
    harness = build / "harness.cpp"
    harness.write_text(HARNESS)
    executable = build / "test-storage-mounts"
    run(["clang++", "-std=c++20", "-Wall", "-Wextra", "-Werror", "-I", ROOT / "native/shared", harness, "-o", executable])
    run([executable])
    print("PASS: drives found by stat when statfs is refused; empty slots, missing paths and capacity respected")


if __name__ == "__main__":
    main()
