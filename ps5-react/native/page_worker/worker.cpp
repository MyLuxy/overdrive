// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "worker.hpp"
#include "wasm_js.hpp"
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <mutex>
#include <pthread.h>
#include <stdlib.h>
#include <vector>

namespace {
// Made from clone.js and worker.js by the build.
constexpr char kScope[] =
#include "worker_scope.inc"
;
constexpr std::size_t kThreadStack = 4 << 20, kScriptStack = 3 << 20, kScriptMemory = 96 << 20;

double now() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

std::array<std::uint8_t, 32> sha256(const std::uint8_t* bytes, std::size_t size) {
  static constexpr std::uint32_t kRound[64] = {
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
  std::uint32_t h[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  std::vector<std::uint8_t> padded(bytes, bytes + size);
  padded.push_back(0x80);
  while (padded.size() % 64 != 56) padded.push_back(0);
  for (int i = 7; i >= 0; --i) padded.push_back(static_cast<std::uint8_t>(std::uint64_t{size} * 8 >> (i * 8)));
  for (std::size_t at = 0; at < padded.size(); at += 64) {
    std::uint32_t w[64], v[8];
    for (int i = 0; i < 16; ++i) w[i] = std::uint32_t{padded[at + i * 4]} << 24 | padded[at + i * 4 + 1] << 16 | padded[at + i * 4 + 2] << 8 | padded[at + i * 4 + 3];
    for (int i = 16; i < 64; ++i)
      w[i] = w[i - 16] + w[i - 7] + (std::rotr(w[i - 15], 7) ^ std::rotr(w[i - 15], 18) ^ w[i - 15] >> 3) + (std::rotr(w[i - 2], 17) ^ std::rotr(w[i - 2], 19) ^ w[i - 2] >> 10);
    std::copy(h, h + 8, v);
    for (int i = 0; i < 64; ++i) {
      const std::uint32_t one = v[7] + (std::rotr(v[4], 6) ^ std::rotr(v[4], 11) ^ std::rotr(v[4], 25)) + ((v[4] & v[5]) ^ (~v[4] & v[6])) + kRound[i] + w[i];
      const std::uint32_t two = (std::rotr(v[0], 2) ^ std::rotr(v[0], 13) ^ std::rotr(v[0], 22)) + ((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]));
      std::copy_backward(v, v + 7, v + 8);
      v[4] += one;
      v[0] = one + two;
    }
    for (int i = 0; i < 8; ++i) h[i] += v[i];
  }
  std::array<std::uint8_t, 32> out;
  for (int i = 0; i < 32; ++i) out[i] = static_cast<std::uint8_t>(h[i / 4] >> (24 - i % 4 * 8));
  return out;
}

// How many bytes the sequence at `at` takes, or 0 when it is not UTF-8. `short_by_end`: it is, as far as it goes.
int sequence(const std::uint8_t* at, const std::uint8_t* end, bool& short_by_end) {
  short_by_end = false;
  const std::uint8_t lead = *at;
  if (lead < 0x80) return 1;
  if (lead < 0xc2 || lead > 0xf4) return 0;
  const int size = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : 2;
  for (int i = 1; i < size; ++i) {
    if (at + i == end) { short_by_end = true; return i; }
    const std::uint8_t low = i > 1 ? 0x80 : lead == 0xe0 ? 0xa0 : lead == 0xf0 ? 0x90 : 0x80, high = i > 1 ? 0xbf : lead == 0xed ? 0x9f : lead == 0xf4 ? 0x8f : 0xbf;
    if (at[i] < low || at[i] > high) return 0;
  }
  return size;
}
}

struct PageWorker::State {
  std::string id, source, environment;
  Output output;
  std::mutex mutex;
  std::condition_variable changed;
  std::deque<std::string> inbox;
  std::atomic<bool> stopping{false}, ended{false};
  pthread_t thread{};
  bool running = false;
  // Only between the two ends of the thread's run, under the mutex.
  wasm::JsBinding* binding = nullptr;
  double began = now();

