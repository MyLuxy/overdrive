// Copyright (C) 2026 Overdrive contributors
// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <cstdint>
#include <string>

namespace packages {
struct HelperReply { bool ready=false; std::uint32_t port=0; std::string error; };

// SDK/module-loader diagnostics can precede the payload protocol, including
// "[SceLncUtil] ..." lines without the helper's own "log " prefix.
template<class Receive, class Diagnostic>
HelperReply read_helper_reply(Receive receive, Diagnostic diagnostic) {
  for (int lines=0; lines<256; ++lines) {
    std::string line;
    char byte;
    bool ended=false, oversized=false;
    while (receive(&byte)==1) {
      if (byte=='\n') { ended=true; break; }
      if (line.size()<512) line.push_back(byte); else oversized=true;
    }
    if (!ended) return {false,0,"The payload closed its startup connection before reporting readiness."};
    if (!line.empty() && line.back()=='\r') line.pop_back();
    if (!oversized && line.starts_with("ready ")) {
      std::uint32_t port=0;
      bool valid=line.size()>6;
      for (std::size_t i=6; valid && i<line.size(); ++i) {
        valid=line[i]>='0' && line[i]<='9';
        if (valid) { port=port*10+static_cast<unsigned>(line[i]-'0'); valid=port<=65535; }
      }
      if (valid) return {true,port,{}};
    }
    if (!oversized && line.starts_with("fail ")) return {false,0,line.substr(5)};
    if (!line.empty()) diagnostic(line.starts_with("log ") ? line.substr(4) : line);
  }
  return {false,0,"The payload sent too many diagnostic lines without reporting readiness."};
}
}
