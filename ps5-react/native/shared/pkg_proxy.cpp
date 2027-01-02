// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "pkg_proxy.hpp"
#include "archive_http.hpp"
#include "archive_reader.hpp"
#include "pkg_proxy_archive.hpp"
#include "pkg_http.hpp"
#include "network.hpp"
#include "thread_name.hpp"
#include "worker_thread.hpp"
#include <arpa/inet.h>
#include <algorithm>
#include <atomic>
#include <cctype>
#include <cerrno>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <curl/curl.h>
#include <exception>
#include <fcntl.h>
#include <list>
#include <map>
#include <memory>
#include <mutex>
#include <netinet/in.h>
#include <new>
#include <poll.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <thread>
#include <unistd.h>
#include <vector>
#ifdef __APPLE__
#include <stdlib.h>
#else
#include <openssl/rand.h>
#endif

namespace pkg_proxy {
namespace {
using Clock = std::chrono::steady_clock;
#ifdef MSG_NOSIGNAL
constexpr int kSendFlags = MSG_NOSIGNAL;
#else
constexpr int kSendFlags = 0;
#endif
// The console's queue opens a few connections per package and keeps them open between ranges; past
// this it is asked to come back.
constexpr unsigned kMaxConnections = 32;
// A request line and its headers; the console's are a few hundred bytes.
constexpr std::size_t kMaxRequest = 8192;
// The first requests of each link are logged, so app.log shows how the console asks; the rest are not.
constexpr unsigned kLoggedRequests = 6;
// A served file is read and sent in pieces of this size, so one range never holds more in memory.
constexpr std::size_t kFileChunk = 1u << 20;

// The origin connections of one link, as many as a download inside Overdrive opens; the app asks for
// fewer where the host or the player's own setting wants it.
constexpr unsigned kMostJobs = 64;

enum class PackageSourceKind { RemotePkg, DirectPkg, ArchivePkg };

struct Link {
  PackageSourceKind source_kind = PackageSourceKind::RemotePkg;
  std::string archive_entry;
  std::string url;
  std::string path;  // a local file served in place of `url`
  std::vector<std::string> headers;
  std::string tag;  // the first eight characters of the token, for the log
  std::uint64_t total = 0;
  std::atomic<std::uint64_t> delivered{0};
  std::mutex coverage_mutex;
  pkg_http::Coverage coverage;
  std::atomic<std::uint64_t> unique{0};
  std::atomic<unsigned> requests{0};
  std::atomic<std::uint64_t> gets{0}, asked{0};  // GET requests and the bytes they asked for
  std::atomic<std::int64_t> last{0};  // Clock ticks of the last request
  // Read-ahead (see the ring below); everything here is reachable only through `ring_mutex`.
  std::mutex ring_mutex;
  std::condition_variable ring_cv;
  std::unique_ptr<char[]> ring;  // `ring_bytes`, or nothing while the ring is asleep
  std::uint64_t ring_bytes = 0;  // the byte at file offset `n` sits at n % ring_bytes
  std::uint64_t base = 0;    // the file offset the window starts at
  std::uint64_t have = 0;    // bytes valid from base, contiguous
  std::uint64_t filled = 0;  // bytes from base claimed by chunks, always >= have
  unsigned generation = 0;   // bumped when the window starts again: older chunks are dropped
  bool filling = false;      // a ring thread is running
  bool stream = false;       // filled by one long request (stream_loop), chosen when the ring starts
  unsigned strays = 0;       // ranges in a row far from the window of a streamed link
  bool broken = false;       // reading ahead failed: requests go to the origin until `retry_at`
  std::int64_t retry_at = 0;
  unsigned waiting = 0;      // requests waiting for their range: the console is not quiet
  std::atomic<unsigned> connections{kMostJobs};  // the most origin connections for this link
  std::atomic<unsigned> refused{0};  // the status of an origin that no longer gives the file (an expired link)
  std::string notice;  // what the helper tells the player then; under `mutex`
};
struct Connection {
  int fd = -1;
  bool loopback = false;  // the peer is this console: only it may use the control commands
  std::atomic<bool> done{false};
  WorkerThread thread;
};

std::mutex mutex;
std::map<std::string, std::shared_ptr<Link>> links;
std::list<std::unique_ptr<Connection>> connections;
WorkerThread acceptor;
int listener = -1;
std::uint16_t port = 0;
std::atomic<bool> stopping{false};
std::mutex rings_mutex;
std::condition_variable rings_cv;
unsigned rings_running = 0;
std::uint64_t ring_size = 32u << 20;  // the window of each link; the helper takes more (start)
std::string control;  // the control commands' secret; empty in the app, where nothing else asks
std::atomic<std::int64_t> touched{0};

std::int64_t ticks() { return Clock::now().time_since_epoch().count(); }

void log(const std::string& line) { network::platform_log(("pkg-proxy: " + line).c_str()); }

bool send_all(int fd, const char* data, std::size_t size) {
  while (size) {
    const auto count = send(fd, data, size, kSendFlags);
    if (count < 0 && errno == EINTR) continue;
    if (count <= 0) return false;
    data += count;
    size -= static_cast<std::size_t>(count);
  }
  return true;
}

bool safe_archive_path(const std::string& path, std::string& error) {
  if (path.empty() || path[0] != '/' || path.size() >= 4096 ||
      path.find('\0') != std::string::npos) {
    error = "the archive path must be absolute";
    return false;
  }
  for (std::size_t start = 1; start <= path.size();) {
    auto end = path.find('/', start);
    if (end == std::string::npos) end = path.size();
    const std::string part = path.substr(start, end - start);
    if (part.empty() || part == "." || part == "..") {
      error = "the archive path must not contain empty, . or .. parts";
      return false;
    }
    start = end + 1;
  }
  struct stat info{};
  if (lstat(path.c_str(), &info) != 0 || !S_ISREG(info.st_mode)) {
    error = "the archive is not a regular file";
    return false;
  }
  const int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
  if (fd < 0) {
    error = "the archive cannot be opened: " + std::string(std::strerror(errno));
    return false;
  }
  struct stat opened{};
  const bool regular = fstat(fd, &opened) == 0 && S_ISREG(opened.st_mode) &&
                       opened.st_dev == info.st_dev && opened.st_ino == info.st_ino;
  close(fd);
  if (!regular) {
    error = "the archive path changed while it was being checked";
    return false;
  }
  return true;
}

bool safe_archive_entry(const std::string& entry) {
  if (entry.empty() || entry.size() > 1024 || entry.front() == '/' ||
      entry.find_first_of("\r\n") != std::string::npos ||
      entry.find('\0') != std::string::npos) return false;
  for (std::size_t start = 0; start <= entry.size();) {
    auto end = entry.find('/', start);
    if (end == std::string::npos) end = entry.size();
    const std::string part = entry.substr(start, end - start);
    if (part.empty() || part == "." || part == "..") return false;
    start = end + 1;
  }
  return true;
}

bool valid_content_id(const unsigned char* id) {
  for (std::size_t i = 0; i < 36; ++i) {
    const char c = static_cast<char>(id[i]);
    if (i == 6 || i == 16 || i == 19) {
      if (c != (i == 16 ? '_' : '-')) return false;
    } else if (!((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9'))) {
      return false;
    }
  }
  return true;
}

bool valid_pkg_header(const ArchiveSource& source, std::string& error) {
  constexpr std::size_t kHeaderBytes = 0x40 + 36;
  if (source.total < kHeaderBytes) {
    error = "the selected archive entry is too small to be a PKG";
    return false;
  }
  std::vector<unsigned char> header;
  if (!archive_reader::read_range(source.archive_path, source.entry_name, 0,
                                  kHeaderBytes, header, error)) return false;
  if (header.size() != kHeaderBytes) {
    error = "the selected archive entry has a truncated PKG header";
    return false;
  }
  const bool ps4 = header[0] == 0x7f && header[1] == 'C' &&
                   header[2] == 'N' && header[3] == 'T';
  const bool ps5 = header[0] == 0x7f && header[1] == 'F' &&
                   header[2] == 'I' && header[3] == 'H';
  if (!ps4 && !ps5) {
    error = "the selected archive entry is not a PKG";
    return false;
  }
  if (ps4 && !valid_content_id(header.data() + 0x40)) {
    error = "the selected PS4 PKG has an invalid content ID";
    return false;
  }
  return true;
}

// Every answer carries what the console's downloader expects of a package origin. A package's own
// answers keep the connection open for the console's next range; an error closes it.
constexpr const char* kCommon = "Accept-Ranges: bytes\r\nCache-Control: no-store\r\n";

bool reply_text(int fd, int status, const char* reason, const std::string& body) {
  char head[300];
  const int size = std::snprintf(head, sizeof head, "HTTP/1.1 %d %s\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: %zu\r\n\r\n",
                                 status, reason, body.size());
  return send_all(fd, head, static_cast<std::size_t>(size)) && send_all(fd, body.data(), body.size());
}

bool reply(int fd, int status, const char* reason, const char* extra = "") {
  char head[300];
  const int size = std::snprintf(head, sizeof head, "HTTP/1.1 %d %s\r\n%s%sConnection: close\r\nContent-Length: 0\r\n\r\n", status, reason, kCommon, extra);
  return send_all(fd, head, static_cast<std::size_t>(size));
}

// The request line and headers, up to the blank line, from what the connection holds (`pending`, which
// keeps whatever follows); false when the client hangs up, stays quiet or sends too much.
bool read_request(int fd, std::string& pending, std::string& out, int wait_ms) {
  char buffer[4096];
  for (;;) {
    const auto end = pending.find("\r\n\r\n");
    if (end != std::string::npos) {
      out = pending.substr(0, end + 4);
      pending.erase(0, end + 4);
      return true;
    }
    pollfd ready{fd, POLLIN, 0};
    if (stopping || poll(&ready, 1, wait_ms) <= 0) return false;
    const auto count = recv(fd, buffer, sizeof buffer, 0);
    if (count <= 0 || pending.size() + static_cast<std::size_t>(count) > kMaxRequest) return false;
    pending.append(buffer, static_cast<std::size_t>(count));
  }
}

// One pool of origin connections, TLS sessions and names for every request, so a console asking range
// after range does not pay a new TCP and TLS handshake for each: with a fresh one per range the console
// took 2.4 MB/s (2026-10-25).
std::mutex share_locks[CURL_LOCK_DATA_LAST];
CURLSH* origin_pool() {
  static CURLSH* pool = [] {
    CURLSH* made = curl_share_init();
    if (!made) return made;
    curl_share_setopt(made, CURLSHOPT_LOCKFUNC, +[](CURL*, curl_lock_data data, curl_lock_access, void*) { share_locks[data].lock(); });
    curl_share_setopt(made, CURLSHOPT_UNLOCKFUNC, +[](CURL*, curl_lock_data data, void*) { share_locks[data].unlock(); });
    curl_share_setopt(made, CURLSHOPT_SHARE, CURL_LOCK_DATA_DNS);
    curl_share_setopt(made, CURLSHOPT_SHARE, CURL_LOCK_DATA_SSL_SESSION);
    curl_share_setopt(made, CURLSHOPT_SHARE, CURL_LOCK_DATA_CONNECT);
    return made;
  }();
  return pool;
}

// The value of `name` (lower case) among the request's headers, empty when it has none.
std::string header(const std::string& request, const char* name) {
  std::size_t at = request.find("\r\n");
  while (at != std::string::npos && at + 2 < request.size()) {
    const auto start = at + 2, end = request.find("\r\n", start);
    const auto colon = request.find(':', start);
    if (end == std::string::npos || end == start) break;
    if (colon != std::string::npos && colon < end) {
      std::string key = request.substr(start, colon - start);
      for (auto& c : key) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
      if (key == name) {
        auto value = request.substr(colon + 1, end - colon - 1);
        while (!value.empty() && value.front() == ' ') value.erase(0, 1);
        return value;
      }
    }
    at = end;
  }
  return {};
}

// "bytes=<first>-<last>" or "bytes=<first>-": one range inside the file. Several ranges or a suffix
// range ("bytes=-500") are answered with the whole file, which HTTP allows.
bool parse_range(const std::string& value, std::uint64_t total, std::uint64_t& first, std::uint64_t& last) {
  unsigned long long a = 0, b = 0;
  char tail = 0;
  if (std::sscanf(value.c_str(), "bytes=%llu-%llu%c", &a, &b, &tail) == 2) { first = a; last = b; }
  else if (std::sscanf(value.c_str(), "bytes=%llu-%c", &a, &tail) == 1) { first = a; last = total - 1; }
  else return false;
  if (last >= total) last = total - 1;
  return first <= last;
}

// ---- Read-ahead ------------------------------------------------------------
// The console's queue asks ~5 MiB ranges one after another on a single connection, so a
// pass-through carries one origin stream: the console crawled at 1.4 MB/s where the app's own
// connections reach 11 MB/s (2026-10-25). A range is fetched ahead by many origin connections into a
// fixed ring and handed over only once it is whole, so its Content-Length can never be short. A chunk
// that fails is asked again, for what it still misses, on fewer connections; until 1.2.0 the first
// failure of a download sent all the rest of it through that single stream. What cannot be helped (no
// memory, a refused link, a range too wide for the ring, a wait that runs too long) still falls back
// to the pass-through below, and reading ahead is tried again later.
constexpr std::uint64_t kHelperRing = 96u << 20;     // the helper has its own memory; the app's heap is small
constexpr std::uint64_t kLeastRing = 16u << 20;      // no smaller window is worth its connections
constexpr std::uint64_t kWidestRange = 8u << 20;     // a wider range is not what the console's queue asks
constexpr std::uint64_t kLeastChunk = 512u << 10, kMostChunk = 4u << 20;  // one origin request
constexpr unsigned kFirstJobs = 8;             // connections a window starts with; each quick chunk adds one
constexpr unsigned kLeastJobs = 4;             // ... and what a struggling origin is brought down to
constexpr unsigned kChunkQuiet = 2;            // ... while the console has gone quiet
constexpr unsigned kChunkTries = 12;           // failures of one chunk before the ring gives up
constexpr std::int64_t kQuietMs = 5000;        // silence that means a slow console, not a gap
constexpr std::int64_t kStallMs = 6000;        // a chunk with no byte in this long takes a new connection
constexpr int kRingWaitMs = 20000;             // a range not whole in this long is passed through
constexpr std::int64_t kRingIdleMs = 60000;    // the ring is freed after this much silence
// A link given one connection is read as one long request, which waits while the window is full: some
// hosts count requests, not bytes (TorBox's CDN answers 429 for five minutes after 550 to 780 of them),
// and the console's 5 to 10 MiB ranges alone would pass that within a few gigabytes.
constexpr std::uint64_t kStreamRange = 32u << 20;    // the widest range such a window answers
constexpr std::uint64_t kStreamAhead = 32u << 20;    // a range this far past the window is worth waiting for
constexpr std::int64_t kStreamStallMs = 20000;       // no byte in this long: ask again from there
constexpr std::int64_t kRestMs = 30000, kRefusedRestMs = 300000;  // before reading ahead is tried again

std::int64_t ms_since(std::int64_t then) {
  return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::duration(ticks() - then)).count();
}
std::int64_t in_ms(std::int64_t ms) {
  return ticks() + std::chrono::duration_cast<Clock::duration>(std::chrono::milliseconds(ms)).count();
}

// Counts a request that waits for its range; made and ended under `ring_mutex`.
struct Waiting {
  Link& link;
  explicit Waiting(Link& to) : link(to) { ++link.waiting; }
  ~Waiting() { --link.waiting; }
};

// Names and TLS sessions only: a multi handle keeps its own connections, and libcurl does not support
// sharing those between threads that run at the same time.
CURLSH* ring_pool() {
  static std::mutex locks[CURL_LOCK_DATA_LAST];
  static CURLSH* pool = [] {
    CURLSH* made = curl_share_init();
    if (!made) return made;
    curl_share_setopt(made, CURLSHOPT_LOCKFUNC, +[](CURL*, curl_lock_data data, curl_lock_access, void*) { locks[data].lock(); });
    curl_share_setopt(made, CURLSHOPT_UNLOCKFUNC, +[](CURL*, curl_lock_data data, void*) { locks[data].unlock(); });
    curl_share_setopt(made, CURLSHOPT_SHARE, CURL_LOCK_DATA_DNS);
    curl_share_setopt(made, CURLSHOPT_SHARE, CURL_LOCK_DATA_SSL_SESSION);
    return made;
  }();
  return pool;
}

struct RingJob {
  CURL* easy = nullptr;             // nothing while it waits for `not_before`
  curl_slist* headers = nullptr;
  pkg_http::Response response;
  ~RingJob() { curl_slist_free_all(headers); }
  Link* link = nullptr;
  std::uint64_t file_offset = 0;    // where in the file this chunk starts
  std::size_t length = 0, got = 0;  // `got` is written under the link's ring_mutex
  std::size_t from = 0;             // where in the chunk the present request starts
  unsigned generation = 0;          // the window it was asked for
  unsigned tries = 0;
  std::int64_t not_before = 0, began = 0, moved = 0;  // Clock ticks
  bool done = false;
  bool stream = false, paused = false;  // one long request (stream_loop), and whether it waits for room
  bool matches() const { return response.matches(file_offset + from, file_offset + length - 1, link->total); }
};

// Writes one origin chunk at its place in the ring, which wraps around.
std::size_t ring_body(char* data, std::size_t size, std::size_t count, void* user) {
  auto& job = *static_cast<RingJob*>(user);
  Link& link = *job.link;
  const std::size_t length = size * count;
  if (!job.matches()) return 0;
  std::lock_guard lock(link.ring_mutex);
  if (job.generation != link.generation || job.got + length > job.length) return 0;
  const std::uint64_t at = job.file_offset + job.got;
  if (at < link.base || at + length > link.base + link.ring_bytes) return 0;
  const std::size_t start = static_cast<std::size_t>(at % link.ring_bytes);
  const std::size_t head = std::min(length, static_cast<std::size_t>(link.ring_bytes) - start);
  std::memcpy(link.ring.get() + start, data, head);
  std::memcpy(link.ring.get(), data + head, length - head);
  job.got += length;
  job.moved = ticks();
  return length;
}

// Writes the one long request of a streamed link after what the window holds; without room for this
// piece the request waits, and libcurl brings the piece again once stream_loop lets it go on.
std::size_t stream_body(char* data, std::size_t size, std::size_t count, void* user) {
  auto& job = *static_cast<RingJob*>(user);
  Link& link = *job.link;
  const std::size_t length = size * count;
  if (!job.matches()) return 0;
  std::lock_guard lock(link.ring_mutex);
  if (job.generation != link.generation || job.got + length > job.length) return 0;
  if (link.have + length > link.ring_bytes) { job.paused = true; return CURL_WRITEFUNC_PAUSE; }
  const std::size_t start = static_cast<std::size_t>((job.file_offset + job.got) % link.ring_bytes);
  const std::size_t head = std::min(length, static_cast<std::size_t>(link.ring_bytes) - start);
  std::memcpy(link.ring.get() + start, data, head);
  std::memcpy(link.ring.get(), data + head, length - head);
  job.got += length;
  job.moved = ticks();
  link.have += length;
  link.filled = link.have;
  link.ring_cv.notify_all();
  return length;
}

void end_request(CURLM* multi, RingJob& job) {
  if (!job.easy) return;
  curl_multi_remove_handle(multi, job.easy);
  curl_easy_cleanup(job.easy);
  job.easy = nullptr;
  curl_slist_free_all(job.headers);
  job.headers = nullptr;
}

void drop_jobs(CURLM* multi, std::deque<std::unique_ptr<RingJob>>& jobs) {
  for (auto& job : jobs) end_request(multi, *job);
  jobs.clear();
}

// Asks the origin for what a chunk still misses.
bool begin_request(CURLM* multi, RingJob& job) {
  Link& link = *job.link;
  job.response = {};
  job.from = job.got;
  job.began = job.moved = ticks();
  job.easy = curl_easy_init();
  bool ok = job.easy && network::configure_transport(job.easy, link.url, link.headers.empty());
  for (const auto& header : link.headers) {
    auto* appended = ok ? curl_slist_append(job.headers, header.c_str()) : nullptr;
    if (!appended) { ok = false; break; }
    job.headers = appended;
  }
  const auto set = [&](CURLoption option, auto value) { ok = ok && curl_easy_setopt(job.easy, option, value) == CURLE_OK; };
  set(CURLOPT_HTTPHEADER, job.headers);
  set(CURLOPT_HEADERFUNCTION, +[](char* data, std::size_t size, std::size_t count, void* user) -> std::size_t {
    static_cast<RingJob*>(user)->response.header(std::string_view(data, size * count)); return size * count;
  });
  set(CURLOPT_HEADERDATA, &job);
  if (CURLSH* pool = ring_pool()) set(CURLOPT_SHARE, pool);
  char span[64];
  std::snprintf(span, sizeof span, "%llu-%llu", static_cast<unsigned long long>(job.file_offset + job.from),
                static_cast<unsigned long long>(job.file_offset + job.length - 1));
  set(CURLOPT_RANGE, span);
  set(CURLOPT_WRITEFUNCTION, job.stream ? stream_body : ring_body);
  if (job.stream) {
    // It lasts as long as the package, and alone it has to fill the line: a wider window than the many
    // connections of the other links get. A system that refuses it keeps its own.
    set(CURLOPT_TIMEOUT, 0L);
    set(CURLOPT_SOCKOPTFUNCTION, +[](void*, curl_socket_t fd, curlsocktype) -> int {
      int window = 2 * 1024 * 1024;
      setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &window, sizeof window);
      return CURL_SOCKOPT_OK;
    });
  }
  set(CURLOPT_WRITEDATA, &job);
  set(CURLOPT_NOPROGRESS, 0L);
  set(CURLOPT_XFERINFOFUNCTION, +[](void*, curl_off_t, curl_off_t, curl_off_t, curl_off_t) -> int { return stopping ? 1 : 0; });
  if (ok && curl_multi_add_handle(multi, job.easy) == CURLM_OK) return true;
  if (job.easy) curl_easy_cleanup(job.easy);
  job.easy = nullptr;
  curl_slist_free_all(job.headers);
  job.headers = nullptr;
  return false;
}

// Expired, gone, or the wrong bytes: asking again would answer the same.
bool hopeless(const RingJob& job) {
  const int status = job.response.status;
  return status == 200 || (status >= 300 && status < 500 && status != 408 && status != 425 && status != 429) ||
    (status == 206 && !job.matches());
}

// Frees the window; its thread is about to end.
void end_ring(const std::shared_ptr<Link>& link) {
  {
    std::lock_guard lock(link->ring_mutex);
    link->ring.reset();
    link->base = link->have = link->filled = 0;
    ++link->generation;
    link->filling = false;
    link->ring_cv.notify_all();
  }
  std::lock_guard lock(rings_mutex);
  --rings_running;
  rings_cv.notify_all();  // under the lock: stop() may be the last thing this process does
}

// Keeps the window of a streamed link full with one request for all the rest of the package. A request
// that ends early goes on from its last byte; only a jump of the console starts another one elsewhere.
void stream_loop(std::shared_ptr<Link> link) {
  name_thread("pkg-stream");
  CURLM* multi = curl_multi_init();
  std::unique_ptr<RingJob> job;
  unsigned gen = 0, tries = 0, asked = 0;
  std::int64_t not_before = 0;
  // The caller holds `ring_mutex`.
  const auto give_up = [&](const std::string& why, std::int64_t rest) {
    log(link->tag + " read-ahead stopped (" + why + "); request by request for the next " + std::to_string(rest / 1000) + " s");
    link->broken = true;
    link->retry_at = in_ms(rest);
    link->ring_cv.notify_all();
  };
  const auto again = [&](const std::string& why, std::int64_t after) {
    if (job->got > job->from) tries = 0;  // it brought something: not the same failure over and over
    end_request(multi, *job);
    job.reset();
    if (after > kRingWaitMs) { give_up(why, std::min<std::int64_t>(after, 3600000)); return; }
    if (++tries >= kChunkTries) { give_up(why, kRestMs); return; }
    not_before = in_ms(std::max(after, std::min<std::int64_t>(500LL << (tries - 1), 4000)));
    if (asked <= 5 || asked % 20 == 0) log(link->tag + " asking for the rest again (" + why + "), " + std::to_string(asked) + " requests so far");
  };
  while (multi && !stopping) {
    bool idle = false, go_on = false;
    {
      std::unique_lock lock(link->ring_mutex);
      if (gen != link->generation) {
        if (job) end_request(multi, *job);
        job.reset();
        gen = link->generation;
        tries = 0;
      }
      const std::uint64_t room = link->ring_bytes - link->have;
      const std::uint64_t next = link->base + link->have;
      if (job && job->paused) {
        // Not for every range the console takes: a quarter of the window at a time.
        if (room >= link->ring_bytes / 4) { job->paused = false; job->moved = ticks(); go_on = true; }
      } else if (job && ms_since(job->moved) > kStreamStallMs) again("no data", 0);
      if (!job && !link->broken && next < link->total && room >= link->ring_bytes / 4 && ticks() >= not_before) {
        job = std::make_unique<RingJob>();
        job->link = link.get();
        job->stream = true;
        job->file_offset = next;
        job->length = static_cast<std::size_t>(link->total - next);
        job->generation = gen;
        ++asked;
        if (!begin_request(multi, *job)) { job.reset(); give_up("no memory for a request", kRestMs); }
      }
      const auto silent = link->waiting ? 0 : ms_since(link->last);
      if (link->broken || silent > kRingIdleMs) idle = true;
      else if (!job) link->ring_cv.wait_for(lock, std::chrono::milliseconds(50));
    }
    if (idle) break;
    if (!job) continue;
    // Outside the lock: it may bring the piece that was waiting, and stream_body takes the lock.
    if (go_on) curl_easy_pause(job->easy, CURLPAUSE_CONT);
    int active = 0;
    curl_multi_perform(multi, &active);
    curl_multi_poll(multi, nullptr, 0, 50, nullptr);
    int queued = 0;
    while (CURLMsg* message = curl_multi_info_read(multi, &queued)) {
      if (message->msg != CURLMSG_DONE || !job || message->easy_handle != job->easy) continue;
      const CURLcode result = message->data.result;
      std::lock_guard lock(link->ring_mutex);
      if (gen != link->generation) break;  // the console jumped: not an origin failure
      const int status = job->response.status;
      curl_off_t after = 0;
      curl_easy_getinfo(job->easy, CURLINFO_RETRY_AFTER, &after);
      if (job->got == job->length && job->matches()) {
        link->refused = 0;
        end_request(multi, *job);
        job.reset();
      } else if (hopeless(*job)) give_up("HTTP " + std::to_string(status), kRefusedRestMs);
      else again(status >= 400 ? "HTTP " + std::to_string(status) : curl_easy_strerror(result), std::min<std::int64_t>(after, 3600) * 1000);
      break;
    }
  }
  if (multi) {
    if (job) end_request(multi, *job);
    curl_multi_cleanup(multi);
  }
  end_ring(link);
}

// Keeps the window full, sleeps between slides, and frees the ring once the console has been quiet
// long enough. `have` advances only across whole chunks, so what the ring calls valid is always what
// the origin really sent.
void ring_loop(std::shared_ptr<Link> link) {
  name_thread("pkg-ring");
  CURLM* multi = curl_multi_init();
  if (multi) curl_multi_setopt(multi, CURLMOPT_MAXCONNECTS, static_cast<long>(kMostJobs + 8));
  std::deque<std::unique_ptr<RingJob>> jobs;
  unsigned gen = 0, quota = kFirstJobs, retries = 0, peak = 0;
  unsigned good = 0, bad = 0, credit = 0;  // answers since the connections were last lowered
  bool careful = false;                    // lowered once: they grow back slowly
  // The caller holds `ring_mutex`.
  const auto give_up = [&](const std::string& why, std::int64_t rest) {
    log(link->tag + " read-ahead stopped (" + why + "); one connection for the next " + std::to_string(rest / 1000) + " s");
    link->broken = true;
    link->retry_at = in_ms(rest);
    drop_jobs(multi, jobs);
    link->ring_cv.notify_all();
  };
  const auto again = [&](RingJob& job, const std::string& why, bool refused, std::int64_t after) {
    end_request(multi, job);
    ++retries;
    // A host that names a wait longer than the console's patience is left alone that long.
    if (after > kRingWaitMs) { give_up(why, std::min<std::int64_t>(after, 3600000)); return; }
    if (++job.tries >= kChunkTries) { give_up(why, kRestMs); return; }
    job.not_before = in_ms(std::max(after, std::min<std::int64_t>((refused ? 500LL : 100LL) << (job.tries - 1), 2000)));
    // One lost connection says nothing; more than one refusal in five says there are too many.
    if (refused && ++bad >= 3 && bad * 5 > good + bad) {
      quota = std::max(kLeastJobs, std::min(quota, link->connections.load()) * 3 / 4);
      good = bad = credit = 0;
      careful = true;
    }
    if (retries <= 5 || retries % 100 == 0)
      log(link->tag + " asking a piece again (" + why + "), " + std::to_string(retries) + " so far, " + std::to_string(quota) + " connections");
  };
  while (multi && !stopping) {
    bool idle = false;
    {
      std::unique_lock lock(link->ring_mutex);
      if (gen != link->generation) { drop_jobs(multi, jobs); gen = link->generation; }
      const auto silent = link->waiting ? 0 : ms_since(link->last);
      const unsigned most = std::clamp(link->connections.load(), 1u, kMostJobs);
      const unsigned wanted = std::min(silent > kQuietMs ? kChunkQuiet : quota, most);
      unsigned running = 0;
      // Room for half as many chunks again as there are connections, so one slow chunk at the front
      // does not stop the others.
      const std::uint64_t widest = std::clamp(link->ring_bytes / (most + most / 2 + 1) / 65536 * 65536, kLeastChunk, kMostChunk);
      for (std::size_t i = 0; i < jobs.size() && !link->broken; ++i) {
        RingJob& job = *jobs[i];
        if (job.done) continue;
        if (job.easy && ms_since(job.moved) > (job.got == job.from ? 2 * kStallMs : kStallMs)) again(job, "no data", false, 0);
        if (link->broken) break;
        if (!job.easy && ticks() >= job.not_before && !begin_request(multi, job)) { give_up("no memory for a request", kRestMs); break; }
        ++running;
      }
      while (!link->broken && running < wanted) {
        const std::uint64_t room = link->ring_bytes - link->filled;
        // Small while the window is nearly empty: the console is waiting for its first range.
        const std::uint64_t chunk = std::clamp(link->filled / 8 / 65536 * 65536, kLeastChunk, widest);
        const std::uint64_t left = link->total > link->base + link->filled ? link->total - link->base - link->filled : 0;
        // A sliver of room is left to grow: small requests would only add round trips.
        if (!left || room < std::min(chunk, left)) break;
        auto job = std::make_unique<RingJob>();
        job->link = link.get();
        job->file_offset = link->base + link->filled;
        job->length = static_cast<std::size_t>(std::min(chunk, left));
        job->generation = link->generation;
        if (!begin_request(multi, *job)) { give_up("no memory for a request", kRestMs); break; }
        link->filled += job->length;
        jobs.push_back(std::move(job));
        ++running;
      }
      if (running > peak) {
        if (running / 16 > peak / 16) log(link->tag + " fetching ahead on " + std::to_string(running) + " connections");
        peak = running;
      }
      if (!running) {
        if (link->broken || silent > kRingIdleMs) idle = true;
        else link->ring_cv.wait_for(lock, std::chrono::milliseconds(50));
      }
    }
    if (idle) break;
    int active = 0;
    curl_multi_perform(multi, &active);
    // Also sleeps with no socket to wait on, while every chunk is waiting for its next try.
    if (!jobs.empty()) curl_multi_poll(multi, nullptr, 0, 50, nullptr);
    int queued = 0;
    while (CURLMsg* message = curl_multi_info_read(multi, &queued)) {
      if (message->msg != CURLMSG_DONE) continue;
      CURL* easy = message->easy_handle;
      const CURLcode result = message->data.result;
      std::lock_guard lock(link->ring_mutex);
      // A seek intentionally aborts requests from the old window. It is not an origin failure.
      if (gen != link->generation) {
        drop_jobs(multi, jobs);
        gen = link->generation;
        link->ring_cv.notify_all();
        break;
      }
      const auto found = std::find_if(jobs.begin(), jobs.end(), [&](const auto& job) { return job->easy == easy; });
      if (found == jobs.end()) continue;
      RingJob& job = **found;
      const int status = job.response.status;
      curl_off_t after = 0;
      curl_easy_getinfo(easy, CURLINFO_RETRY_AFTER, &after);
      if (job.got == job.length && job.matches()) {
        end_request(multi, job);
        job.done = true;
        link->refused = 0;
        // Quick chunks open the next connection; ones that crawl share the line among too many.
        const auto took = ms_since(job.began);
        ++good;
        if (took < 6000 && quota < kMostJobs) { if (!careful || ++credit >= quota) { ++quota; credit = 0; } }
        else if (took > 12000 && quota > kLeastJobs) --quota;
        while (!jobs.empty() && jobs.front()->done) {
          link->have += jobs.front()->length;
          jobs.pop_front();
        }
        link->ring_cv.notify_all();
        continue;
      }
      if (hopeless(job)) {
        give_up("HTTP " + std::to_string(status), kRefusedRestMs);
        break;
      }
      again(job, status >= 400 ? "HTTP " + std::to_string(status) : curl_easy_strerror(result),
            status >= 400 || result == CURLE_COULDNT_CONNECT, std::min<std::int64_t>(after, 3600) * 1000);
      if (link->broken) break;
    }
  }
  if (multi) {
    drop_jobs(multi, jobs);
    curl_multi_cleanup(multi);
  }
  end_ring(link);
}

// Allocates the ring and starts its thread; the caller holds `ring_mutex`.
bool start_ring(const std::shared_ptr<Link>& link) {
  if (link->broken) {
    if (link->filling || ticks() < link->retry_at) return false;
    link->broken = false;
  }
  // Nothrow new: the build has no exceptions, and a ring that cannot be allocated is a range served
  // the old way, not a crash.
  if (!link->ring) {
    for (link->ring_bytes = ring_size; !link->ring && link->ring_bytes >= kLeastRing; ) {
      link->ring.reset(new (std::nothrow) char[static_cast<std::size_t>(link->ring_bytes)]);
      if (!link->ring) link->ring_bytes /= 2;
    }
    if (!link->ring) { link->broken = true; link->retry_at = in_ms(kRestMs); return false; }
  }
  if (!link->filling) {
    link->filling = true;
    link->stream = link->connections.load() == 1;
    link->strays = 0;
    { std::lock_guard lock(rings_mutex); ++rings_running; }
    log(link->tag + " fetching ahead, " + (link->stream ? "as one long request, " : "up to " + std::to_string(link->connections.load()) + " origin connections, ") +
        std::to_string(link->ring_bytes >> 20) + " MiB");
    std::thread(link->stream ? stream_loop : ring_loop, link).detach();
  }
  return true;
}

// 1 when the range was served from the ring, 0 when it has to go to the origin, -1 when sending it
// failed and the connection must close.
int serve_from_ring(const std::shared_ptr<Link>& link, int fd, const char* head, std::size_t head_size,
                    std::uint64_t first, std::uint64_t last) {
  const std::uint64_t length = last - first + 1;
  // AppInst probes the first and last 64 KiB repeatedly. Prefetching for these
  // probes churns connections and cancels useful requests on every seek.
  if (length <= 64 * 1024 || length > kStreamRange) return 0;
  std::unique_lock lock(link->ring_mutex);
  for (int attempt = 0; attempt < 8; ++attempt) {
    if (!start_ring(link)) return 0;
    if (length > (link->stream ? std::min(kStreamRange, link->ring_bytes / 3) : kWidestRange)) return 0;
    // A streamed window keeps a quarter of itself behind the console, whose connections do not ask in
    // order, and waits for what comes soon: starting again elsewhere costs one of the counted requests.
    const std::uint64_t behind = link->stream ? link->ring_bytes / 4 : 0;
    const bool near = link->stream && first >= link->base && first <= link->base + link->have + kStreamAhead &&
      (first <= link->base + link->have || first - link->base + length <= link->ring_bytes);
    if (link->stream && !near && link->have && (link->waiting || ++link->strays < 2)) return 0;
    if (link->stream ? !near : first < link->base || first - link->base > link->filled) {
      // A jump (the queue's first probes, or a seek): the window starts again where it asked.
      link->base = first;
      link->have = link->filled = 0;
      ++link->generation;
      link->ring_cv.notify_all();
    } else if (link->stream || first - link->base <= link->have) {
      // The console has read past this: drop it, so the window keeps room ahead of what it asks.
      // One that waits at the front of a streamed window still lets go of what lies well behind it.
      const std::uint64_t delta = std::min(first - link->base > behind ? first - link->base - behind : 0, link->have);
      link->base += delta;
      link->have -= delta;
      link->filled -= delta;
      if (delta) link->ring_cv.notify_all();
    }
    if (near) link->strays = 0;
    // Otherwise the range starts among the chunks still on their way: waited for like the rest.
    const unsigned gen = link->generation;
    const auto deadline = Clock::now() + std::chrono::milliseconds(kRingWaitMs);
    const auto whole = [&] { return first >= link->base && link->base + link->have >= last + 1; };
    // The window has to reach past the range, the part of a chunk it may leave empty included.
    if (first - link->base + length + (link->stream ? 0 : kMostChunk) > link->ring_bytes) return 0;
    {
      const Waiting waiting(*link);
      while (!whole()) {
        if (link->broken || !link->ring || link->generation != gen || first < link->base) break;
        if (link->ring_cv.wait_until(lock, deadline) == std::cv_status::timeout) return 0;
      }
    }
    if (link->broken) return 0;
    if (link->generation != gen || !link->ring || !whole()) continue;
    // A whole range, from memory: the answer cannot be short, and the connection stays open for the
    // console's next range.
    const std::size_t start = static_cast<std::size_t>(first % link->ring_bytes), size = static_cast<std::size_t>(length);
    const std::size_t part = std::min(size, static_cast<std::size_t>(link->ring_bytes) - start);
    std::unique_ptr<char[]> body(new (std::nothrow) char[size]);
    if (!body) return 0;
    std::memcpy(body.get(), link->ring.get() + start, part);
    std::memcpy(body.get() + part, link->ring.get(), size - part);
    lock.unlock();
    const bool sent = send_all(fd, head, head_size) && send_all(fd, body.get(), size);
    if (sent) {
      link->delivered += length;
      std::lock_guard covered(link->coverage_mutex);
      link->coverage.add(first, last + 1);
      link->unique = link->coverage.bytes;
    }
    link->ring_cv.notify_all();
    return sent ? 1 : -1;
  }
  return 0;
}

struct Forward {
  int fd = -1;
  CURL* curl = nullptr;
  Link* link = nullptr;
  std::string head;     // sent before the first body byte, once the origin answered as expected
  bool ranged = false, started = false, refused = false;
  long status = 0;
  pkg_http::Response response;
  std::uint64_t first = 0, last = 0, sent = 0;
};

std::size_t forward_body(char* data, std::size_t size, std::size_t count, void* user) {
  auto& f = *static_cast<Forward*>(user);
  if (!f.started) {
    curl_easy_getinfo(f.curl, CURLINFO_RESPONSE_CODE, &f.status);
    // The origin is always asked for a range; a 200 is the whole file, right only when that is what
    // the console asked for, and anything else would hand it the wrong bytes.
    if (!f.response.matches(f.first, f.last, f.link->total)) { f.refused = true; return 0; }
    if (!send_all(f.fd, f.head.data(), f.head.size())) return 0;
    f.started = true; f.link->refused = 0;
  }
  if (size * count > f.last - f.first + 1 - f.sent || stopping || !send_all(f.fd, data, size * count)) return 0;
  {
    std::lock_guard covered(f.link->coverage_mutex);
    f.link->coverage.add(f.first + f.sent, f.first + f.sent + size * count);
    f.link->unique = f.link->coverage.bytes;
  }
  f.sent += size * count;
  f.link->delivered += size * count;
  return size * count;
}

bool valid_token(const std::string& token);
bool new_token(std::string& out);
std::string lan_address();
std::string plain(const std::string& file);

// A bounded control body, including a resolved URL and optional origin headers.
bool read_body(int fd, const std::string& request, std::string& body) {
  const auto end = request.find("\r\n\r\n") + 4;
  body = request.substr(end);
  const auto length = std::strtoull(header(request, "content-length").c_str(), nullptr, 10);
  if (length > 32768) return false;
  char buffer[1024];
  while (body.size() < length) {
    pollfd ready{fd, POLLIN, 0};
    if (poll(&ready, 1, 5000) <= 0) return false;
    const auto count = recv(fd, buffer, sizeof buffer, 0);
    if (count <= 0) return false;
    body.append(buffer, static_cast<std::size_t>(count));
  }
  body.resize(length);
  return true;
}

// A local file is served only as the exact path the app registered, never one a client names: this
// checks that it is written plainly (absolute, no empty or ".." part), is a regular file and has the size the
// console will be told.
bool servable_file(const std::string& path, std::uint64_t total, std::string& error) {
  if (path.empty() || path[0] != '/' || path.size() >= 4096 || path.find('\0') != std::string::npos) { error = "the file path must be absolute"; return false; }
  for (std::size_t start = 1; start <= path.size();) {
    auto end = path.find('/', start);
    if (end == std::string::npos) end = path.size();
    const std::string part = path.substr(start, end - start);
    if (part.empty() || part == "." || part == "..") { error = "the file path must not contain empty, . or .. parts"; return false; }
    start = end + 1;
  }
  struct stat info;
  if (stat(path.c_str(), &info) != 0 || !S_ISREG(info.st_mode)) { error = "the file is not a regular file: " + path; return false; }
  if (static_cast<std::uint64_t>(info.st_size) != total) { error = "the file's size is not the package size"; return false; }
  return true;
}

// Sends the body of a range of a served file, `kFileChunk` at a time, after the head. Counts what it
// sends as `forward_body` does. 404 when the file cannot be opened; true when the connection may take
// the next request, false when it must close because the file ended early or the console went away.
bool serve_file(Link& link, int fd, const char* head, std::size_t head_size, std::uint64_t first, std::uint64_t last, bool keep) {
  const int file = open(link.path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
  if (file < 0) {
    log(link.tag + " cannot open the served file: " + std::strerror(errno));
    reply(fd, 404, "Not Found");
    return false;
  }
  std::vector<char> chunk(kFileChunk);
  bool ok = send_all(fd, head, head_size);
  std::uint64_t at = first;
  while (ok && at <= last && !stopping) {
    const std::size_t want = static_cast<std::size_t>(std::min<std::uint64_t>(chunk.size(), last - at + 1));
    const auto count = pread(file, chunk.data(), want, static_cast<off_t>(at));
    if (count < 0 && errno == EINTR) continue;
    if (count <= 0 || !send_all(fd, chunk.data(), static_cast<std::size_t>(count))) { ok = false; break; }
    {
      std::lock_guard covered(link.coverage_mutex);
      link.coverage.add(at, at + static_cast<std::uint64_t>(count));
      link.unique = link.coverage.bytes;
    }
    link.delivered += static_cast<std::uint64_t>(count);
    at += static_cast<std::uint64_t>(count);
  }
  close(file);
  return ok && at > last && keep;
}

// Adds a link; the caller holds `mutex`.
bool add_locked(const Request& request, Served& out, std::string& error) {
  std::string token = request.token;
  if (!valid_token(token) && !new_token(token)) { error = "no random bytes for the link's token"; return false; }
  std::vector<std::string> headers;
  if (!pkg_http::headers(request.headers, headers)) { error = "invalid package origin headers"; return false; }
  if (request.path.empty() ? request.url.empty() : !servable_file(request.path, request.total, error)) {
    if (error.empty()) error = "no link or file to serve";
    return false;
  }
  const auto source_kind = request.path.empty() ? PackageSourceKind::RemotePkg : PackageSourceKind::DirectPkg;
  const auto found = links.find(token);
  if (found != links.end() && found->second->total != request.total) { error = "the package size changed"; return false; }
  // A link the helper already serves (the app reopened while it ran) keeps what it has sent so far.
  if (found == links.end() || found->second->source_kind != source_kind ||
      found->second->url != request.url || found->second->path != request.path ||
      found->second->headers != headers) {
    auto link = std::make_shared<Link>();
    link->headers = std::move(headers);
    if (found != links.end() && found->second->source_kind == source_kind) {
      auto& previous = *found->second;
      std::lock_guard covered(previous.coverage_mutex);
      link->coverage = previous.coverage;
      link->unique = link->coverage.bytes;
      link->delivered = previous.delivered.load();
      link->requests = previous.requests.load();
      link->connections = previous.connections.load();
      link->gets = previous.gets.load();
      link->asked = previous.asked.load();
      link->notice = previous.notice;
    }
    link->url = request.url;
    link->path = request.path;
    link->source_kind = source_kind;
    link->tag = token.substr(0, 8);
    link->total = request.total;
    link->last = ticks();
    links[token] = link;
  }
  touched = ticks();
  const std::string path = ":" + std::to_string(port) + "/" + token + "/" + plain(request.file);
  const std::string lan = lan_address();
  out.url = lan.empty() ? std::string() : "http://" + lan + path;
  out.local_url = "http://127.0.0.1" + path;
  out.token = token;
  out.port = port;
  log(token.substr(0, 8) + " serving " + std::to_string(request.total) + " bytes at " + (lan.empty() ? "127.0.0.1 only" : lan));
  return true;
}

void serve_control(Connection& connection, const std::string& method, const std::string& command, const std::string& request) {
  const int fd = connection.fd;
  if (!connection.loopback) { reply(fd, 403, "Forbidden"); return; }
  if (command == "ping") { reply_text(fd, 200, "OK", "ok " + std::to_string(port) + " headers-v1 ring-v3 archive-v1\n"); return; }
  if (command == "stats") {
    std::string body;
    for (const auto& item : stats())
      body += item.token + " " + std::to_string(item.total) + " " + std::to_string(item.delivered) + " " +
              std::to_string(item.requests) + " " + std::to_string(item.idle_ms) + " " + std::to_string(item.gets) + " " +
              std::to_string(item.asked) + " " + std::to_string(item.unique) + " " + std::to_string(item.refused) + "\n";
    reply_text(fd, 200, "OK", body);
    return;
  }
  std::string body;
  if (method != "POST" || !read_body(fd, request, body)) { reply(fd, 400, "Bad Request"); return; }
  if (command == "remove") {
    while (!body.empty() && (body.back() == '\n' || body.back() == '\r')) body.pop_back();
    remove(body);
    reply_text(fd, 200, "OK", "ok\n");
    return;
  }
  if (command == "notice") {
    const auto line = body.find('\n');
    if (line == std::string::npos || body.size() > 1024) { reply(fd, 400, "Bad Request"); return; }
    {
      std::lock_guard lock(mutex);
      const auto found = links.find(body.substr(0, line));
      if (found != links.end()) found->second->notice = body.substr(line + 1);
    }
    reply_text(fd, 200, "OK", "ok\n");
    return;
  }
  if (command == "limit") {
    const auto line = body.find('\n');
    std::uint64_t count = 0;
    if (line == std::string::npos || !pkg_http::number(pkg_http::trim(std::string_view(body).substr(line + 1)), count) || !count || count > kMostJobs) {
      reply(fd, 400, "Bad Request"); return;
    }
    limit(body.substr(0, line), static_cast<unsigned>(count));
    reply_text(fd, 200, "OK", "ok\n");
    return;
  }
  if (command == "addarchive") {
    if (body.size() > 8192) {
      reply(fd, 400, "Bad Request");
      return;
    }
    std::string lines[5];
    std::size_t at = 0;
    for (std::size_t i = 0; i < 5; ++i) {
      const auto end = body.find('\n', at);
      if (end == std::string::npos) {
        if (i != 4) {
          reply(fd, 400, "Bad Request");
          return;
        }
        lines[i] = body.substr(at);
        at = body.size();
      } else {
        lines[i] = body.substr(at, end - at);
        at = end + 1;
      }
      if (!lines[i].empty() && lines[i].back() == '\r') lines[i].pop_back();
    }
    if (at != body.size()) {
      reply(fd, 400, "Bad Request");
      return;
    }
    ArchiveRequest add;
    add.token = lines[0] == "-" ? std::string() : lines[0];
    if (!pkg_http::number(lines[1], add.source.total) || !add.source.total ||
        add.source.total > 9000000000000000ULL || lines[2].size() >= 4096 ||
        lines[3].size() > 1024 || lines[4].size() > 80) {
      reply(fd, 400, "Bad Request");
      return;
    }
    add.source.archive_path = lines[2];
    add.source.entry_name = lines[3];
    add.file = lines[4];
    Served out;
    std::string error;
    if (!serve_archive(add, out, error)) {
      reply_text(fd, 422, "Unprocessable Content", error + "\n");
      return;
    }
    reply_text(fd, 200, "OK", "token=" + out.token + "\nurl=" + out.url +
               "\nlocal=" + out.local_url + "\nport=" + std::to_string(out.port) + "\n");
    return;
  }
  if (command != "add" && command != "add2") { reply(fd, 404, "Not Found"); return; }
  std::string lines[4];
  std::size_t at = 0;
  for (auto& line : lines) {
    const auto end = body.find('\n', at);
    line = body.substr(at, end == std::string::npos ? std::string::npos : end - at);
    if (!line.empty() && line.back() == '\r') line.pop_back();
    at = end == std::string::npos ? body.size() : end + 1;
  }
  Request add;
  add.token = lines[0] == "-" ? std::string() : lines[0];
  if (!pkg_http::number(lines[1], add.total) || !add.total || add.total > 9000000000000000ULL) {
    reply(fd, 400, "Bad Request"); return;
  }
  add.url = lines[2];
  add.file = lines[3];
  if (command == "add2" && at < body.size()) add.headers = body.substr(at);
  const bool link = (!add.url.compare(0, 8, "https://") || !add.url.compare(0, 7, "http://")) && add.url.size() <= 8192 &&
                    add.url.find_first_of(" \t\r\n") == std::string::npos;
  if (!add.total || !link) { reply_text(fd, 400, "Bad Request", "expected a token, a size, an http(s) link and a name\n"); return; }
  Served out;
  std::string error;
  bool ok;
  {
    std::lock_guard lock(mutex);
    ok = add_locked(add, out, error);
  }
  if (!ok) { reply_text(fd, 500, "Internal Server Error", error + "\n"); return; }
  reply_text(fd, 200, "OK", "token=" + out.token + "\nurl=" + out.url + "\nlocal=" + out.local_url + "\nport=" + std::to_string(out.port) + "\n");
}

// One request on the connection; true when it can take the next one.
bool serve_request(Connection& connection, std::string& pending, CURL*& curl, bool first) {
  const int fd = connection.fd;
  std::string request;
  // The console opens a connection to ask at once; one it keeps open may stay quiet between ranges.
  if (!read_request(fd, pending, request, first ? 10000 : 30000)) return false;
  const auto line_end = request.find("\r\n");
  const auto first_space = request.find(' ');
  const auto second_space = first_space == std::string::npos ? std::string::npos : request.find(' ', first_space + 1);
  if (second_space == std::string::npos || second_space > line_end) { reply(fd, 400, "Bad Request"); return false; }
  const std::string method = request.substr(0, first_space);
  const std::string path = request.substr(first_space + 1, second_space - first_space - 1);
  if (!control.empty() && !path.compare(0, 10 + control.size(), "/control/" + control + "/")) {
    // A command's body may already sit in what the connection read after its headers.
    serve_control(connection, method, path.substr(10 + control.size()), request + pending);
    return false;
  }
  // "/<token>/<file>.pkg"
  const auto slash = path.find('/', 1);
  const std::string token = path.size() > 1 && slash != std::string::npos ? path.substr(1, slash - 1) : std::string();
  std::shared_ptr<Link> link;
  {
    std::lock_guard lock(mutex);
    const auto found = links.find(token);
    if (found != links.end()) link = found->second;
  }
  if (!link) { reply(fd, 404, "Not Found"); return false; }
  const unsigned seen = ++link->requests;
  link->last = ticks();
  touched = ticks();
  const std::string range = header(request, "range");
  std::string wants = header(request, "connection");
  for (auto& c : wants) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  const bool keep = wants != "close";
  // The token is the link's only secret: its first eight characters are enough to tell links apart.
  const std::string name = token.substr(0, 8);
  if (seen <= kLoggedRequests) log(name + " request " + std::to_string(seen) + ": " + method + (range.empty() ? "" : " " + range));
  if (method != "GET" && method != "HEAD") { reply(fd, 405, "Method Not Allowed"); return false; }

  std::uint64_t first_byte = 0, last = link->total - 1;
  const bool ranged = !range.empty() && parse_range(range, link->total, first_byte, last);
  if (!range.empty() && !ranged && range.find(',') == std::string::npos && range.find("=-") == std::string::npos) {
    char extra[80];
    std::snprintf(extra, sizeof extra, "Content-Range: bytes */%llu\r\n", static_cast<unsigned long long>(link->total));
    reply(fd, 416, "Range Not Satisfiable", extra);
    return false;
  }
  if (link->source_kind == PackageSourceKind::ArchivePkg) {
    if (method == "GET") {
      ++link->gets;
      link->asked += last - first_byte + 1;
    }
    std::string archive_error;
    std::uint64_t sent = 0;
    const bool ok = archive_http::respond(fd, link->path, link->archive_entry,
                                          link->total, method, ranged,
                                          first_byte, last, archive_error, &sent);
    if (sent) {
      std::lock_guard covered(link->coverage_mutex);
      link->coverage.add(first_byte, first_byte + sent);
      link->unique = link->coverage.bytes;
      link->delivered += sent;
    }
    if (!ok) log(name + " archive response failed: " + archive_error);
    return false;
  }
  const char* connection_header = keep ? "Connection: keep-alive\r\n" : "Connection: close\r\n";
  char head[560];
  const int head_size = ranged
    ? std::snprintf(head, sizeof head, "HTTP/1.1 206 Partial Content\r\nContent-Type: application/pkg\r\n%s%s"
                    "Content-Range: bytes %llu-%llu/%llu\r\nContent-Length: %llu\r\n\r\n", kCommon, connection_header,
                    static_cast<unsigned long long>(first_byte), static_cast<unsigned long long>(last),
                    static_cast<unsigned long long>(link->total), static_cast<unsigned long long>(last - first_byte + 1))
    : std::snprintf(head, sizeof head, "HTTP/1.1 200 OK\r\nContent-Type: application/pkg\r\n%s%sContent-Length: %llu\r\n\r\n",
                    kCommon, connection_header, static_cast<unsigned long long>(link->total));
  // The HEAD the origin would refuse is answered here, from the size the app read with a GET.
  if (method == "HEAD") return send_all(fd, head, static_cast<std::size_t>(head_size)) && keep;

  ++link->gets;
  link->asked += last - first_byte + 1;
  if (!link->path.empty()) return serve_file(*link, fd, head, static_cast<std::size_t>(head_size), first_byte, last, keep);
  // Ranges are fetched ahead by several origin connections and handed over whole; whatever the
  // ring cannot serve goes to the origin exactly as before.
  if (ranged) {
    const int from_ring = serve_from_ring(link, fd, head, static_cast<std::size_t>(head_size), first_byte, last);
    if (from_ring < 0) return false;
    if (from_ring > 0) return keep;
  }
  if (curl) curl_easy_reset(curl);
  else curl = curl_easy_init();
  if (!curl) { reply(fd, 503, "Service Unavailable", "Retry-After: 1\r\n"); return false; }
  Forward forward;
  forward.fd = fd;
  forward.curl = curl;
  forward.link = link.get();
  forward.head.assign(head, static_cast<std::size_t>(head_size));
  forward.ranged = ranged;
  forward.first = first_byte;
  forward.last = last;
  char span[64];
  std::snprintf(span, sizeof span, "%llu-%llu", static_cast<unsigned long long>(first_byte), static_cast<unsigned long long>(last));
  bool ok = network::configure_transport(curl, link->url, link->headers.empty());
  curl_slist* origin_headers = nullptr;
  for (const auto& header : link->headers) {
    auto* appended = curl_slist_append(origin_headers, header.c_str());
    if (!appended) { ok = false; break; }
    origin_headers = appended;
  }
  ok = ok && curl_easy_setopt(curl, CURLOPT_HTTPHEADER, origin_headers) == CURLE_OK;
  ok = ok && curl_easy_setopt(curl, CURLOPT_HEADERFUNCTION, +[](char* data, std::size_t size, std::size_t count, void* user) -> std::size_t {
    static_cast<Forward*>(user)->response.header(std::string_view(data, size * count)); return size * count;
  }) == CURLE_OK;
  ok = ok && curl_easy_setopt(curl, CURLOPT_HEADERDATA, &forward) == CURLE_OK;
  if (CURLSH* pool = origin_pool()) ok = ok && curl_easy_setopt(curl, CURLOPT_SHARE, pool) == CURLE_OK;
  ok = ok && curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, forward_body) == CURLE_OK;
  ok = ok && curl_easy_setopt(curl, CURLOPT_WRITEDATA, &forward) == CURLE_OK;
  // Asked as a range even for the whole file: an origin that answers 200 to it is caught above.
  ok = ok && curl_easy_setopt(curl, CURLOPT_RANGE, span) == CURLE_OK;
  // An origin that has gone quiet does not hold the app's exit for the 30 s of the low-speed limit.
  ok = ok && curl_easy_setopt(curl, CURLOPT_NOPROGRESS, 0L) == CURLE_OK;
  ok = ok && curl_easy_setopt(curl, CURLOPT_XFERINFOFUNCTION, +[](void*, curl_off_t, curl_off_t, curl_off_t, curl_off_t) -> int { return stopping ? 1 : 0; }) == CURLE_OK;
  const CURLcode result = ok ? curl_easy_perform(curl) : CURLE_FAILED_INIT;
  curl_slist_free_all(origin_headers);
  curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &forward.status);
  if (forward.started) {
    if (result != CURLE_OK && !stopping && seen <= kLoggedRequests) log(name + " request " + std::to_string(seen) + " ended early: " + curl_easy_strerror(result));
    // A range cut short leaves the console short of its Content-Length: only a whole one keeps it open.
    return result == CURLE_OK && forward.sent == last - first_byte + 1 && keep;
  }
  // Nothing went to the console yet: it hears what the origin said, so its own error names it. An
  // expired signed link answers 403 here, which app.log says in so many words.
  if (forward.refused || forward.status >= 400) {
    if (forward.refused && forward.status < 400) log(name + " origin returned an invalid package byte range");
    log(name + " request " + std::to_string(seen) + ": the origin answered HTTP " + std::to_string(forward.status));
    // The link is over, as opposed to a host that is busy: the app says so and asks for a new one. The
    // console, already downloading, is told of a bad gateway, which its queue can resume from.
    if (forward.status == 200 || forward.status == 401 || forward.status == 403 || forward.status == 404 || forward.status == 410) {
      link->refused = static_cast<unsigned>(forward.status);
      if (link->delivered) { reply(fd, 502, "Bad Gateway"); return false; }
    }
    if (forward.status == 403) reply(fd, 403, "Forbidden");
    else if (forward.status == 404 || forward.status == 410) reply(fd, 404, "Not Found");
    else reply(fd, 502, "Bad Gateway");
    return false;
  }
  log(name + " request " + std::to_string(seen) + " failed: " + curl_easy_strerror(result));
  reply(fd, 502, "Bad Gateway");
  return false;
}

void serve_connection(Connection& connection) {
  name_thread("pkg-proxy");
  std::string pending;
  CURL* curl = nullptr;
  for (bool first = true; !stopping && serve_request(connection, pending, curl, first); first = false) {}
  if (curl) curl_easy_cleanup(curl);
}

// Joins the connections that have finished; the caller holds `mutex`.
void reap() {
  for (auto it = connections.begin(); it != connections.end();) {
    if ((*it)->done) { (*it)->thread.join(); it = connections.erase(it); }
    else ++it;
  }
}

void accept_loop() {
  name_thread("pkg-proxy-accept");
  while (!stopping) {
    pollfd ready{listener, POLLIN, 0};
    if (poll(&ready, 1, 250) <= 0) continue;
    sockaddr_in peer{};
    socklen_t peer_length = sizeof peer;
    const int fd = accept(listener, reinterpret_cast<sockaddr*>(&peer), &peer_length);
    if (fd < 0) continue;
#ifdef SO_NOSIGPIPE
    const int on = 1;
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof on);
#endif
    std::lock_guard lock(mutex);
    reap();
    // A full house is asked to come back in a second, as a busy origin would.
    if (stopping || connections.size() >= kMaxConnections) { reply(fd, 503, "Service Unavailable", "Retry-After: 1\r\n"); close(fd); continue; }
    auto connection = std::make_unique<Connection>();
    connection->fd = fd;
    connection->loopback = peer.sin_family == AF_INET && (ntohl(peer.sin_addr.s_addr) >> 24) == 127;
    Connection* raw = connection.get();
    // TLS to the origin and libcurl's resolver want more than the console's small default stack.
    if (!raw->thread.start([raw] { serve_connection(*raw); shutdown(raw->fd, SHUT_RDWR); close(raw->fd); raw->done = true; }, 1024 * 1024)) {
      reply(fd, 503, "Service Unavailable", "Retry-After: 1\r\n");
      close(fd);
      continue;
    }
    connections.push_back(std::move(connection));
  }
}

