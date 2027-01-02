// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// page-worker.elf: the workers of the page in the built-in browser that use WebAssembly. A program of its
// own, started through the payload loader, so that a page's code and memory stay out of the app's, and so
// that all of it goes with one closed connection.
//
// Standard input and output are the app's connection. Both ways a message is its length (32 bits, little
// endian), then a letter and a text:
//   in   M  first of all: "native" to make code for the processor where the system allows it, or "plain"
//        X  a JSON list from page.js: ["hello"], ["start", id, script, environment], ["post", id, data], ["stop", id]
//        ?  a module in base64: answered with ? and what is wrong with it, or nothing
//   out  N  the answer to M, once everything else can come: 1 with code for the processor, 0 interpreted
//        W  1 when a worker starts while none runs, 0 when the last one is gone
//        P  JSON for page.js: ["message", id, data] or ["error", id, text]
//        L  a line for the log
#include "wasm.hpp"
#include "worker.hpp"
#include <algorithm>
#include <bit>
#include <cerrno>
#include <chrono>
#include <csignal>
#include <cstdio>
#include <cstring>
#include <map>
#include <mutex>
#include <quickjs.h>
#include <thread>
#include <unistd.h>
#include <vector>
#ifdef _WIN32 // tests only
#include <fcntl.h>
#include <io.h>
#else
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/resource.h>
#include <sys/socket.h>
#endif
#ifdef __PROSPERO__
#include <sys/param.h>
#include <sys/cpuset.h>
#endif

namespace {
constexpr std::uint32_t kMaxMessage = 64u << 20;
constexpr std::size_t kMaxWorkers = 32;

bool read_all(char* to, std::size_t size) {
  while (size) {
    const auto got = ::read(0, to, static_cast<unsigned>(size));
    if (got < 0 && errno == EINTR) continue;
    if (got <= 0) return false;
    to += got;
    size -= static_cast<std::size_t>(got);
  }
  return true;
}
// Any thread's. The app being gone ends the program.
void write_message(char kind, const std::string& text) {
  static std::mutex mutex;
  const std::uint32_t size = static_cast<std::uint32_t>(text.size() + 1);
  std::string out(reinterpret_cast<const char*>(&size), sizeof size);
  out += kind;
  out += text;
  std::lock_guard lock(mutex);
  for (std::size_t at = 0; at < out.size();) {
    const auto done = ::write(1, out.data() + at, static_cast<unsigned>(out.size() - at));
    if (done < 0 && errno == EINTR) continue;
    if (done <= 0) _exit(0);
    at += static_cast<std::size_t>(done);
  }
}
void log(const std::string& text) { write_message('L', text); }

// The app and the console's own menus go first where they meet: this program works all its cores.
void give_way() {
#ifdef __PROSPERO__
  const int refused = setpriority(PRIO_PROCESS, 0, 5) ? errno : 0;
  // The console takes sets of 8 to 16 bytes; the kit's cpuset_t has 32, which it refuses (ERANGE). Of the
  // five it gives (0xea00) it lets this program have no others (EPERM).
  std::uint64_t cores[2] = {};
  if (cpuset_getaffinity(CPU_LEVEL_WHICH, CPU_WHICH_PID, -1, sizeof cores, reinterpret_cast<cpuset_t*>(cores))) cores[0] = 0;
  char line[80];
  std::snprintf(line, sizeof line, "cores %d (0x%llx), priority %d", std::popcount(cores[0]), static_cast<unsigned long long>(cores[0]), refused);
  log(line);
#else
  log("cores " + std::to_string(std::thread::hardware_concurrency()));
#endif
}

// Milliseconds of processor time this program has used: more than have passed when several cores work.
long long processor_time() {
#ifdef _WIN32
  return 0;
#else
  rusage used{};
  getrusage(RUSAGE_SELF, &used);
  return (used.ru_utime.tv_sec + used.ru_stime.tv_sec) * 1000LL + (used.ru_utime.tv_usec + used.ru_stime.tv_usec) / 1000;
#endif
}

class Workers {
public:
  Workers() : runtime_(JS_NewRuntime()), context_(runtime_ ? JS_NewContext(runtime_) : nullptr) {}
  bool ready() const { return context_; }
  void take(const std::string& text) {
    // JSON only: no page's code runs in this thread.
    JSValue list = JS_ParseJSON(context_, text.c_str(), text.size(), "message");
    std::int64_t count = 0;
    if (JS_IsException(list) || JS_GetLength(context_, list, &count)) { JS_FreeValue(context_, JS_GetException(context_)); log("a message was not JSON"); count = 0; }
    for (std::int64_t i = 0; i < count; ++i) {
      JSValue item = JS_GetPropertyInt64(context_, list, i);
      const std::string what = part(item, 0), id = part(item, 1);
      if (what == "hello") { for (auto& [name, worker] : workers_) worker->stop(); workers_.clear(); }
      else if (what == "start") start(id, part(item, 2), part(item, 3));
      else if (const auto worker = workers_.find(id); worker == workers_.end()) {}
      else if (what == "post") worker->second->post(part(item, 2));
      else if (what == "stop") workers_.erase(worker);
      if (what != "start" && workers_.empty() && running_) {
        running_ = false;
        log("workers end after " + std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - began_).count()) +
            "ms, " + std::to_string(processor_time() - used_) + "ms of processor, " + std::to_string(wasm::native::most_used() >> 10) + "K of code");
        write_message('W', "0");
      }
      JS_FreeValue(context_, item);
    }
    JS_FreeValue(context_, list);
  }
