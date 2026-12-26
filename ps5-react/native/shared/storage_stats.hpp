// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

namespace storage {
// Convert before multiplying: block counts can exceed integer byte ranges.
// Negative available blocks represent exhausted user space, not negative bytes.
inline bool disk_bytes(std::uint64_t block_size, std::uint64_t blocks,
                       std::int64_t available, double& total, double& free) {
  if (!block_size) return false;
  const auto usable = available > 0 ? static_cast<std::uint64_t>(available) : 0;
  total = static_cast<double>(block_size) * static_cast<double>(blocks);
  free = static_cast<double>(block_size) * static_cast<double>(usable < blocks ? usable : blocks);
  return true;
}

// Several accessible paths can describe the same mount. Different mount paths
// remain distinct even when backed by the same device (for example nullfs).
template <typename Entry>
inline void append_unique(Entry* entries, int capacity, int& count, const Entry& entry) {
  for (int i = 0; i < count; ++i)
    if (!std::strcmp(entries[i].path, entry.path) &&
        !std::strcmp(entries[i].device, entry.device) &&
        !std::strcmp(entries[i].type, entry.type)) return;
  if (count < capacity) entries[count++] = entry;
}

// A title without the console's filesystem access is refused statfs on every path (EPERM), so no
// record names a mount. A mount point still shows to stat: a folder on another device than the
// folder holding it. Each path so placed is listed with its path alone; device and type stay
// empty, since only statfs knows them. device_of(path, device) gives a folder's device number and
// answers false for anything else. A folder on its parent's device (an empty USB slot) is skipped.
template <typename Entry, typename DeviceOf>
inline void append_mount_points(Entry* entries, int capacity, int& count, const char* const* paths,
                                std::size_t path_count, DeviceOf device_of) {
  for (std::size_t i = 0; i < path_count; ++i) {
    const char* path = paths[i];
    const char* slash = std::strrchr(path, '/');
    if (!slash || !slash[1]) continue;
    char parent[sizeof(Entry::path)];
    const std::size_t length = slash == path ? 1 : static_cast<std::size_t>(slash - path);
    if (length >= sizeof parent || std::strlen(path) >= sizeof(Entry::path)) continue;
    std::memcpy(parent, path, length);
    parent[length] = '\0';
    std::uint64_t own = 0, above = 0;
    if (!device_of(path, own) || !device_of(parent, above) || own == above) continue;
    Entry entry{};
    std::snprintf(entry.path, sizeof entry.path, "%s", path);
    append_unique(entries, capacity, count, entry);
  }
}
} // namespace storage
