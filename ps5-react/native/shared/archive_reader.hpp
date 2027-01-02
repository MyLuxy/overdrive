// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace archive_reader {
struct Entry {
  std::string name;
  std::uint64_t size = 0;
};

bool inspect(const std::string& archive_path, Entry& out, std::string& error);
bool inspect(const std::string& archive_path, const std::string& entry_name,
             Entry& out, std::string& error);
bool read_range(const std::string& archive_path, const std::string& entry_name,
                std::uint64_t offset, std::size_t length,
                std::vector<unsigned char>& out, std::string& error);
}
