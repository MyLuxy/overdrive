// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "host_api.hpp"
#include "web_browser.hpp"
#include <cmath>
#include <cstring>

namespace {
// Only pages the web serves: no file:, data: or javascript: address reaches the engine.
bool address(JSContext* ctx, JSValueConst value, std::string& out) {
  if (!JS_IsString(value)) return false;
  size_t length = 0;
  const char* input = JS_ToCStringLen(ctx, &length, value);
  if (!input) return false;
  bool valid = length > 8 && length <= 4096 &&
               (!std::strncmp(input, "https://", 8) || !std::strncmp(input, "http://", 7));
  for (size_t i = 0; valid && i < length; ++i) valid = static_cast<unsigned char>(input[i]) > 32 && input[i] != 127;
  if (valid) out.assign(input, length);
  JS_FreeCString(ctx, input);
  return valid;
}

// Fills `out` with finite numbers from `argv`; false when one is missing or is not one.
bool numbers(JSContext* ctx, int argc, JSValueConst* argv, double* out, int count) {
  if (argc < count) return false;
  for (int i = 0; i < count; ++i)
    if (JS_ToFloat64(ctx, &out[i], argv[i]) || !std::isfinite(out[i])) return false;
  return true;
}

void text(JSContext* ctx, JSValue object, const char* name, const std::string& value) {
  JS_SetPropertyStr(ctx, object, name, JS_NewStringLen(ctx, value.data(), value.size()));
}

JSValue status(JSContext* ctx, JSValueConst, int, JSValueConst*) {
  const auto now = web_browser::status();
  JSValue out = JS_NewObject(ctx);
  text(ctx, out, "state", now.state);
  text(ctx, out, "detail", now.detail);
  return out;
}

JSValue open(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  std::string url, error;
  if (!argc || !address(ctx, argv[0], url)) return JS_ThrowTypeError(ctx, "webBrowser.open: expected an http(s) address");
  web_browser::Options options;
  options.hold_windows = argc > 2 && JS_ToBool(ctx, argv[2]) > 0;
  options.web_assembly = argc > 3 && JS_ToBool(ctx, argv[3]) > 0;
  options.own_cookies = argc > 4 && JS_ToBool(ctx, argv[4]) > 0;
  if (argc > 1 && JS_IsArray(argv[1])) {
    JSValue size = JS_GetPropertyStr(ctx, argv[1], "length");
    std::uint32_t count = 0;
    const bool sized = JS_ToUint32(ctx, &count, size) == 0;
    JS_FreeValue(ctx, size);
    if (!sized || count > 32) return JS_ThrowTypeError(ctx, "webBrowser.open: expected at most 32 domains");
    for (std::uint32_t i = 0; i < count; ++i) {
      JSValue item = JS_GetPropertyUint32(ctx, argv[1], i);
      const char* domain = JS_IsString(item) ? JS_ToCString(ctx, item) : nullptr;
      if (domain) options.stay_on.emplace_back(domain);
      JS_FreeCString(ctx, domain);
      JS_FreeValue(ctx, item);
      if (!domain) return JS_ThrowTypeError(ctx, "webBrowser.open: expected domains");
    }
  }
  if (!web_browser::open(url, options, error)) return JS_ThrowPlainError(ctx, "webBrowser.open: %s", error.c_str());
  return JS_UNDEFINED;
}

JSValue navigate(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  std::string url;
  if (!argc || !address(ctx, argv[0], url)) return JS_ThrowTypeError(ctx, "webBrowser.navigate: expected an http(s) address");
  web_browser::navigate(url);
  return JS_UNDEFINED;
}

JSValue close(JSContext*, JSValueConst, int, JSValueConst*) { web_browser::close(); return JS_UNDEFINED; }
JSValue back(JSContext*, JSValueConst, int, JSValueConst*) { web_browser::back(); return JS_UNDEFINED; }
JSValue reload(JSContext*, JSValueConst, int, JSValueConst*) { web_browser::reload(); return JS_UNDEFINED; }

JSValue move(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  double at[2];
  if (!numbers(ctx, argc, argv, at, 2)) return JS_ThrowTypeError(ctx, "webBrowser.move: expected x and y");
  web_browser::move(at[0], at[1]);
  return JS_UNDEFINED;
}

JSValue press(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  double at[2];
  if (argc < 3 || !numbers(ctx, argc - 1, argv + 1, at, 2)) return JS_ThrowTypeError(ctx, "webBrowser.press: expected down, x and y");
  web_browser::press(JS_ToBool(ctx, argv[0]) > 0, at[0], at[1]);
  return JS_UNDEFINED;
}

JSValue scroll(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  double at[4];
  if (!numbers(ctx, argc, argv, at, 4)) return JS_ThrowTypeError(ctx, "webBrowser.scroll: expected x, y, dx and dy");
  web_browser::scroll(at[0], at[1], at[2], at[3]);
  return JS_UNDEFINED;
}

JSValue run(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  const char* script = argc && JS_IsString(argv[0]) ? JS_ToCString(ctx, argv[0]) : nullptr;
  if (!script) return JS_ThrowTypeError(ctx, "webBrowser.run: expected a script");
  const bool started = web_browser::run(script);
  JS_FreeCString(ctx, script);
  return JS_NewBool(ctx, started);
}

JSValue cookies(JSContext* ctx, JSValueConst, int, JSValueConst*) {
  std::vector<browser_cookies::Cookie> found;
  std::string error;
  web_browser::cookies(found, error);
  JSValue out = JS_NewObject(ctx), list = JS_NewArray(ctx);
  std::uint32_t index = 0;
  for (const auto& cookie : found) {
    JSValue item = JS_NewObject(ctx);
    text(ctx, item, "name", cookie.name);
    text(ctx, item, "value", cookie.value);
    text(ctx, item, "domain", cookie.domain);
    text(ctx, item, "path", cookie.path);
    JS_SetPropertyStr(ctx, item, "secure", JS_NewBool(ctx, cookie.secure));
    JS_SetPropertyUint32(ctx, list, index++, item);
  }
  text(ctx, out, "error", error);
  JS_SetPropertyStr(ctx, out, "cookies", list);
  return out;
}

JSValue poll(JSContext* ctx, JSValueConst, int, JSValueConst*) {
  JSValue out = JS_NewArray(ctx);
  std::uint32_t index = 0;
  for (const auto& event : web_browser::poll()) {
    JSValue item = JS_NewObject(ctx), links = JS_NewArray(ctx);
    text(ctx, item, "type", event.type);
    text(ctx, item, "url", event.url);
    text(ctx, item, "filename", event.filename);
    text(ctx, item, "mime", event.mime);
    text(ctx, item, "image", event.image);
    text(ctx, item, "error", event.error);
    text(ctx, item, "text", event.text);
    for (std::uint32_t i = 0; i < event.links.size(); ++i)
      JS_SetPropertyUint32(ctx, links, i, JS_NewStringLen(ctx, event.links[i].data(), event.links[i].size()));
    JS_SetPropertyStr(ctx, item, "links", links);
    JS_SetPropertyUint32(ctx, out, index++, item);
  }
  return out;
}
}

JSValue ps5_react_web_browser_api(JSContext* ctx) {
  JSValue api = JS_NewObject(ctx);
  const struct { const char* name; JSCFunction* function; int arguments; } functions[] = {
    {"status", status, 0}, {"open", open, 1}, {"navigate", navigate, 1}, {"close", close, 0}, {"back", back, 0},
    {"reload", reload, 0}, {"move", move, 2}, {"press", press, 3}, {"scroll", scroll, 4}, {"run", run, 1},
    {"cookies", cookies, 0}, {"poll", poll, 0}};
  for (const auto& item : functions)
    JS_SetPropertyStr(ctx, api, item.name, JS_NewCFunction(ctx, item.function, item.name, item.arguments));
  JS_SetPropertyStr(ctx, api, "width", JS_NewInt32(ctx, web_browser::kWidth));
  JS_SetPropertyStr(ctx, api, "height", JS_NewInt32(ctx, web_browser::kHeight));
  return api;
}
