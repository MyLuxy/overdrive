// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "archive_http.hpp"
#include <archive.h>
#include <archive_entry.h>
#include <algorithm>
#include <array>
#include <cerrno>
#include <cstdint>
#include <fcntl.h>
#include <string>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>

namespace archive_http {
namespace {
constexpr std::size_t kChunk = 65536;
#ifdef MSG_NOSIGNAL
constexpr int kSendFlags = MSG_NOSIGNAL;
#else
constexpr int kSendFlags = 0;
#endif

bool send_bytes(int fd, const char* data, std::size_t size,
                std::uint64_t* sent = nullptr) {
  while (size) {
    const auto n = ::send(fd, data, size, kSendFlags);
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) return false;
    data += n;
    size -= static_cast<std::size_t>(n);
    if (sent) *sent += static_cast<std::uint64_t>(n);
  }
  return true;
}

struct Reader {
  archive* ptr = archive_read_new();
  int fd = -1;
  Reader() {
    if (ptr) {
      archive_read_support_filter_all(ptr);
      archive_read_support_format_rar(ptr);
      archive_read_support_format_rar5(ptr);
    }
  }
  ~Reader() {
    if (ptr) archive_read_free(ptr);
    if (fd >= 0) close(fd);
  }
  Reader(const Reader&) = delete;
  Reader& operator=(const Reader&) = delete;
};
}

bool respond(int fd, const std::string& path, const std::string& entry,
             std::uint64_t total, const std::string& method,
             bool has_range, std::uint64_t first, std::uint64_t last,
             std::string& error, std::uint64_t* body_bytes) {
  error.clear();
  if (body_bytes) *body_bytes = 0;
  if (method != "GET" && method != "HEAD") {
    error = "Unsupported method";
    return false;
  }
  if (!total || entry.empty()) {
    error = "Invalid archive metadata";
    return false;
  }
  if (!has_range) {
    first = 0;
    last = total - 1;
  }
  if (first > last || last >= total) {
    error = "Invalid byte range";
    return false;
  }

  Reader reader;
  if (!reader.ptr || path.empty()) {
    error = "Cannot open archive";
    return false;
  }
  reader.fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
  struct stat info{};
  if (reader.fd < 0 || fstat(reader.fd, &info) != 0 || !S_ISREG(info.st_mode)) {
    error = "Cannot open archive";
    return false;
  }
  if (archive_read_open_fd(reader.ptr, reader.fd, kChunk) != ARCHIVE_OK) {
    error = "Cannot open archive";
    return false;
  }
  archive_entry* item = nullptr;
  bool found = false;
  int rc = ARCHIVE_OK;
  while ((rc = archive_read_next_header(reader.ptr, &item)) == ARCHIVE_OK) {
    const char* name = archive_entry_pathname(item);
    if (name && entry == name) {
      if (archive_entry_filetype(item) != AE_IFREG ||
          !archive_entry_size_is_set(item) || archive_entry_size(item) <= 0 ||
          archive_entry_is_encrypted(item)) {
        error = "Selected archive entry is not an unencrypted regular file";
        return false;
      }
      if (static_cast<std::uint64_t>(archive_entry_size(item)) != total) {
        error = "Archive metadata mismatch";
        return false;
      }
      found = true;
      break;
    }
    if (archive_read_data_skip(reader.ptr) != ARCHIVE_OK) {
      error = "Cannot skip archive entry";
      return false;
    }
  }
  if (!found) {
    error = rc == ARCHIVE_EOF ? "Selected archive entry was not found" : "Archive header read failed";
    return false;
  }

  const std::uint64_t length = last - first + 1;
  std::string head = has_range ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n";
  head += "Content-Type: application/pkg\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nConnection: close\r\n";
  if (has_range) {
    head += "Content-Range: bytes " + std::to_string(first) + "-" +
            std::to_string(last) + "/" + std::to_string(total) + "\r\n";
  }
  head += "Content-Length: " + std::to_string(length) + "\r\n\r\n";
  if (method == "HEAD") return send_bytes(fd, head.data(), head.size());

  std::array<char, kChunk> buffer{};
  std::uint64_t position = 0;
  std::uint64_t sent = 0;
  bool sent_head = false;
  while (position <= last) {
    const auto want = static_cast<std::size_t>(
        std::min<std::uint64_t>(kChunk, last - position + 1));
    const la_ssize_t n = archive_read_data(reader.ptr, buffer.data(), want);
    if (n <= 0) {
      error = "Archive decompression failed or ended early";
      if (body_bytes) *body_bytes = sent;
      return false;
    }
    const std::uint64_t next = position + static_cast<std::uint64_t>(n);
    if (next > first) {
      const auto start = static_cast<std::size_t>(std::max(first, position) - position);
      const auto count = static_cast<std::size_t>(n) - start;
      if (!sent_head) {
        if (!send_bytes(fd, head.data(), head.size())) {
          error = "Cannot send headers";
          return false;
        }
        sent_head = true;
      }
      if (!send_bytes(fd, buffer.data() + start, count, &sent)) {
        error = "Cannot send archive bytes";
        if (body_bytes) *body_bytes = sent;
        return false;
      }
    }
    position = next;
  }
  if (body_bytes) *body_bytes = sent;
  return sent_head && sent == length;
}
}
