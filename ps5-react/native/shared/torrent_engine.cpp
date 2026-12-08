// SPDX-License-Identifier: GPL-3.0-or-later
#include "torrent_engine.hpp"
#include <libtransmission/transmission.h>
#include <libtransmission/quark.h>
#include <libtransmission/rpcimpl.h>
#include <libtransmission/utils.h>
#include <libtransmission/variant.h>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <mutex>
#include <optional>
#include <pthread.h>
#include <string_view>
#include <sys/stat.h>
#include <utility>

namespace torrent_engine {
namespace {
using namespace std::literals;
struct Job { Action action; std::string value; };

std::mutex mutex;
std::condition_variable changed;
Snapshot latest;
std::optional<Job> next;
std::string root, ca;
pthread_t thread;
bool started = false, closing = false;

bool directory(std::string const& path) {
  struct stat st{};
  mkdir(path.c_str(), 0700);
  return lstat(path.c_str(), &st) == 0 && S_ISDIR(st.st_mode);
}

bool is_hash(std::string_view hex) {
  return hex.size() == 40 && hex.find_first_not_of("0123456789abcdefABCDEF"sv) == hex.npos &&
      hex.find_first_not_of('0') != hex.npos;
}

std::string magnet_hash(std::string_view uri) {
  if (!uri.starts_with("magnet:?"sv) || uri.size() > 4096 ||
      uri.find_first_of("\r\n\t "sv) != uri.npos) return {};
  uri.remove_prefix(8);
  std::string hash;
  while (!uri.empty()) {
    auto const param = uri.substr(0, uri.find('&'));
    if (param.starts_with("xt="sv)) {
      if (!hash.empty() || !param.starts_with("xt=urn:btih:"sv) || !is_hash(param.substr(12))) return {};
      hash = param.substr(12);
    }
    if (param.size() == uri.size()) break;
    uri.remove_prefix(param.size() + 1);
  }
  for (char& c : hash) if (c >= 'A' && c <= 'F') c += 'a' - 'A';
  return hash;
}

tr_variant request(tr_session* session, tr_quark method, tr_variant::Map args = {}) {
  tr_variant::Map map{4};
  map.try_emplace(TR_KEY_jsonrpc, "2.0"sv);
  map.try_emplace(TR_KEY_id, int64_t{1});
  map.try_emplace(TR_KEY_method, tr_quark_get_string_view(method));
  map.try_emplace(TR_KEY_params, std::move(args));
  auto call = tr_variant{std::move(map)};
  // The four permitted calls complete inline. In particular, Add never receives a URL
  // or a filename, so it cannot take Transmission's asynchronous HTTP-fetch branch.
  tr_variant reply;
  tr_rpc_request_exec(session, call, [&reply](tr_session*, tr_variant&& value) { reply = std::move(value); });
  return reply;
}

std::string rpc_error(tr_variant const& reply) {
  auto const* map = reply.get_if<tr_variant::Map>();
  if (map != nullptr && map->contains(TR_KEY_result)) return {};
  if (map != nullptr) {
    if (auto const* failure = map->find_if<tr_variant::Map>(TR_KEY_error))
      if (auto msg = failure->value_if<std::string_view>(TR_KEY_message); msg && !msg->empty())
        return std::string(msg->substr(0, 240));
  }
  return "Torrent command failed.";
}

tr_variant transfers(tr_session* session) {
  tr_variant::Vector fields;
  for (auto name : {
      "hash_string"sv, "name"sv, "status"sv, "percent_done"sv, "metadata_percent_complete"sv,
      "rate_download"sv, "size_when_done"sv, "left_until_done"sv, "error"sv, "error_string"sv,
  }) fields.emplace_back(name);
  tr_variant::Map args;
  args.try_emplace(TR_KEY_fields, std::move(fields));
  return request(session, TR_KEY_torrent_get, std::move(args));
}

std::string run_job(tr_session* session, Job const& job, std::string const& files) {
  auto const lock = tr_sessionLock(session);
  switch (job.action) {
  case Action::Open: return {};
  case Action::Add: {
    const auto hash = magnet_hash(job.value);
    auto const list = transfers(session);
    if (auto msg = rpc_error(list); !msg.empty()) return msg;
    auto const* result = list.get_if<tr_variant::Map>()->find_if<tr_variant::Map>(TR_KEY_result);
    auto const* items = result ? result->find_if<tr_variant::Vector>(TR_KEY_torrents) : nullptr;
    if (!items) return "Torrent queue is unavailable.";
    for (auto const& item : *items) {
      if (auto const* map = item.get_if<tr_variant::Map>())
        if (map->value_if<std::string_view>(TR_KEY_hash_string) == hash) return {};
    }
    if (items->size() >= 16) return "The torrent queue is full (16 transfers).";
    const auto target = files + "/" + hash;
    if (!directory(target)) return "Cannot create the torrent destination.";
    tr_variant::Map args;
    args.try_emplace(TR_KEY_filename, job.value);
    args.try_emplace(TR_KEY_download_dir, target);
    args.try_emplace(TR_KEY_paused, true);
    return rpc_error(request(session, TR_KEY_torrent_add, std::move(args)));
  }
  case Action::Pause:
  case Action::Resume: {
    tr_variant::Vector ids;
    ids.emplace_back(job.value);
    tr_variant::Map args;
    args.try_emplace(TR_KEY_ids, std::move(ids));
    return rpc_error(request(session, job.action == Action::Pause ? TR_KEY_torrent_stop : TR_KEY_torrent_start,
        std::move(args)));
  }
  }
  return "Unknown torrent command.";
}

void* run(void*) {
  const auto config = root + "/session", files = root + "/files";
  tr_session* session = nullptr;
  std::string fatal;
  if (!directory(root) || !directory(config) || !directory(files)) {
    fatal = "Cannot open the title's torrent storage.";
  } else {
    if (!ca.empty()) setenv("CURL_CA_BUNDLE", ca.c_str(), 1);
    unsetenv("TR_CURL_SSL_NO_VERIFY");
    unsetenv("TR_CURL_PROXY_SSL_NO_VERIFY");
    tr_lib_init();
    auto settings = tr_sessionGetDefaultSettings();
    auto& opts = *settings.get_if<tr_variant::Map>();
    opts.insert_or_assign(TR_KEY_rpc_enabled, false);
    opts.insert_or_assign(TR_KEY_download_dir, files);
    opts.insert_or_assign(TR_KEY_start_added_torrents, false);
    opts.insert_or_assign(TR_KEY_scrape_paused_torrents_enabled, false);
    opts.insert_or_assign(TR_KEY_port_forwarding_enabled, false);
    opts.insert_or_assign(TR_KEY_lpd_enabled, false);
    opts.insert_or_assign(TR_KEY_peer_port_random_on_start, true);
    opts.insert_or_assign(TR_KEY_download_queue_size, int64_t{1});
    opts.insert_or_assign(TR_KEY_queue_stalled_enabled, false);
    opts.insert_or_assign(TR_KEY_peer_limit_global, int64_t{40});
    opts.insert_or_assign(TR_KEY_peer_limit_per_torrent, int64_t{25});
    opts.insert_or_assign(TR_KEY_cache_size_mib, int64_t{4});
    opts.insert_or_assign(TR_KEY_preallocation, int64_t{0});
    opts.insert_or_assign(TR_KEY_ratio_limit_enabled, true);
    opts.insert_or_assign(TR_KEY_ratio_limit, 0.0);
    opts.insert_or_assign(TR_KEY_script_torrent_added_enabled, false);
    opts.insert_or_assign(TR_KEY_script_torrent_done_enabled, false);
    opts.insert_or_assign(TR_KEY_script_torrent_done_seeding_enabled, false);
    opts.insert_or_assign(TR_KEY_message_level, int64_t{0});
    session = tr_sessionInit(config, true, settings);
    if (session) {
      auto* ctor = tr_ctorNew(session);
      tr_ctorSetPaused(ctor, TR_FORCE, true);
      tr_sessionLoadTorrents(session, ctor);
      tr_ctorFree(ctor);
    } else {
      fatal = "Transmission could not start.";
    }
  }

  auto lock = std::unique_lock(mutex);
  while (!closing) {
    auto job = std::exchange(next, std::nullopt);
    lock.unlock();
    std::string error = fatal;
    std::string json;
    if (session) {
      if (job) error = run_job(session, *job, files);
      auto const session_lock = tr_sessionLock(session);
      auto const list = transfers(session);
      if (auto msg = rpc_error(list); !msg.empty()) error = std::move(msg);
      else json = tr_variant_serde::json().compact().to_string(list);
    }
    lock.lock();
    if (job || !error.empty()) latest.error = std::move(error);
    if (!json.empty()) latest.json = std::move(json);
    if (job) latest.busy = false;
    changed.wait_for(lock, 1s, [] { return closing || next.has_value(); });
  }
  lock.unlock();
  if (session) tr_sessionClose(session, 2);
  return nullptr;
}
}

bool submit(Action action, std::string value, std::string path, std::string cert, std::string& error) {
  if (action == Action::Add && magnet_hash(value).empty()) {
    error = "Expected a BitTorrent v1 magnet with a 40-digit hexadecimal hash."; return false;
  }
  if ((action == Action::Pause || action == Action::Resume) && !is_hash(value)) {
    error = "Expected a torrent hash."; return false;
  }
  const auto lock = std::lock_guard(mutex);
  if (closing || latest.busy) { error = "Another torrent command is in progress."; return false; }
  if (!started) {
    root = std::move(path);
    ca = std::move(cert);
    pthread_attr_t attrs;
    const int init = pthread_attr_init(&attrs);
    if (init == 0) {
      started = pthread_attr_setstacksize(&attrs, 1024 * 1024) == 0 &&
          pthread_create(&thread, &attrs, run, nullptr) == 0;
      pthread_attr_destroy(&attrs);
    }
    if (!started) { error = "Cannot start the torrent worker."; return false; }
  }
  next = Job{action, std::move(value)};
  latest.busy = true;
  latest.error.clear();
  changed.notify_one();
  return true;
}

Snapshot snapshot() {
  const auto lock = std::lock_guard(mutex);
  return latest;
}

void stop() {
  {
    const auto lock = std::lock_guard(mutex);
    if (!started || closing) return;
    closing = true;
    changed.notify_one();
  }
  pthread_join(thread, nullptr);
  const auto lock = std::lock_guard(mutex);
  latest = {};
  next.reset();
  started = closing = false;
}
}
