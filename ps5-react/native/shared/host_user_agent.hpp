// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include <cstdlib>
#include <string>
#ifndef __APPLE__
#include <openssl/rand.h>
#endif

namespace network {
// FileKeeper's site and its file server: the only hosts given a name other than the app's own.
// dlproxy.uk is left out on purpose: DataNodes serves its files from it too.
inline bool filekeeper_host(const std::string& url) {
  const auto scheme = url.find("://");
  const auto start = scheme == std::string::npos ? 0 : scheme+3;
  auto host = url.substr(start, url.find_first_of("/?#", start)-start);
  if (const auto colon = host.find(':'); colon != std::string::npos) host.resize(colon);
  for (char& c : host) if (c >= 'A' && c <= 'Z') c = static_cast<char>(c-'A'+'a');
  for (const char* domain : {"filekeeper.net", "fetchio.cc"})
    if (host == domain || host.ends_with(std::string(".") + domain)) return true;
  return false;
}

// A made-up name and version, new at every call: "Kovate/3.7".
inline std::string random_user_agent() {
  // The random source pkg_proxy.cpp uses, known to work in the app and in the helper payload.
  unsigned char bytes[16]{};
#ifdef __APPLE__
  arc4random_buf(bytes, sizeof bytes);
#else
  // Without random bytes the name is always the same one, and the request still goes out.
  if (RAND_bytes(bytes, sizeof bytes) != 1) for (auto& byte : bytes) byte = 0;
#endif
  std::size_t next = 0;
  const auto below = [&](unsigned limit) { return bytes[next++] % limit; };
  static constexpr char consonants[] = "bcdfgklmnprstvz", vowels[] = "aeiou";
  std::string name;
  for (unsigned i = 0, count = 3+below(3); i < count; ++i) {
    name += consonants[below(sizeof consonants-1)];
    name += vowels[below(sizeof vowels-1)];
  }
  name[0] = static_cast<char>(name[0]-'a'+'A');
  return name + "/" + std::to_string(1+below(9)) + "." + std::to_string(below(10));
}
} // namespace network
