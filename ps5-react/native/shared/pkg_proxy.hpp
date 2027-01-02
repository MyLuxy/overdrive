// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include <cstdint>
#include <string>
#include <vector>
// A package link served again by the app, for the console's download queue. The console asks a link
// with a HEAD before it fetches, and a pre-signed link signs only the GET it was made for: S3 and R2
// answer that HEAD 403 and the console refuses the package (0x80B22403). Here the HEAD is answered
// from the size the app already read, and each GET range is fetched from the link and passed on.
// The link works while the app runs: the console's queue reaches it through this process. It names
// the console's LAN address, which the queue treats as any other origin, and a 256-bit token, since
// the server listens on every interface.
namespace pkg_proxy {
struct Request {
  std::string url, file;
  // A local file served in place of `url`: absolute, `total` bytes, GET ranges read from it. The
  // caller decides which folders may be served; here only its shape and size are checked.
  std::string path;
  std::uint64_t total = 0;
  // Both optional: a link served in an earlier session asks for its own token and port again, so the
  // URL the console already holds reaches it once more.
  std::string token;
  std::uint16_t port = 0;
  // Validated HTTP header lines, scoped to this resolved origin only.
  std::string headers;
};
struct Served {
  std::string url;        // http://<LAN address>:<port>/<token>/<file>.pkg, empty without a LAN address
  std::string local_url;  // the same on 127.0.0.1
  std::string token;
  std::uint16_t port = 0;
};
struct Stats {
  std::string token;
  std::uint64_t total = 0, delivered = 0, idle_ms = 0;
  unsigned requests = 0;
  std::uint64_t gets = 0, asked = 0;  // GET requests, and the bytes they asked for together
  std::uint64_t unique = 0;  // union of byte ranges actually delivered
  unsigned refused = 0;      // the HTTP status of an origin that stopped giving the file: 0 while it does
  std::string notice;        // what to tell the player then (the helper payload shows it)
};
// Starts the server on first use and adds the link; false with `error` set when it cannot listen.
bool serve(const Request& request, Served& out, std::string& error);
// Starts the server on `port` (0: any) with control commands under /control/<secret>/, answered to
// 127.0.0.1 only: the helper payload is started this way, and the app adds links to it, reads their
// progress and removes them over HTTP, also from a session that started after the helper did.
//   GET  /control/<secret>/ping    "ok <port> headers-v1 ring-v2"
//   GET  /control/<secret>/stats   "<token> <total> <delivered> <requests> <idle ms> <gets> <asked> <unique> <refused>"
//   POST /control/<secret>/add     body "<token or ->\n<total>\n<url>\n<file>": "token=…\nurl=…\nlocal=…\nport=…"
//   POST /control/<secret>/remove  body "<token>"
//   POST /control/<secret>/limit   body "<token>\n<connections>": the most origin connections, 1..64
//   POST /control/<secret>/notice  body "<token>\n<text>": shown by the helper when the origin refuses the link
//   POST /control/<secret>/add2    same four lines as add, then LF-separated origin headers (16 KiB max)
//   POST /control/<secret>/addarchive body "<token or ->\n<total>\n<archive path>\n<entry>\n<file>"
//     registers a validated PKG entry for byte-range delivery; it does not start installation
bool start(std::uint16_t port, const std::string& secret, std::uint16_t& bound, std::string& error);
// Milliseconds since any link was last asked for, or since the server started.
std::uint64_t idle_ms();
// What the console has fetched of each link: body bytes sent, which a range asked twice counts twice.
std::vector<Stats> stats();
// Forgets one link; the console's next request for it is answered 404.
void remove(const std::string& token);
// The most connections one link opens to its origin (64 until told otherwise).
void limit(const std::string& token, unsigned connections);
// Closes the server and every connection it holds.
void stop();
}