// Binds every interface, on `wanted` when it is free (the port an earlier session's links name) or a
// port the system picks; the caller holds `mutex`.
bool listen_on(std::uint16_t wanted, std::string& error) {
  if (listener >= 0) return true;
  const int fd = socket(AF_INET, SOCK_STREAM, 0);
  if (fd < 0) { error = std::string("socket: ") + std::strerror(errno); return false; }
  const int on = 1;
  setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_ANY);
  bool bound = false;
  for (const std::uint16_t candidate : {wanted, std::uint16_t(0)}) {
    if (candidate == 0 && bound) break;
    address.sin_port = htons(candidate);
    if (bind(fd, reinterpret_cast<sockaddr*>(&address), sizeof address) == 0) { bound = true; break; }
    if (candidate) log("port " + std::to_string(candidate) + " is taken (" + std::strerror(errno) + "); links from before cannot reconnect");
  }
  socklen_t length = sizeof address;
  if (!bound || listen(fd, 16) != 0 || getsockname(fd, reinterpret_cast<sockaddr*>(&address), &length) != 0) {
    error = std::string("listen: ") + std::strerror(errno);
    close(fd);
    return false;
  }
  listener = fd;
  port = ntohs(address.sin_port);
  stopping = false;
  touched = ticks();
  if (!acceptor.start(accept_loop, 256 * 1024)) {
    error = "Cannot start the proxy thread.";
    close(fd);
    listener = -1;
    return false;
  }
  log("listening on port " + std::to_string(port));
  return true;
}

