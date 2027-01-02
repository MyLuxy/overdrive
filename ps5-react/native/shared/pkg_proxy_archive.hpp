// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include <cstdint>
#include <string>
#include "pkg_proxy.hpp"

namespace pkg_proxy {
struct ArchiveSource {
  std::string archive_path;
  std::string entry_name;
  std::uint64_t total = 0;
};
struct ArchiveRequest {
  ArchiveSource source;
  std::string file;
  std::string token;
  std::uint16_t port = 0;
};

// Registers a validated archive entry for HTTP range delivery only. The caller
// must explicitly hand the returned URL to an installer.
bool serve_archive(const ArchiveRequest& request, Served& out, std::string& error);
bool validate_archive_source(const ArchiveSource& source, std::string& error);
}
