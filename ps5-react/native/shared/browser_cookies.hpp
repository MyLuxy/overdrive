// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
// Vikingfile's own cookies from the console browser's jar (issue #224): the player signs in on the
// site's page, and the app then asks for the file with that session. The jar's place, its table and
// the rules on what to take come from Orbit Store 1.9.7 (viking_cookies.c, GPL-3.0). It is a SQLite
// file in WAL mode, read here without SQLite and without a lock or a write: the browser may be using
// it. Rows of any other site are skipped, their values never leave this file.
#include <algorithm>
#include <cctype>
#include <cerrno>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fcntl.h>
#include <functional>
#include <map>
#include <string>
#include <string_view>
#include <sys/stat.h>
#include <unistd.h>
#include <vector>
namespace browser_cookies {
struct Cookie { std::string name, value, domain, path; bool secure = false; };
namespace detail {
constexpr std::size_t kMaxFile = 8 * 1024 * 1024, kMaxRow = 32 * 1024, kMaxCookies = 32;
using Bytes = std::vector<unsigned char>;
inline std::uint32_t be16(const unsigned char* p) { return static_cast<std::uint32_t>(p[0]) << 8 | p[1]; }
inline std::uint32_t be32(const unsigned char* p) { return be16(p) << 16 | be16(p + 2); }
inline std::uint32_t le32(const unsigned char* p) {
  return static_cast<std::uint32_t>(p[3]) << 24 | static_cast<std::uint32_t>(p[2]) << 16 | static_cast<std::uint32_t>(p[1]) << 8 | p[0];
}
// A missing file leaves `out` empty and `missing` true.
inline bool read_file(const std::string& path, Bytes& out, bool& missing) {
  out.clear(); missing = false;
  struct stat st {};
  if (lstat(path.c_str(), &st)) { missing = errno == ENOENT; return false; }
  if (!S_ISREG(st.st_mode) || st.st_size < 0 || static_cast<std::uint64_t>(st.st_size) > kMaxFile) { errno = EINVAL; return false; }
  const int fd = open(path.c_str(), O_RDONLY | O_NOFOLLOW, 0);
  if (fd < 0) return false;
  out.resize(static_cast<std::size_t>(st.st_size));
  std::size_t got = 0;
  bool ok = true;
  while (got < out.size()) {
    const ssize_t count = read(fd, out.data() + got, out.size() - got);
    if (count < 0 && errno == EINTR) continue;
    if (count < 0) { ok = false; break; }
    if (!count) break;
    got += static_cast<std::size_t>(count);
  }
  const int saved = errno;
  close(fd);
  errno = saved;
  out.resize(got);
  return ok;
}
struct Value { std::int64_t integer = 0; std::string text; bool is_text = false; };
class Database {
 public:
  bool open(const Bytes& file, const Bytes& wal) {
    if (file.size() < 512 || std::memcmp(file.data(), "SQLite format 3", 16)) return false;
    size_ = be16(file.data() + 16);
    if (size_ == 1) size_ = 65536;
    if (size_ < 512 || size_ & (size_ - 1) || file.size() < size_) return false;
    file_ = &file;
    apply_wal(wal);
    const unsigned char* first = page(1);
    if (!first) return false;
    usable_ = size_ - first[20];
    return usable_ >= 480 && be32(first + 56) <= 1;  // UTF-8, or a database with nothing in it yet.
  }
  // Every row of the table at `root`. False when the tree is not sound.
  bool rows(std::uint32_t root, const std::function<void(const std::vector<Value>&)>& visit) {
    budget_ = 8192;
    return walk(root, 0, visit);
  }

 private:
  const Bytes* file_ = nullptr;
  std::size_t size_ = 0, usable_ = 0;
  int budget_ = 0;
  std::map<std::uint32_t, const unsigned char*> newer_;