  void run();
  void loop(JSContext* context, JSValueConst scope);
  void log(const std::string& text) { output(true, "[worker " + id + "] " + text); }
};

namespace {
// The worker is the runtime's opaque pointer: the context's belongs to the binding. Its type is private to
// PageWorker, so these take it as a parameter.
template <class T> T* host(JSContext* context) { return static_cast<T*>(JS_GetRuntimeOpaque(JS_GetRuntime(context))); }
#define NATIVE(name) template <class T> JSValue name(JSContext* context, JSValueConst, [[maybe_unused]] int count, [[maybe_unused]] JSValueConst* values)
JSValue bytes_value(JSContext* context, const std::uint8_t* bytes, std::size_t size) {
  JSValue given[3] = {JS_NewArrayBufferCopy(context, bytes, size), JS_UNDEFINED, JS_UNDEFINED}; // it reads all three
  if (JS_IsException(given[0])) return given[0];
  JSValue out = JS_NewTypedArray(context, 3, given, JS_TYPED_ARRAY_UINT8);
  JS_FreeValue(context, given[0]);
  return out;
}
// Whether `value` is a Uint8Array, whose bytes these are.
bool bytes_of(JSContext* context, JSValueConst value, std::uint8_t*& bytes, std::size_t& size) {
  size = 0;
  bytes = JS_GetUint8Array(context, &size, value);
  return !JS_HasException(context);
}
NATIVE(send) {
  std::size_t size;
  const char* const text = JS_ToCStringLen(context, &size, values[0]);
  if (!text) return JS_EXCEPTION;
  host<T>(context)->output(false, std::string(text, size));
  JS_FreeCString(context, text);
  return JS_UNDEFINED;
}
NATIVE(write_log) {
  const char* const text = JS_ToCString(context, values[0]);
  if (!text) return JS_EXCEPTION;
  host<T>(context)->log(text);
  JS_FreeCString(context, text);
  return JS_UNDEFINED;
}
NATIVE(clock) { return JS_NewFloat64(context, now() - host<T>(context)->began); }
NATIVE(fill_random) {
  std::uint8_t* bytes;
  std::size_t size;
  if (!bytes_of(context, values[0], bytes, size)) return JS_EXCEPTION;
#ifdef _WIN32
  for (std::size_t i = 0; i < size; ++i) bytes[i] = static_cast<std::uint8_t>(std::rand()); // tests only
#else
  arc4random_buf(bytes, size);
#endif
  return JS_UNDEFINED;
}
constexpr char kDigits[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
NATIVE(to_base64) {
  std::uint8_t* bytes;
  std::size_t size;
  if (!bytes_of(context, values[0], bytes, size)) return JS_EXCEPTION;
  std::string out;
  out.reserve((size + 2) / 3 * 4);
  for (std::size_t i = 0; i < size; i += 3) {
    const std::uint32_t part = std::uint32_t{bytes[i]} << 16 | (i + 1 < size ? bytes[i + 1] << 8 : 0) | (i + 2 < size ? bytes[i + 2] : 0);
    out += kDigits[part >> 18];
    out += kDigits[part >> 12 & 63];
    out += i + 1 < size ? kDigits[part >> 6 & 63] : '=';
    out += i + 2 < size ? kDigits[part & 63] : '=';
  }
  return JS_NewStringLen(context, out.data(), out.size());
}
NATIVE(from_base64) {
  std::size_t size;
  const char* const text = JS_ToCStringLen(context, &size, values[0]);
  if (!text) return JS_EXCEPTION;
  std::vector<std::uint8_t> out;
  out.reserve(size / 4 * 3);
  std::uint32_t part = 0;
  int have = 0;
  for (std::size_t i = 0; i < size; ++i) {
    const char* const digit = text[i] ? std::strchr(kDigits, text[i]) : nullptr;
    if (!digit) continue;
    part = part << 6 | static_cast<std::uint32_t>(digit - kDigits);
    if (++have % 4 == 0) for (const int shift : {16, 8, 0}) out.push_back(static_cast<std::uint8_t>(part >> shift));
  }
  if (have % 4 == 3) { out.push_back(static_cast<std::uint8_t>(part >> 10)); out.push_back(static_cast<std::uint8_t>(part >> 2)); }
  if (have % 4 == 2) out.push_back(static_cast<std::uint8_t>(part >> 4));
  JS_FreeCString(context, text);
  return bytes_value(context, out.data(), out.size());
}
NATIVE(digest) {
  std::uint8_t* bytes;
  std::size_t size;
  if (!bytes_of(context, values[0], bytes, size)) return JS_EXCEPTION;
  const auto out = sha256(bytes, size);
  return bytes_value(context, out.data(), out.size());
}
NATIVE(encode_text) {
  std::size_t size;
  const char* const text = JS_ToCStringLen(context, &size, values[0]);
  if (!text) return JS_EXCEPTION;
  JSValue out = bytes_value(context, reinterpret_cast<const std::uint8_t*>(text), size);
  JS_FreeCString(context, text);
  return out;
}
// (Uint8Array, whether more follows): [text, bytes left for the next time, whether it all was UTF-8]
NATIVE(decode_text) {
  std::uint8_t* bytes;
  std::size_t size;
  if (!bytes_of(context, values[0], bytes, size)) return JS_EXCEPTION;
  const bool more = JS_ToBool(context, values[1]) == 1;
  std::string text;
  text.reserve(size);
  std::size_t rest = 0;
  bool good = true;
  for (const std::uint8_t *at = bytes, *const end = bytes + size; at < end;) {
    bool cut;
    int length = sequence(at, end, cut);
    if (cut && more) { rest = static_cast<std::size_t>(end - at); break; }
    if (length && !cut) { text.append(reinterpret_cast<const char*>(at), static_cast<std::size_t>(length)); at += length; continue; }
    good = false;
    text += "\xef\xbf\xbd";
    // One mark for as much of a sequence as was right.
    if (!cut) for (length = 1; at + length < end; ++length) { bool shorter; if (sequence(at, at + length + 1, shorter) == 0 || !shorter) break; }
    at += length;
  }
  JSValue out = JS_NewArray(context);
  JS_SetPropertyUint32(context, out, 0, JS_NewStringLen(context, text.data(), text.size()));
  JS_SetPropertyUint32(context, out, 1, JS_NewInt64(context, static_cast<std::int64_t>(rest)));
  JS_SetPropertyUint32(context, out, 2, JS_NewBool(context, good));
  return out;
}
#undef NATIVE
std::string exception_text(JSContext* context) {
  JSValue error = JS_GetException(context);
  std::string out = "error";
  if (const char* const text = JS_ToCString(context, error)) { out = text; JS_FreeCString(context, text); }
  JSValue stack = JS_IsObject(error) ? JS_GetPropertyStr(context, error, "stack") : JS_UNDEFINED;
  if (const char* const text = JS_IsString(stack) ? JS_ToCString(context, stack) : nullptr) { out += std::string(" ") + text; JS_FreeCString(context, text); }
  JS_FreeValue(context, stack);
  JS_FreeValue(context, error);
  return out;
}
std::string quoted(JSContext* context, const std::string& text) {
  JSValue value = JS_NewStringLen(context, text.data(), text.size()), json = JS_JSONStringify(context, value, JS_UNDEFINED, JS_UNDEFINED);
  std::string out = "\"\"";
  if (const char* const written = JS_ToCString(context, json)) { out = written; JS_FreeCString(context, written); }
  JS_FreeValue(context, json);
  JS_FreeValue(context, value);
  return out;
}
}

void PageWorker::State::run() {
  JSRuntime* const runtime = JS_NewRuntime();
  JSContext* const context = runtime ? JS_NewContext(runtime) : nullptr;
  if (!context) {
    if (runtime) JS_FreeRuntime(runtime);
    log("no memory for a JavaScript engine");
    output(false, "[\"error\",\"" + id + "\",\"Out of memory\"]");
    return;
  }
  JS_SetMemoryLimit(runtime, kScriptMemory);
  JS_SetMaxStackSize(runtime, kScriptStack);
  JS_SetRuntimeOpaque(runtime, this);
  JS_SetInterruptHandler(runtime, [](JSRuntime*, void* self) { return static_cast<int>(static_cast<State*>(self)->stopping.load(std::memory_order_relaxed)); }, this);
  std::unique_ptr<wasm::JsBinding> made;
  try {
    made = std::make_unique<wasm::JsBinding>(context);
    {
      std::lock_guard lock(mutex);
      binding = made.get();
      if (stopping) binding->interrupt();
    }
    JSValue native = made->functions();
    static const JSCFunctionListEntry functions[] = { // static: properties are made from it when first used
        JS_CFUNC_DEF("send", 1, send<State>), JS_CFUNC_DEF("log", 1, write_log<State>), JS_CFUNC_DEF("now", 0, clock<State>), JS_CFUNC_DEF("random", 1, fill_random<State>),
        JS_CFUNC_DEF("toBase64", 1, to_base64<State>), JS_CFUNC_DEF("fromBase64", 1, from_base64<State>), JS_CFUNC_DEF("sha256", 1, digest<State>),
        JS_CFUNC_DEF("encodeText", 1, encode_text<State>), JS_CFUNC_DEF("decodeText", 2, decode_text<State>)};
    JS_SetPropertyFunctionList(context, native, functions, static_cast<int>(std::size(functions)));
    JSValue given[2] = {native, JS_ParseJSON(context, environment.data(), environment.size(), "environment")};
    JSValue make = JS_Eval(context, kScope, sizeof kScope - 1, "worker", JS_EVAL_TYPE_GLOBAL);
    JSValue scope = JS_IsException(make) || JS_IsException(given[1]) ? JS_EXCEPTION : JS_Call(context, make, JS_UNDEFINED, 2, given);
    JS_FreeValue(context, make);
    for (JSValue value : given) JS_FreeValue(context, value);
    if (JS_IsException(scope)) {
      log("the scope failed: " + exception_text(context));
      output(false, "[\"error\"," + quoted(context, id) + ",\"The worker could not start\"]");
    } else loop(context, scope);
    JS_FreeValue(context, scope);
  } catch (const std::bad_alloc&) {
    log("out of memory");
    output(false, "[\"error\",\"" + id + "\",\"Out of memory\"]");
  }
  if (made) {
    { std::lock_guard lock(mutex); binding = nullptr; }
    made->release();
  }
  JS_FreeContext(context);
  JS_FreeRuntime(runtime);
}

void PageWorker::State::loop(JSContext* context, JSValueConst scope) {
  JSRuntime* const runtime = JS_GetRuntime(context);
  const auto report = [&] {
    if (stopping) { JS_FreeValue(context, JS_GetException(context)); return; }
    JSValue error = JS_GetException(context), function = JS_GetPropertyStr(context, scope, "report");
    JS_FreeValue(context, JS_Call(context, function, scope, 1, &error));
    JS_FreeValue(context, function);
    JS_FreeValue(context, error);
  };
  const auto jobs = [&] {
    JSContext* one;
    for (int done; !stopping && (done = JS_ExecutePendingJob(runtime, &one)) != 0;) if (done < 0) report();
  };
  JSValue first = JS_Eval(context, source.c_str(), source.size(), "worker.js", JS_EVAL_TYPE_GLOBAL);
  if (JS_IsException(first)) report();
  JS_FreeValue(context, first);
  JSValue receive = JS_GetPropertyStr(context, scope, "receive"), step = JS_GetPropertyStr(context, scope, "step");
  while (!stopping) {
    jobs();
    std::string data;
    bool arrived = false;
    {
      std::lock_guard lock(mutex);
      if (!inbox.empty()) { data = std::move(inbox.front()); inbox.pop_front(); arrived = true; }
    }
    if (arrived) {
      JSValue text = JS_NewStringLen(context, data.data(), data.size()), out = JS_Call(context, receive, scope, 1, &text);
      if (JS_IsException(out)) report();
      JS_FreeValue(context, out);
      JS_FreeValue(context, text);
      jobs();
    }
    JSValue out = JS_Call(context, step, scope, 0, nullptr);
    double wait = 0;
    if (JS_IsException(out)) report(); else JS_ToFloat64(context, &wait, out);
    JS_FreeValue(context, out);
    if (wait == -2) break;
    if (wait == 0) continue;
    jobs();
    std::unique_lock lock(mutex);
    const auto woken = [&] { return stopping || !inbox.empty(); };
    if (wait < 0) changed.wait(lock, woken);
    else changed.wait_for(lock, std::chrono::duration<double, std::milli>(std::min(wait, 60'000.0)), woken);
  }
  JS_FreeValue(context, receive);
  JS_FreeValue(context, step);
}

PageWorker::PageWorker(std::string id, std::string source, std::string environment, Output output) : state_(std::make_unique<State>()) {
  state_->id = std::move(id);
  state_->source = std::move(source);
  state_->environment = std::move(environment);
  state_->output = std::move(output);
}
bool PageWorker::start() {
  pthread_attr_t attributes;
  pthread_attr_init(&attributes);
  pthread_attr_setstacksize(&attributes, kThreadStack);
  state_->running = !pthread_create(&state_->thread, &attributes, [](void* state) -> void* {
    static_cast<State*>(state)->run();
    static_cast<State*>(state)->ended = true;
    return nullptr;
  }, state_.get());
  pthread_attr_destroy(&attributes);
  return state_->running;
}
void PageWorker::post(std::string data) {
  { std::lock_guard lock(state_->mutex); state_->inbox.push_back(std::move(data)); }
  state_->changed.notify_one();
}
void PageWorker::stop() {
  {
    std::lock_guard lock(state_->mutex);
    state_->stopping = true;
    if (state_->binding) state_->binding->interrupt();
  }
  state_->changed.notify_one();
}
bool PageWorker::ended() const { return state_->ended; }
PageWorker::~PageWorker() {
  if (!state_->running) return;
  stop();
  pthread_join(state_->thread, nullptr);
}
