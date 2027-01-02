// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The app's bridge to the page's workers (native/ps5/page_workers.cpp) with the real program at its other
// end; the payload loader here is a fork. Arguments: the program, page_worker_test.js.
#include "async_log.hpp"
#include "page_workers.hpp"
#include "payload_loader.hpp"
#include <atomic>
#include <chrono>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <mutex>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <signal.h>
#include <string>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

namespace {
using Clock = std::chrono::steady_clock;
std::mutex log_mutex;
std::string logged, token;
std::atomic<int> child{0}, loader_delay{0}; // milliseconds
std::atomic<bool> loader_missing{false}, native_breaks{false};
std::string asked; // what each program was told first: N for code for the processor, P for plain
const char* program;
int failed = 0;

double since(Clock::time_point start) { return std::chrono::duration<double, std::milli>(Clock::now() - start).count(); }
void check(const char* what, bool good, const std::string& got = "") {
  std::printf("%s %s %s\n", good ? "ok  " : "FAIL", what, good ? "" : got.substr(0, 400).c_str());
  failed += !good;
}
bool log_has(const char* text) { std::lock_guard lock(log_mutex); return logged.find(text) != std::string::npos; }
void clear_log() { std::lock_guard lock(log_mutex); logged.clear(); }

// JavaScript's length of a UTF-8 text.
std::size_t units(const std::string& text) {
  std::size_t count = 0;
  for (const char c : text) count += ((static_cast<unsigned char>(c) & 0xc0) != 0x80) + (static_cast<unsigned char>(c) >= 0xf0);
  return count;
}
// What say() in page.js does.
std::string say(const std::string& text) { return page_workers::answer(token + std::to_string(units(text)) + ":" + text); }
void open() {
  page_workers::open();
  const std::string script = page_workers::script("start");
  const std::size_t at = script.rfind("(\"") + 2;
  token = script.substr(at, script.find('"', at) - at);
}
std::string until(const char* wanted, int limit = 8000) {
  std::string all;
  for (const auto start = Clock::now(); since(start) < limit && all.find(wanted) == std::string::npos; usleep(2000)) all += say("");
  return all;
}
bool ended(int pid) {
  for (const auto start = Clock::now(); since(start) < 2000; usleep(2000)) if (waitpid(pid, nullptr, WNOHANG) == pid) return true;
  return false;
}
std::string quoted(const std::string& text) {
  std::string out = "\"";
  for (const char c : text) {
    if (c == '"' || c == '\\') out += '\\';
    if (c == '\n') out += "\\n"; else if (c != '\r') out += c;
  }
  return out + '"';
}
std::string started(const char* id, const std::string& source) {
  return std::string("[\"start\",\"") + id + "\"," + quoted(source) + "," +
         quoted(std::string("{\"id\":\"") + id + "\",\"name\":\"n\",\"location\":\"blob:x\",\"origin\":\"https://x\",\"navigator\":{\"hardwareConcurrency\":8}}") + "]";
}
}

void async_log::write(const char* format, ...) {
  char line[600];
  va_list values;
  va_start(values, format);
  std::vsnprintf(line, sizeof line, format, values);
  va_end(values);
  std::lock_guard lock(log_mutex);
  logged += std::string(line) + "\n";
}

namespace payload_loader {
int send(const char*, const std::string& request, int timeout_us, const char*, std::string& error) {
  usleep(static_cast<useconds_t>(loader_delay * 1000));
  if (loader_missing) { error = "no loader"; return -1; }
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  socklen_t size = sizeof address;
  const int server = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0), ours = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (bind(server, reinterpret_cast<sockaddr*>(&address), size) || listen(server, 1) || getsockname(server, reinterpret_cast<sockaddr*>(&address), &size) ||
      connect(ours, reinterpret_cast<sockaddr*>(&address), size)) std::abort();
  const int theirs = accept(server, nullptr, nullptr);
  ::close(server);
  const bool native = request.find("Mnative") != std::string::npos;
  { std::lock_guard lock(log_mutex); asked += native ? 'N' : 'P'; }
  const int pid = fork();
  if (!pid) {
    if (native && native_breaks) _exit(9);
    dup2(theirs, 0);
    dup2(theirs, 1);
    ::close(theirs);
    execl(program, program, nullptr);
    _exit(9);
  }
  ::close(theirs);
  child = pid;
  receive_timeout(ours, timeout_us);
  if (!request.empty()) write(ours, request.data(), request.size());
  return ours;
}
int receive(int socket, char* data, std::size_t size) { return static_cast<int>(recv(socket, data, size, 0)); }
bool write(int socket, const char* data, std::size_t size) {
  while (size) {
    const auto count = ::send(socket, data, size, MSG_NOSIGNAL);
    if (count <= 0) return false;
    data += count;
    size -= static_cast<std::size_t>(count);
  }
  return true;
}
void receive_timeout(int socket, int timeout_us) { const timeval time{timeout_us / 1000000, timeout_us % 1000000}; setsockopt(socket, SOL_SOCKET, SO_RCVTIMEO, &time, sizeof time); }
void no_delay(int socket) { const int on = 1; setsockopt(socket, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on); }
void close(int socket) { ::close(socket); }
}

