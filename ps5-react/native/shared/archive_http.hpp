// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include <cstdint>
#include <string>

namespace archive_http {
bool respond(int fd, const std::string& archive_path, const std::string& entry_name,
             std::uint64_t total, const std::string& method,
             bool has_range, std::uint64_t first, std::uint64_t last,
             std::string& error, std::uint64_t* body_bytes = nullptr);
}