// The console's address on its network: the one a UDP socket "connected" to a public address would
// send from. Nothing is sent; empty when the console has no route out.
std::string lan_address() {
  const int fd = socket(AF_INET, SOCK_DGRAM, 0);
  if (fd < 0) return {};
  sockaddr_in to{};
  to.sin_family = AF_INET;
  to.sin_port = htons(53);
  inet_pton(AF_INET, "1.1.1.1", &to.sin_addr);
  sockaddr_in local{};
  socklen_t length = sizeof local;
  std::string out;
  if (connect(fd, reinterpret_cast<sockaddr*>(&to), sizeof to) == 0 &&
      getsockname(fd, reinterpret_cast<sockaddr*>(&local), &length) == 0 && local.sin_addr.s_addr != htonl(INADDR_ANY)) {
    char text[INET_ADDRSTRLEN] = {};
    if (inet_ntop(AF_INET, &local.sin_addr, text, sizeof text) && std::strncmp(text, "127.", 4)) out = text;
  }
  close(fd);
  return out;
}

// 32 random bytes as 64 hex digits: the server answers anyone on the network, and a link is only as
// private as its token.
bool new_token(std::string& out) {
  unsigned char bytes[32];
#ifdef __APPLE__
  arc4random_buf(bytes, sizeof bytes);
#else
  if (RAND_bytes(bytes, sizeof bytes) != 1) return false;
#endif
  static const char digits[] = "0123456789abcdef";
  out.clear();
  for (unsigned char byte : bytes) { out.push_back(digits[byte >> 4]); out.push_back(digits[byte & 15]); }
  return true;
}