int main(int count, char** values) {
  if (count != 3) return 2;
  program = values[1];
  std::ifstream file(values[2], std::ios::binary);
  const std::string scope_test{std::istreambuf_iterator<char>(file), {}};
  const std::string twice = "[\"hello\"]," + started("a-1", "onmessage = e => { new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); postMessage(e.data * 2); };");

  // Code for the processor may not survive on some console: then the program is started again without it. In
  // a process of its own, because that is remembered.
  if (const int apart = fork(); !apart) {
    native_breaks = true;
    open();
    say("X[" + twice + ",[\"post\",\"a-1\",\"21\"]]");
    const std::string answer = until("message");
    check("a program that breaks at its start is started again, interpreted", answer == R"([["message","a-1","42"]])" && asked == "NP" && log_has("again without"), answer + asked);
    open();
    say("X[" + twice + ",[\"post\",\"a-1\",\"2\"]]");
    check("and so are the next ones", until("message").find("\"4\"") != std::string::npos && asked == "NPP", asked);
    page_workers::stop();
    std::fflush(stdout);
    _exit(failed);
  } else {
    int status = 0;
    waitpid(apart, &status, 0);
    failed += status != 0;
  }

  loader_delay = 150;
  open();
  check("only its own prompts", page_workers::mine(token + "0:") && !page_workers::mine("hello") && !page_workers::mine(""));
  auto start = Clock::now();
  check("a module checked before the program is there is not waited for", say("?AAAA").empty() && since(start) < 50);
  say("X[" + twice + ",[\"post\",\"a-1\",\"21\"]]");
  std::string got = until("message");
  check("what was sent before it was there arrives", got == R"([["message","a-1","42"]])", got);
  check("with code for the processor", asked == "N" && log_has("code for the processor"), asked);
  check("the app hears that workers run", page_workers::working());
  check("a module that is one, and two that are not", say("?AGFzbQEAAAA=").empty() && !say("?AGFzbQEAAAAB").empty() && !say("?").empty());
  say("X[" + started("t-1", scope_test) + "]");
  got = until("t-1");
  check("the worker's scope", got.find("ALL-OK") != std::string::npos, got);

  // A prompt cut on the way, with letters of one to four bytes.
  const std::string text = R"(X[["post","a-1","\")" + std::string(9000, '7') + "\xC3\xA8\xE2\x82\xAC\xF0\x9F\x98\x80" + R"(\""]])";
  check("a cut message is noticed", page_workers::answer(token + std::to_string(units(text)) + ":" + text.substr(0, 2000)) == "short");
  for (std::size_t i = 0; i < text.size(); i += 4000) page_workers::answer(token + "+" + text.substr(i, 4000));
  check("and taken in pieces", page_workers::answer(token + std::to_string(units(text)) + ":") != "short");
  got = until("message");
  check("whole", got.find("a-1") != std::string::npos, got);

  kill(child, SIGKILL);
  ended(child);
  got = until("gone", 3000);
  check("the page hears that the program ended", got == R"([["gone"]])", got);
  check("and none works any more", !page_workers::working());
  say("X[" + twice + ",[\"post\",\"a-1\",\"4\"]]");
  got = until("message");
  check("a page opened again gets another", got == R"([["message","a-1","8"]])", got);
  check("without code for the processor, which may be why the last one ended", asked == "NP", asked);
  const int second = child;
  page_workers::close();
  check("closing the page ends it", ended(second) && !page_workers::working());

  clear_log();
  loader_missing = true;
  loader_delay = 0;
  open();
  got = until("gone", 2000);
  check("no loader: the page hears it, and the log", got == R"([["gone"]])" && log_has("no loader"), got);
  loader_missing = false;

  clear_log();
  open();
  for (start = Clock::now(); since(start) < 4000 && !log_has("cores"); usleep(2000)) {}
  say("X[[\"hello\"]," + started("b-1", "for (;;);") + "]");
  usleep(100000);
  start = Clock::now();
  say(R"(X[["stop","b-1"]])");
  check("an endless worker stops", say("?AGFzbQEAAAA=").empty() && since(start) < 300);
  for (start = Clock::now(); since(start) < 2000 && page_workers::working(); usleep(2000)) {}
  check("and the app hears that none is left", !page_workers::working());
  say("X[" + started("c-1", "throw new Error('boom');") + "]");
  got = until("boom", 3000);
  check("a worker's error arrives", got.find(R"(["error","c-1")") != std::string::npos, got);
  say("Xnot json");
  check("nonsense changes nothing", say("?AGFzbQEAAAA=").empty() && until("gone", 50).empty());

  const int third = child;
  loader_delay = 200;
  for (int i = 0; i < 5; ++i) { open(); page_workers::close(); }
  page_workers::stop();
  check("opened and closed in a hurry", ended(third) && !page_workers::mine(token));
  std::printf(failed ? "%d failed\n" : "page workers: all passed\n", failed);
  if (failed) std::printf("%s", logged.c_str());
  return failed != 0;
}
