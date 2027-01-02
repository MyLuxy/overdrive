// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "archive_reader.hpp"
#include <archive.h>
#include <archive_entry.h>
#include <algorithm>
#include <array>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

namespace archive_reader {
namespace {
constexpr std::size_t kChunk = 65536;
constexpr std::size_t kMaxRange = 65536;

struct Reader {
  archive* ptr = archive_read_new();
  int fd = -1;
  ~Reader() {
    if (ptr) archive_read_free(ptr);
    if (fd >= 0) close(fd);
  }
  Reader(const Reader&) = delete;
  Reader& operator=(const Reader&) = delete;
  Reader() {
    if (ptr) {
      archive_read_support_filter_all(ptr);
      archive_read_support_format_rar(ptr);
      archive_read_support_format_rar5(ptr);
    }
  }
};

bool open(Reader& reader, const std::string& path, std::string& error) {
  if (!reader.ptr || path.empty()) {
    error = "Cannot open archive reader";
    return false;
  }
  reader.fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
  if (reader.fd < 0) {
    error = "Cannot open archive file";
    return false;
  }
  struct stat info{};
  if (fstat(reader.fd, &info) != 0 || !S_ISREG(info.st_mode)) {
    error = "Archive path is not a regular file";
    return false;
  }
  if (archive_read_open_fd(reader.ptr, reader.fd, kChunk) != ARCHIVE_OK) {
    const char* detail = reader.ptr ? archive_error_string(reader.ptr) : nullptr;
    error = detail ? detail : "Cannot open archive reader";
    if (error.empty()) error = "Cannot open archive";
    return false;
  }
  return true;
}

bool supported_entry(archive_entry* entry) {
  return archive_entry_filetype(entry) == AE_IFREG &&
         archive_entry_size_is_set(entry) && archive_entry_size(entry) > 0 &&
         !archive_entry_is_encrypted(entry);
}

bool next_entry(Reader& reader, const std::string* wanted, Entry& out,
                std::string& error) {
  archive_entry* item = nullptr;
  int rc = ARCHIVE_OK;
  while ((rc = archive_read_next_header(reader.ptr, &item)) == ARCHIVE_OK) {
    const char* name = archive_entry_pathname(item);
    const bool match = name && (!wanted || *wanted == name);
    if (match && (wanted || supported_entry(item))) {
      if (!supported_entry(item)) {
        error = "Selected archive entry is not an unencrypted regular file";
        return false;
      }
      out.name = name;
      out.size = static_cast<std::uint64_t>(archive_entry_size(item));
      return true;
    }
    if (archive_read_data_skip(reader.ptr) != ARCHIVE_OK) {
      error = "Cannot skip archive entry";
      return false;
    }
  }
  error = rc == ARCHIVE_EOF
      ? (wanted ? "Selected archive entry was not found" : "No supported regular file found")
      : "Archive header read failed";
  return false;
}
}

bool inspect(const std::string& archive_path, Entry& out, std::string& error) {
  out = {};
  error.clear();
  Reader reader;
  if (!open(reader, archive_path, error)) return false;
  return next_entry(reader, nullptr, out, error);
}

bool inspect(const std::string& archive_path, const std::string& entry_name,
             Entry& out, std::string& error) {
  out = {};
  error.clear();
  if (entry_name.empty()) {
    error = "Selected archive entry is empty";
    return false;
  }
  Reader reader;
  if (!open(reader, archive_path, error)) return false;
  return next_entry(reader, &entry_name, out, error);
}

bool read_range(const std::string& archive_path, const std::string& entry_name,
                std::uint64_t offset, std::size_t length,
                std::vector<unsigned char>& out, std::string& error) {
  out.clear();
  error.clear();
  if (entry_name.empty() || length == 0 || length > kMaxRange) {
    error = "Invalid entry or range length (1..65536)";
    return false;
  }
  Reader reader;
  if (!open(reader, archive_path, error)) return false;

  Entry selected;
  if (!next_entry(reader, &entry_name, selected, error)) return false;
  const std::uint64_t total = selected.size;
  if (offset >= total || static_cast<std::uint64_t>(length) > total - offset) {
    error = "Range outside entry";
    return false;
  }

  std::array<unsigned char, kChunk> buffer{};
  const std::uint64_t end = offset + length;
  std::uint64_t position = 0;
  out.reserve(length);
  while (position < end) {
    const auto want = static_cast<std::size_t>(
        std::min<std::uint64_t>(kChunk, end - position));
    const la_ssize_t n = archive_read_data(reader.ptr, buffer.data(), want);
    if (n <= 0) {
      out.clear();
      error = n == 0 ? "Unexpected end of entry" : "Archive decompression failed";
      return false;
    }
    const std::uint64_t next = position + static_cast<std::uint64_t>(n);
    if (next > offset) {
      const auto from = static_cast<std::size_t>(std::max(offset, position) - position);
      out.insert(out.end(), buffer.begin() + from,
                 buffer.begin() + static_cast<std::size_t>(n));
    }
    position = next;
  }
  if (out.size() != length) {
    out.clear();
    error = "Incomplete range";
    return false;
  }
  return true;
}
}