bool valid_token(const std::string& token) {
  if (token.size() != 64) return false;
  for (char c : token) if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  return true;
}

// A name the console shows and its parser reads: letters, digits, dot, dash, underscore.
std::string plain(const std::string& file) {
  std::string out;
  for (char c : file) out.push_back((std::isalnum(static_cast<unsigned char>(c)) || c == '.' || c == '-' || c == '_') ? c : '-');
  if (out.size() > 80) out.resize(80);
  if (out.empty()) out = "package";
  if (out.size() < 4 || out.compare(out.size() - 4, 4, ".pkg")) out += ".pkg";
  return out;
}
}

bool validate_archive_source(const ArchiveSource& source, std::string& error) {
  error.clear();
  if (!safe_archive_path(source.archive_path, error)) return false;
  if (!safe_archive_entry(source.entry_name) || !source.total ||
      source.total > 9000000000000000ULL) {
    error = "Archive entry and uncompressed size are invalid";
    return false;
  }
  archive_reader::Entry entry;
  if (!archive_reader::inspect(source.archive_path, source.entry_name, entry, error)) return false;
  if (entry.size != source.total) {
    error = "Declared uncompressed size differs from archive metadata";
    return false;
  }
  return valid_pkg_header(source, error);
}

bool serve_archive(const ArchiveRequest& request, Served& out, std::string& error) {
  if (!validate_archive_source(request.source, error)) return false;
  std::lock_guard lock(mutex);
  if (!listen_on(request.port, error)) return false;
  std::string token = request.token;
  if (token.empty()) {
    if (!new_token(token)) {
      error = "Cannot create archive token";
      return false;
    }
  } else if (!valid_token(token)) {
    error = "Archive token is invalid";
    return false;
  }
  if (links.find(token) != links.end()) {
    error = "Archive token already registered";
    return false;
  }
  auto link = std::make_shared<Link>();
  link->source_kind = PackageSourceKind::ArchivePkg;
  link->path = request.source.archive_path;
  link->archive_entry = request.source.entry_name;
  link->total = request.source.total;
  link->tag = token.substr(0, 8);
  link->last = ticks();
  links[token] = link;
  touched = ticks();
  const std::string suffix = ":" + std::to_string(port) + "/" + token + "/" + plain(request.file);
  const std::string lan = lan_address();
  out.url = lan.empty() ? std::string() : "http://" + lan + suffix;
  out.local_url = "http://127.0.0.1" + suffix;
  out.token = token;
  out.port = port;
  log(token.substr(0, 8) + " serving archive entry " + request.source.entry_name +
      " (" + std::to_string(request.source.total) + " bytes)");
  return true;
}

