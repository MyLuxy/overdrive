// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "page_workers.hpp"
#include "app_config.hpp"
#ifndef PS5_REACT_WEB_BROWSER
#define PS5_REACT_WEB_BROWSER 0
#endif
#if PS5_REACT_WEB_BROWSER
#include "async_log.hpp"
#include "payload_loader.hpp"
#include "worker_thread.hpp"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <string_view>
#include <vector>

namespace {
// Made from native/page_worker's clone.js and page.js by the build: a function that takes the token and `when`.
constexpr char kScript[] =
#include "page_script.inc"
;
constexpr int kLoaderTimeout = 8'000'000, kPause = 200'000; // microseconds
constexpr auto kCheckTime = std::chrono::milliseconds(300);
constexpr long long kReadyTime = 5000; // milliseconds
constexpr std::size_t kMost = 64u << 20;
constexpr int kLogLines = 60;

using Clock = std::chrono::steady_clock;
long long since(Clock::time_point start) { return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - start).count(); }

std::string framed(std::string_view text) {
  const std::uint32_t size = static_cast<std::uint32_t>(text.size());
  std::string out(reinterpret_cast<const char*>(&size), sizeof size);
  return out.append(text);
}

// Whether the program makes code for the processor. Not any more once it ended by itself while it did.
std::atomic<bool> translating{true};

// One run of the program. Its thread connects, then reads until the page closes or the program ends.
struct Program {
  WorkerThread thread;
  std::mutex mutex;
  std::condition_variable changed;
  int socket = -1;         // set once it is ready, and until then
  std::string waiting;     // what the page has already sent waits here
  std::string news;        // JSON values for the page, a comma between two
  std::string verdict;     // of the last module checked
  unsigned asked = 0, answered = 0;
  bool closing = false, gone = false;
  std::atomic<bool> working{false}, ended{false};
  int lines = 0;
  const Clock::time_point began = Clock::now();

  void run() {
    int connection;
    for (bool native = translating;; native = false) {
      std::string error;
      connection = payload_loader::send("page-worker.elf", framed(native ? "Mnative" : "Mplain"), kLoaderTimeout, "WebAssembly", error);
      if (connection < 0) { async_log::write("[web-browser] no WebAssembly: %s", error.c_str()); break; }
      payload_loader::no_delay(connection);
      payload_loader::receive_timeout(connection, kPause);
      read(connection);
      std::lock_guard lock(mutex);
      if (closing || !native) break;
      // It ended by itself: what is made for the processor may be why.
      translating = false;
      if (socket >= 0) break; // its workers are lost; the next program is without
      async_log::write("[web-browser] workers, %lldms: not ready with code for the processor; again without", since(began));
      payload_loader::close(connection);
    }
    {
      std::lock_guard lock(mutex);
      socket = -1;
      working = false;
      gone = true;
      if (!closing) async_log::write("[web-browser] WebAssembly ended after %lldms", since(began));
    }
    changed.notify_all();
    // Nothing writes to it any more.
    if (connection >= 0) payload_loader::close(connection);
    ended = true;
  }
  void read(int connection) {
    std::string held;
    std::vector<char> chunk(64 * 1024);
    const auto connected = Clock::now();
    for (;;) {
      const auto asked_at = Clock::now();
      const int count = payload_loader::receive(connection, chunk.data(), chunk.size());
      std::lock_guard lock(mutex);
      if (closing || count == 0 || (socket < 0 && since(connected) > kReadyTime)) return;
      if (count < 0) {
        // Only what comes back before its time is an error.
        if (since(asked_at) < kPause / 2000) return;
        continue;
      }
      held.append(chunk.data(), static_cast<std::size_t>(count));
      std::size_t at = 0;
      for (std::uint32_t size; held.size() - at >= sizeof size; at += sizeof size + size) {
        std::memcpy(&size, held.data() + at, sizeof size);
        if (!size || size > kMost) return;
        if (held.size() - at - sizeof size < size) break;
        if (held[at + sizeof size] == 'N') {
          if (!waiting.empty() && !payload_loader::write(connection, waiting.data(), waiting.size())) return;
          waiting.clear();
          socket = connection;
        }
        take(held[at + sizeof size], std::string_view(held).substr(at + sizeof size + 1, size - 1));
      }
      held.erase(0, at);
      if (news.size() > kMost) return;
    }
  }
  void take(char kind, std::string_view text) {
    if (kind == 'P') { if (!news.empty()) news += ','; news += text; }
    if (kind == 'L' && ++lines <= kLogLines) async_log::write("[web-browser] workers, %lldms: %.*s", since(began), static_cast<int>(std::min<std::size_t>(text.size(), 300)), text.data());
    if (kind == 'W') working = text == "1";
    if (kind == '?') { verdict = text; ++answered; changed.notify_all(); }
  }
  // Under the mutex.
  void send(std::string_view text) {
    if (gone) return;
    const std::string message = framed(text);
    if (socket < 0) { if (waiting.size() + message.size() <= kMost) waiting += message; }
    else if (!payload_loader::write(socket, message.data(), message.size())) gone = true;
  }
};