private:
  std::string part(JSValueConst item, std::uint32_t at) {
    JSValue value = JS_GetPropertyUint32(context_, item, at);
    std::string out;
    std::size_t size;
    if (const char* const text = JS_IsString(value) ? JS_ToCStringLen(context_, &size, value) : nullptr) { out.assign(text, size); JS_FreeCString(context_, text); }
    JS_FreeValue(context_, value);
    return out;
  }
  void start(const std::string& id, std::string script, std::string environment) {
    std::erase_if(workers_, [](const auto& item) { return item.second->ended(); });
    auto worker = std::make_unique<PageWorker>(id, std::move(script), std::move(environment), [](bool line, const std::string& text) { write_message(line ? 'L' : 'P', text); });
    // The id is page.js's own: letters, digits and a dash.
    if (workers_.size() >= kMaxWorkers || !worker->start()) { log("no worker for " + id); write_message('P', "[\"error\",\"" + id + "\",\"The worker could not start\"]"); return; }
    if (!running_) { running_ = true; began_ = std::chrono::steady_clock::now(); used_ = processor_time(); log("workers start"); write_message('W', "1"); }
    workers_[id] = std::move(worker);
  }
  bool running_ = false;
  std::chrono::steady_clock::time_point began_;
  long long used_ = 0;
  JSRuntime* runtime_;
  JSContext* context_;
  std::map<std::string, std::unique_ptr<PageWorker>> workers_;
};

std::vector<std::uint8_t> decoded(const std::string& text, std::size_t from) {
  std::vector<std::uint8_t> out;
  std::uint32_t bits = 0;
  int have = 0;
  for (std::size_t i = from; i < text.size(); ++i) {
    const char c = text[i];
    const int digit = c >= 'A' && c <= 'Z' ? c - 'A' : c >= 'a' && c <= 'z' ? c - 'a' + 26 : c >= '0' && c <= '9' ? c - '0' + 52 : c == '+' ? 62 : c == '/' ? 63 : -1;
    if (digit < 0) continue;
    bits = bits << 6 | static_cast<std::uint32_t>(digit);
    if ((have += 6) >= 8) out.push_back(static_cast<std::uint8_t>(bits >> (have -= 8)));
  }
  return out;
}
}

int main() {
#ifdef _WIN32
  _setmode(0, _O_BINARY);
  _setmode(1, _O_BINARY);
#else
  std::signal(SIGPIPE, SIG_IGN);
  // Small messages leave at once instead of waiting for the answer to the one before.
  const int on = 1;
  setsockopt(1, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
#endif
  give_way();
  Workers workers;
  if (!workers.ready()) return 1;
  std::string message;
  for (std::uint32_t size; read_all(reinterpret_cast<char*>(&size), sizeof size) && size && size <= kMaxMessage;) {
    message.resize(size);
    if (!read_all(message.data(), size)) break;
    if (message[0] == 'M') {
      std::string how = "as asked";
      const bool native = message == "Mnative" && wasm::native::start(how);
      log((native ? "code for the processor: " : "interpreted: ") + how);
      write_message('N', native ? "1" : "0");
    }
    if (message[0] == 'X') workers.take(message.substr(1));
    if (message[0] == '?') {
      std::string problem;
      try { wasm::compile(decoded(message, 1)); } catch (const std::exception& error) { problem = error.what(); }
      write_message('?', problem);
    }
  }
  // The app is gone or has closed the page: whatever still runs goes too.
  _exit(0);
}