bool serve(const Request& request, Served& out, std::string& error) {
  if (!request.total) { error = "the package size is unknown"; return false; }
  std::lock_guard lock(mutex);
  if (!listen_on(request.port, error)) return false;
  return add_locked(request, out, error);
}

bool start(std::uint16_t wanted, const std::string& secret, std::uint16_t& bound, std::string& error) {
  std::lock_guard lock(mutex);
  control = secret;
  ring_size = kHelperRing;
  if (!listen_on(wanted, error)) return false;
  bound = port;
  return true;
}

std::uint64_t idle_ms() {
  return static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(Clock::duration(ticks() - touched)).count());
}

std::vector<Stats> stats() {
  std::lock_guard lock(mutex);
  std::vector<Stats> out;
  const auto now = ticks();
  for (const auto& [token, link] : links) {
    Stats item;
    item.token = token;
    item.total = link->total;
    item.delivered = link->delivered;
    item.requests = link->requests;
    item.gets = link->gets;
    item.asked = link->asked;
    item.unique = link->unique;
    item.refused = link->refused;
    item.notice = link->notice;
    item.idle_ms = static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(Clock::duration(now - link->last)).count());
    out.push_back(std::move(item));
  }
  return out;
}

void remove(const std::string& token) {
  std::lock_guard lock(mutex);
  links.erase(token);
}

void limit(const std::string& token, unsigned connections) {
  std::lock_guard lock(mutex);
  const auto found = links.find(token);
  if (found != links.end()) found->second->connections = std::clamp(connections, 1u, kMostJobs);
}

void stop() {
  {
    std::lock_guard lock(mutex);
    if (listener < 0) return;
    stopping = true;
    for (auto& connection : connections) if (!connection->done) shutdown(connection->fd, SHUT_RDWR);
  }
  acceptor.join();
  std::lock_guard lock(mutex);
  for (auto& connection : connections) connection->thread.join();
  connections.clear();
  // Read-ahead can outlive a removed/replaced link. Wait for every worker before
  // the helper tears down libcurl or a new server resets the stopping flag.
  {
    std::unique_lock lock(rings_mutex);
    rings_cv.wait(lock, [] { return rings_running == 0; });
  }
  close(listener);
  listener = -1;
  links.clear();
}
}