std::string token, pieces;
std::unique_ptr<Program> program;
std::vector<std::unique_ptr<Program>> leaving;

void leave() {
  if (!program) return;
  {
    std::lock_guard lock(program->mutex);
    program->closing = true;
  }
  leaving.push_back(std::move(program));
}
void start() {
  leave();
  std::erase_if(leaving, [](const auto& item) { if (item->ended) item->thread.join(); return item->ended.load(); });
  program = std::make_unique<Program>();
  Program* const next = program.get();
  if (!next->thread.start([next] { next->run(); }, 1024 * 1024)) { next->gone = true; next->ended = true; }
}

// JavaScript's count of characters for a UTF-8 text.
std::size_t units(std::string_view text) {
  std::size_t count = 0;
  for (const char c : text) {
    const auto byte = static_cast<unsigned char>(c);
    count += ((byte & 0xc0) != 0x80) + (byte >= 0xf0);
  }
  return count;
}
}

namespace page_workers {
void open() {
  static constexpr char kDigits[] = "0123456789abcdef";
  unsigned char random[16];
  arc4random_buf(random, sizeof random);
  token = "ps5-react-";
  for (const unsigned char byte : random) { token += kDigits[byte >> 4]; token += kDigits[byte & 15]; }
  token += '/';
  pieces.clear();
  start();
}

std::string script(const char* when) { return std::string("(") + kScript + ")(\"" + token + "\", \"" + when + "\");"; }

bool mine(const std::string& message) { return !token.empty() && message.starts_with(token); }

// See say() in page.js: "<length>:<text>", or "+<piece>"s and then the length alone.
std::string answer(const std::string& message) {
  const std::string_view given = std::string_view(message).substr(token.size());
  if (given.starts_with('+')) {
    if (pieces.size() < kMost) pieces += given.substr(1);
    return {};
  }
  const std::size_t colon = given.find(':');
  if (colon == std::string_view::npos) return {};
  const std::size_t length = std::strtoull(std::string(given.substr(0, colon)).c_str(), nullptr, 10);
  std::string text = std::move(pieces);
  pieces.clear();
  text += given.substr(colon + 1);
  if (units(text) != length) return "short";
  if (!program) return {};
  // A page opened again after the program ended gets another one.
  if (text.starts_with("X[[\"hello\"]")) {
    bool gone;
    { std::lock_guard lock(program->mutex); gone = program->gone; }
    if (gone) start();
  }
  std::unique_lock lock(program->mutex);
  if (text.starts_with('?')) {
    // Whether a module is one: the page waits, so not for long. Its worker finds out in any case.
    if (program->gone || program->socket < 0) return {};
    const unsigned check = ++program->asked;
    program->send(text);
    program->changed.wait_for(lock, kCheckTime, [&] { return program->answered == check || program->gone; });
    return program->answered == check ? program->verdict : std::string();
  }
  if (text.starts_with('L')) {
    program->take('L', std::string_view(text).substr(1));
    return {};
  }
  if (!text.empty()) program->send(text);
  if (program->gone && program->news.empty()) return "[[\"gone\"]]";
  if (program->news.empty()) return {};
  std::string out = "[" + program->news + "]";
  program->news.clear();
  return out;
}

bool working() { return program && program->working; }

void close() {
  leave();
  token.clear();
  pieces.clear();
}

void stop() {
  close();
  for (const auto& item : leaving) item->thread.join();
  leaving.clear();
}
}
#endif