  const unsigned char* page(std::uint32_t number) const {
    if (!number) return nullptr;
    if (const auto found = newer_.find(number); found != newer_.end()) return found->second;
    if (static_cast<std::uint64_t>(number) * size_ > file_->size()) return nullptr;
    return file_->data() + static_cast<std::size_t>(number - 1) * size_;
  }
  // The pages committed to the log since the last checkpoint: a sign-in just made is only there.
  void apply_wal(const Bytes& wal) {
    if (wal.size() < 32) return;
    const std::uint32_t magic = be32(wal.data());
    if ((magic & ~1u) != 0x377f0682u || be32(wal.data() + 8) != size_) return;
    const bool big = magic & 1;
    std::uint32_t a = 0, b = 0;
    const auto sum = [&](const unsigned char* data, std::size_t length) {
      for (std::size_t i = 0; i + 8 <= length; i += 8) {
        a += (big ? be32(data + i) : le32(data + i)) + b;
        b += (big ? be32(data + i + 4) : le32(data + i + 4)) + a;
      }
    };
    sum(wal.data(), 24);
    if (a != be32(wal.data() + 24) || b != be32(wal.data() + 28)) return;
    std::map<std::uint32_t, const unsigned char*> pending;
    for (std::size_t at = 32; at + 24 + size_ <= wal.size(); at += 24 + size_) {
      const unsigned char* frame = wal.data() + at;
      if (std::memcmp(frame + 8, wal.data() + 16, 8)) return;
      sum(frame, 8);
      sum(frame + 24, size_);
      if (a != be32(frame + 16) || b != be32(frame + 20)) return;
      pending[be32(frame)] = frame + 24;
      if (be32(frame + 4)) {
        for (const auto& [number, data] : pending) newer_[number] = data;
        pending.clear();
      }
    }
  }
  static bool varint(const unsigned char*& p, const unsigned char* end, std::uint64_t& out) {
    out = 0;
    for (int i = 0; i < 9; i++) {
      if (p >= end) return false;
      const unsigned char c = *p++;
      if (i == 8) { out = out << 8 | c; return true; }
      out = out << 7 | (c & 127);
      if (!(c & 128)) return true;
    }
    return false;
  }
  bool payload(const unsigned char* p, const unsigned char* end, std::uint64_t length, Bytes& out) {
    const std::size_t total = static_cast<std::size_t>(length);
    std::size_t local = total;
    if (total > usable_ - 35) {
      const std::size_t least = (usable_ - 12) * 32 / 255 - 23;
      const std::size_t some = least + (total - least) % (usable_ - 4);
      local = some <= usable_ - 35 ? some : least;
    }
    const std::size_t link = local < total ? 4 : 0;
    if (static_cast<std::size_t>(end - p) < local + link) return false;
    out.assign(p, p + local);
    std::uint32_t next = link ? be32(p + local) : 0;
    while (out.size() < total) {
      const unsigned char* more = --budget_ > 0 ? page(next) : nullptr;
      if (!more) return false;
      const std::size_t take = std::min(total - out.size(), usable_ - 4);
      out.insert(out.end(), more + 4, more + 4 + take);
      next = be32(more);
    }
    return true;
  }
  static bool record(const Bytes& data, std::vector<Value>& out) {
    out.clear();
    const unsigned char* p = data.data();
    const unsigned char* const end = p + data.size();
    std::uint64_t header = 0;
    if (!varint(p, end, header) || header > data.size()) return false;
    const unsigned char* const types = data.data() + header;
    const unsigned char* body = types;
    while (p < types) {
      std::uint64_t type = 0;
      if (!varint(p, types, type)) return false;
      static constexpr std::size_t kSizes[] = {0, 1, 2, 3, 4, 6, 8, 8, 0, 0, 0, 0};
      const std::uint64_t length = type < 12 ? kSizes[type] : (type - 12) / 2;
      if (length > static_cast<std::uint64_t>(end - body)) return false;
      Value value;
      if (type >= 1 && type <= 6) {
        std::uint64_t number = body[0] & 128 ? ~std::uint64_t{0} : 0;
        for (std::uint64_t i = 0; i < length; i++) number = number << 8 | body[i];
        value.integer = static_cast<std::int64_t>(number);
      } else if (type == 7) {
        std::uint64_t bits = 0;
        for (int i = 0; i < 8; i++) bits = bits << 8 | body[i];
        double real = 0;
        std::memcpy(&real, &bits, sizeof real);
        if (real > -9e15 && real < 9e15) value.integer = static_cast<std::int64_t>(real);
      } else if (type == 9) value.integer = 1;
      else if (type >= 12) {
        value.text.assign(reinterpret_cast<const char*>(body), static_cast<std::size_t>(length));
        value.is_text = true;
      }
      body += length;
      out.push_back(std::move(value));
    }
    return true;
  }
  bool walk(std::uint32_t number, int depth, const std::function<void(const std::vector<Value>&)>& visit) {
    const unsigned char* data = depth < 12 && --budget_ > 0 ? page(number) : nullptr;
    if (!data) return false;
    const unsigned char* const end = data + usable_;
    const unsigned char* head = data + (number == 1 ? 100 : 0);
    const bool leaf = head[0] == 0x0d;
    if (!leaf && head[0] != 0x05) return false;
    const std::size_t cells = be16(head + 3);
    const unsigned char* pointers = head + (leaf ? 8 : 12);
    if (cells * 2 > static_cast<std::size_t>(end - pointers)) return false;
    for (std::size_t i = 0; i < cells; i++) {
      const std::size_t offset = be16(pointers + i * 2);
      if (offset + 4 > usable_) return false;
      const unsigned char* cell = data + offset;
      if (!leaf) {
        if (!walk(be32(cell), depth + 1, visit)) return false;
        continue;
      }
      std::uint64_t length = 0, id = 0;
      if (!varint(cell, end, length) || !varint(cell, end, id)) return false;
      if (length > kMaxRow) continue;
      Bytes bytes;
      std::vector<Value> values;
      if (!payload(cell, end, length, bytes) || !record(bytes, values)) return false;
      visit(values);
    }
    return leaf || walk(be32(head + 8), depth + 1, visit);
  }
};
// The column names of a CREATE TABLE, in their order; the table's own constraints end the list.
inline std::vector<std::string> columns(const std::string& sql) {
  std::vector<std::string> names;
  std::size_t at = sql.find('(');
  if (at == std::string::npos) return names;
  int depth = 0;
  bool wanted = true;
  for (at++; at < sql.size() && depth >= 0; at++) {
    const char c = sql[at];
    const bool quote = c == '"' || c == '\'' || c == '`' || c == '[';
    const bool word = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_';
    if (quote || word) {
      std::size_t end = at + 1;
      if (quote) end = sql.find(c == '[' ? ']' : c, end);
      else while (end < sql.size() && (std::isalnum(static_cast<unsigned char>(sql[end])) || sql[end] == '_')) end++;
      if (end == std::string::npos) return {};
      if (wanted) {
        std::string name = sql.substr(quote ? at + 1 : at, end - at - (quote ? 1 : 0));
        for (char& letter : name) if (letter >= 'A' && letter <= 'Z') letter += 32;
        if (!quote && (name == "unique" || name == "primary" || name == "check" || name == "foreign" || name == "constraint")) return names;
        names.push_back(std::move(name));
        wanted = false;
      }
      at = quote ? end : end - 1;
    } else if (c == '(') depth++;
    else if (c == ')') depth--;
    else if (c == ',' && !depth) wanted = true;
  }
  return names;
}
inline bool plain(const std::string& text, bool name) {
  if (text.empty() || text.size() > (name ? 128u : 4096u)) return false;
  for (const char c : text)
    if (c < 0x21 || c > 0x7e || std::strchr(";\"\\,", c) || (name && std::strchr("()<>@:/[]?={}", c))) return false;
  return true;
}
inline bool ours(std::string_view domain) {
  return domain == "vikingfile.com" || domain == ".vikingfile.com" || domain == "www.vikingfile.com" || domain == ".www.vikingfile.com";
}
inline bool take(Database& database, std::int64_t now, std::vector<Cookie>& out) {
  std::uint32_t root = 0;
  std::vector<std::string> names;
  if (!database.rows(1, [&](const std::vector<Value>& row) {
        if (row.size() < 5 || row[0].text != "table" || (row[1].text != "Cookie" && row[1].text != "cookie")) return;
        root = static_cast<std::uint32_t>(row[3].integer);
        names = columns(row[4].text);
      }) || !root) return false;
  constexpr const char* kWanted[] = {"name", "value", "domain", "path", "expires", "session", "secure"};
  std::size_t index[7];
  for (int i = 0; i < 7; i++) {
    index[i] = 0;
    while (index[i] < names.size() && names[index[i]] != kWanted[i]) index[i]++;
    if (index[i] == names.size()) return false;
  }
  return database.rows(root, [&](const std::vector<Value>& row) {
    const Value none;
    const auto at = [&](int i) -> const Value& { return index[i] < row.size() ? row[index[i]] : none; };
    if (!ours(at(2).text) || out.size() >= kMaxCookies) return;
    const bool session = at(5).integer == 1;
    if (!plain(at(0).text, true) || !plain(at(1).text, false) || !plain(at(3).text, false) || at(3).text[0] != '/' ||
        (!session && at(4).integer <= now)) return;
    out.push_back({at(0).text, at(1).text, at(2).text, at(3).text, at(6).integer != 0});
  });
}
}  // namespace detail

// The unexpired Vikingfile cookies of one jar. False with `error` when the jar cannot be read; a jar
// that is not there, or holds none of them, is true with none.
inline bool read_jar(const std::string& path, std::int64_t now, std::vector<Cookie>& out, std::string& error) {
  using namespace detail;
  out.clear();
  // A checkpoint moves pages from the log to the file between the two reads: the log's header
  // changes when that log is started over, and then both are read again.
  for (int attempt = 0; attempt < 3; attempt++) {
    Bytes wal, file, again;
    bool missing = false;
    if (!read_file(path + "-wal", wal, missing) && !missing) { error = "log errno " + std::to_string(errno); return false; }
    if (!read_file(path, file, missing)) {
      if (missing) return true;
      error = "errno " + std::to_string(errno);
      return false;
    }
    (void)read_file(path + "-wal", again, missing);
    const std::size_t head = std::min<std::size_t>(32, wal.size());
    if (again.size() < wal.size() || (head && std::memcmp(again.data(), wal.data(), head))) continue;
    Database database;
    if (database.open(file, wal) && take(database, now, out)) return true;
    out.clear();
  }
  error = "unexpected format";
  return false;
}
}
