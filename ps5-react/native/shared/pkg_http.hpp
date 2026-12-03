// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <charconv>
#include <cctype>
#include <cstdint>
#include <map>
#include <algorithm>
#include <string>
#include <string_view>
#include <vector>

namespace pkg_http {
// Union of byte intervals delivered to the console. Repeated metadata reads or
// retried ranges must not make an incomplete download look fully transferred.
struct Coverage {
  std::map<std::uint64_t, std::uint64_t> spans;
  std::uint64_t bytes = 0;
  void add(std::uint64_t first, std::uint64_t end) {
    if (first >= end) return;
    auto it = spans.lower_bound(first);
    if (it != spans.begin()) {
      auto before = std::prev(it);
      if (before->second >= first) it = before;
    }
    while (it != spans.end() && it->first <= end) {
      first = std::min(first, it->first); end = std::max(end, it->second);
      bytes -= it->second - it->first;
      it = spans.erase(it);
    }
    spans[first] = end;
    bytes += end - first;
  }
};
inline std::string lower(std::string_view value) {
  std::string out(value);
  for (char& c : out) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  return out;
}
inline std::string_view trim(std::string_view value) {
  while (!value.empty() && std::isspace(static_cast<unsigned char>(value.front()))) value.remove_prefix(1);
  while (!value.empty() && std::isspace(static_cast<unsigned char>(value.back()))) value.remove_suffix(1);
  return value;
}
inline bool number(std::string_view value, std::uint64_t& out) {
  if (value.empty()) return false;
  const auto [end, error] = std::from_chars(value.data(), value.data() + value.size(), out);
  return error == std::errc{} && end == value.data() + value.size();
}
// Transport owns framing and byte ranges. Credentials are sent only to the
// already-resolved origin: automatic redirects are disabled for custom headers.
inline bool headers(std::string_view block, std::vector<std::string>& out) {
  out.clear();
  if (block.size() > 16384) return false;
  while (!block.empty()) {
    auto end = block.find('\n');
    auto line = block.substr(0, end);
    if (end == std::string_view::npos) block = {}; else block.remove_prefix(end + 1);
    auto mark = line.find(':');
    if (mark == std::string_view::npos || !mark || mark > 128 || line.size() > 4096 || out.size() >= 32) return false;
    for (char c : line.substr(0, mark))
      if (!std::isalnum(static_cast<unsigned char>(c)) && std::string_view("!#$%&'*+-.^_`|~").find(c) == std::string_view::npos) return false;
    for (char c : line.substr(mark + 1))
      if ((static_cast<unsigned char>(c) < 32 && c != '\t') || c == 127) return false;
    const auto name = lower(line.substr(0, mark));
    if (name == "range" || name == "if-range" || name == "host" || name == "connection" ||
        name == "content-length" || name == "transfer-encoding" || name == "accept-encoding" ||
        name == "proxy-authorization" || name == "proxy-connection") return false;
    out.emplace_back(line);
  }
  return true;
}

struct Response {
  int status = 0;
  std::uint64_t first = 0, last = 0, total = 0, length = 0;
  bool range = false, sized = false, invalid = false;
  void header(std::string_view line) {
    line = trim(line);
    if (line.starts_with("HTTP/")) {
      *this = {};
      const auto space = line.find(' ');
      std::uint64_t code = 0;
      if (space != std::string_view::npos && number(line.substr(space + 1, 3), code)) status = static_cast<int>(code);
      return;
    }
    const auto mark = line.find(':');
    if (mark == std::string_view::npos) return;
    const auto name = lower(line.substr(0, mark));
    auto value = trim(line.substr(mark + 1));
    if (name == "content-range") {
      if (range || !value.starts_with("bytes ")) { invalid = true; return; }
      value.remove_prefix(6);
      const auto dash = value.find('-'), slash = value.find('/');
      range = dash != std::string_view::npos && slash != std::string_view::npos && dash < slash &&
        number(value.substr(0, dash), first) && number(value.substr(dash + 1, slash - dash - 1), last) &&
        number(value.substr(slash + 1), total) && first <= last && last < total;
      if (!range) invalid = true;
    } else if (name == "content-length") {
      if (sized || !number(value, length)) invalid = true;
      sized = true;
    } else if (name == "content-encoding" && lower(value) != "identity") invalid = true;
  }
  bool matches(std::uint64_t begin, std::uint64_t end, std::uint64_t size) const {
    if (invalid || begin > end || end >= size || (sized && length != end - begin + 1)) return false;
    return status == 206 ? range && first == begin && last == end && total == size
      : status == 200 && begin == 0 && end == size - 1 && !range;
  }
};
}
