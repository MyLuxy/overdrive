// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
//
// The page is the console's own WebKit (libSceNKWebKit), painted into memory and shown as an image. How
// the engine is brought up, which functions and event layouts each firmware takes, and how a download is
// recognised follow Pegasus DL+ 2.0.11 (GPL-3.0-or-later). Differences: functions are looked up by name,
// so a firmware without one still opens the app, and a site whose certificate fails is refused.
#include "web_browser.hpp"
#include "app_config.hpp"
#include "host_api.hpp"
#include "async_log.hpp"
#include "platform/ps5/system.hpp"
#ifndef PS5_REACT_WEB_BROWSER
#define PS5_REACT_WEB_BROWSER 0
#endif

#if PS5_REACT_WEB_BROWSER
#include "page_workers.hpp"
#include "payload_loader.hpp"
#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <climits>
#include <cstring>
#include <ctime>
#include <deque>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#include <utility>

extern "C" {
#include "er_scene.h"
struct WebSystemVersion { std::uint64_t size; char text[0x1c]; std::uint32_t version; };
int sceKernelGetSystemSwVersion(WebSystemVersion* version);
const char* sceKernelGetFsSandboxRandomWord(void);
struct WebModuleSegment { const unsigned char* address; std::uint32_t size; std::int32_t protection; };
struct WebModuleInfo { std::size_t size; char name[256]; WebModuleSegment segments[4]; std::uint32_t count; std::uint8_t fingerprint[20]; };
static_assert(sizeof(WebModuleInfo) == 0x160);
int sceKernelGetModuleInfo(int handle, WebModuleInfo* info);
#define WEBKIT(name) void name();
#include "web_browser_imports.inc"
#undef WEBKIT
int sceKernelAvailableFlexibleMemorySize(std::size_t* size);
int sceSysmoduleLoadModuleInternal(std::uint32_t id);
int sceSysmoduleIsLoadedInternal(std::uint32_t id);
int sceSysmoduleGetModuleHandleInternal(std::uint32_t id, int* handle);
int sceUserServiceGetInitialUser(int* user);
}

namespace {
using Ref = const void*;
struct Point { double x, y; };
struct Size { double width, height; };
struct Rect { Point origin; Size size; };

constexpr std::size_t kFrameBytes = std::size_t{web_browser::kWidth} * web_browser::kHeight * 4;
constexpr const char* kFolder = "/data/ps5-react/" PS5_REACT_TITLE "/browser";
constexpr std::int64_t kBlankTimeout = 20'000'000, kFrameGap = 30'000, kHeldFor = 10'000'000;
// WebKit's own code for a load a policy decision ended, which every captured download is.
constexpr int kPolicyInterrupted = 102, kFrameLoadInterrupted = 302;

// ---- events by value, as each firmware family lays them out ----
struct Mouse { std::int32_t type, button; Point position; std::uint32_t modifiers, zero; };
static_assert(sizeof(Mouse) == 0x20);
struct EarlyMouse {
  std::int32_t type, button;
  std::uint16_t buttons; std::uint8_t pad0[6];
  Point position, global;
  std::uint8_t zeros[12];
  std::int32_t clicks;
  std::uint32_t modifiers, pad1;
};
static_assert(sizeof(EarlyMouse) == 0x48 && offsetof(EarlyMouse, clicks) == 0x3c && offsetof(EarlyMouse, modifiers) == 0x40);
struct Wheel { std::int32_t type, pad0; Point position; Size delta, ticks; std::uint32_t modifiers, pad1; };
static_assert(sizeof(Wheel) == 0x40);
struct EarlyWheel {
  std::int32_t type, pad0;
  Point position, global;
  Size delta, ticks;
  std::uint8_t one, pad1[3];
  std::uint32_t modifiers;
};
static_assert(sizeof(EarlyWheel) == 0x50 && offsetof(EarlyWheel, modifiers) == 0x4c);
enum { kDown, kUp, kMove, kWheel = 6 };

// ---- the engine's functions, looked up once ----
struct Api {
  Ref (*ContextConfigurationCreate)();
  void (*ContextConfigurationSetWebProcessPath)(Ref, Ref);
  void (*ContextConfigurationSetNetworkProcessPath)(Ref, Ref);
  void (*ContextConfigurationSetUserId)(Ref, std::int32_t);
  Ref (*ContextCreateWithConfiguration)(Ref);
  void (*ContextSetDownloadClient)(Ref, const void*);
  Ref (*WebsiteDataStoreCreateNonPersistentDataStore)();
  Ref (*WebsiteDataStoreConfigurationCreate)();
  void (*WebsiteDataStoreConfigurationSetCookieStorageFile)(Ref, Ref);
  Ref (*WebsiteDataStoreCreateWithConfiguration)(Ref);
  Ref (*PreferencesCreate)();
  void (*PreferencesSetAcceleratedCompositingEnabled)(Ref, bool);
  void (*PreferencesSetAcceleratedDrawingEnabled)(Ref, bool);
  void (*PreferencesSetCanvasUsesAcceleratedDrawing)(Ref, bool);
  void (*PreferencesSetThreadedScrollingEnabled)(Ref, bool);
  void (*PreferencesSetJavaScriptEnabled)(Ref, bool);
  void (*PreferencesSetJavaScriptCanOpenWindowsAutomatically)(Ref, bool);
  Ref (*PageConfigurationCreate)();
  void (*PageConfigurationSetContext)(Ref, Ref);
  void (*PageConfigurationSetPreferences)(Ref, Ref);
  void (*PageConfigurationSetRelatedPage)(Ref, Ref);
  void (*PageConfigurationSetWebsiteDataStore)(Ref, Ref);
  void (*PageConfigurationSetUserContentController)(Ref, Ref);
  Ref (*UserContentControllerCreate)();
  void (*UserContentControllerAddUserScript)(Ref, Ref);
  Ref (*UserScriptCreateWithSource)(Ref, std::int32_t, bool);
  Ref (*ViewCreate)(Ref);
  Ref (*ViewGetPage)(Ref);
  void (*ViewSetSize)(Ref, Size);
  void (*ViewSetVisible)(Ref, bool);
  void (*ViewSetActive)(Ref, bool);
  void (*ViewSetFocus)(Ref, bool);
  void (*ViewSetViewClient)(Ref, const void*);
  void (*PageSetCustomBackingScaleFactor)(Ref, double);
  void (*PageSetPageUIClient)(Ref, const void*);
  void (*PageSetPageNavigationClient)(Ref, const void*);
  void (*PageSetPagePolicyClient)(Ref, const void*);
  void (*PageLoadURL)(Ref, Ref);
  void (*PageLoadHTMLString)(Ref, Ref, Ref);
  void (*PageRunJavaScriptInMainFrame)(Ref, Ref, void*, void (*)(Ref, Ref, void*));
  void (*PageClose)(Ref);
  void (*PageGoBack)(Ref);
  void (*PageReload)(Ref);
  Ref (*PageGetBackForwardList)(Ref);
  Ref (*BackForwardListGetBackItem)(Ref);
  Ref (*BackForwardListItemCopyURL)(Ref);
  void (*Paint)(Ref, unsigned char*, Size, Rect);
  void* PageHandleMouseEvent;
  void* PageHandleWheelEvent;
  void* ViewHandleMouseEvent;
  void* ViewHandleWheelEvent;
  void (*FramePolicyListenerUse)(Ref);
  void (*FramePolicyListenerDownload)(Ref);
  void (*FramePolicyListenerIgnore)(Ref);
  bool (*NavigationActionShouldPerformDownload)(Ref);
  Ref (*NavigationActionCopyRequest)(Ref);
  bool (*NavigationResponseCanShowMIMEType)(Ref);
  Ref (*NavigationResponseCopyResponse)(Ref);
  Ref (*URLRequestCopyURL)(Ref);
  Ref (*URLRequestCopyHTTPMethod)(Ref);
  Ref (*URLResponseCopyURL)(Ref);
  Ref (*URLResponseCopyMIMEType)(Ref);
  Ref (*URLResponseCopySuggestedFilename)(Ref);
  std::int32_t (*URLResponseHTTPStatusCode)(Ref);
  bool (*URLResponseIsAttachment)(Ref);
  Ref (*DownloadCopyRequest)(Ref);
  void* DownloadCancel;
  Ref (*AuthenticationChallengeGetDecisionListener)(Ref);
  void (*AuthenticationDecisionListenerRejectProtectionSpaceAndContinue)(Ref);
  std::int32_t (*ErrorGetErrorCode)(Ref);
  Ref (*URLCreateWithUTF8CString)(const char*);
  Ref (*URLCopyString)(Ref);
  Ref (*StringCreateWithUTF8CString)(const char*);
  std::size_t (*StringGetMaximumUTF8CStringSize)(Ref);
  std::size_t (*StringGetUTF8CString)(Ref, char*, std::size_t);
  Ref (*Retain)(Ref);
  void (*Release)(Ref);
  void (*RunLoopInitializeMain)();
  void (*CycleNumber)(unsigned);
  void (*CycleString)(const void*);
};
Api api;

struct Profile {
  std::uint32_t version = 0;
  bool view_paint = false;    // WKPagePaint is missing: the view paints
  bool legacy_policy = false; // decisions come through the page policy client
  bool early_events = false;  // before 3.00: events go to the view, in the older layouts
  bool early_cancel = false;  // before 6.00: WKDownloadCancel takes the download alone
} profile;

web_browser::Status current{"off", ""};
char word[40] = "", sandbox_lib[96] = "";
bool guarded = false; // prepare() left the marker started() removes

// ---- clients: tables of callbacks at the offsets the engine reads ----
struct ViewClient { std::int32_t version, pad; const void* info; void* calls[7]; };
struct DownloadClient { std::int32_t version, pad; const void* info; void* calls[11]; };
static_assert(sizeof(DownloadClient) == 104);
struct NavigationClient { std::int32_t version, pad; const void* info; void* calls[21]; };
struct PolicyClient { std::int32_t version, pad; const void* info; void* calls[6]; };
struct UiClient { std::int32_t version, pad; const void* info; void* calls[43]; };
static_assert(sizeof(UiClient) == 360);

// A window the page believes it opened (Options::hold_windows), closed a little later.
struct Held { Ref preferences, view, page; std::string address; std::int64_t until; };
struct Session {
  Ref preferences = nullptr, view = nullptr, page = nullptr;
  std::string address; // opened once the blank page is there
  std::string home;    // the address the app asked for last
  bool blank = true, dirty = false, pressed = false, loading = false, working = false;
  std::int64_t opened_at = 0, painted_at = 0;
  std::vector<std::string> trail; // addresses navigated to since the last page, newest first
  web_browser::Options options;
  Ref store = nullptr; // Options::own_cookies: this page's own, in place of data_store
  std::string token;   // in front of what a script of run() answers
  std::vector<Held> held;
  unsigned downloads = 0, popups = 0, frames = 0, kept_out = 0, windows = 0;
  std::int64_t slowest_paint = 0, slowest_turn = 0; // what held the app's frame, for the log
};
struct Cancel { Ref download; };

Ref context = nullptr, data_store = nullptr;
bool run_loop = false;
int path_index = 0;       // the child programs' location in use
bool path_proven = false; // a page has been shown from it
Session* session = nullptr;
std::deque<web_browser::Event> events;
std::vector<Cancel> cancels;
unsigned char* frames[2] = {};
std::string shown[2]; // the image each buffer is registered as
int back_buffer = 0;
unsigned frame_serial = 0;

void emit(web_browser::Event event) {
  if (events.size() < 64) events.push_back(std::move(event));
}

// Takes ownership of `string`.
std::string take_text(Ref string, std::size_t limit) {
  std::string out;
  if (!string) return out;
  const std::size_t capacity = api.StringGetMaximumUTF8CStringSize(string);
  if (capacity && capacity <= limit * 4 + 16) {
    out.resize(capacity);
    const std::size_t written = api.StringGetUTF8CString(string, out.data(), capacity);
    out.resize(written ? written - 1 : 0);
  }
  api.Release(string);
  if (out.size() > limit) out.clear();
  return out;
}
std::string take_url(Ref url) {
  if (!url) return {};
  std::string out = take_text(api.URLCopyString(url), 8192);
  api.Release(url);
  return out;
}
bool web(const std::string& url) { return url.starts_with("https://") || url.starts_with("http://"); }

// The host alone goes to the log: paths and queries carry a file's signed token.
std::string host_of(const std::string& url) {
  const std::size_t start = url.find("://");
  if (start == std::string::npos) return "-";
  const std::size_t end = url.find_first_of("/?#", start + 3);
  return url.substr(start + 3, end == std::string::npos ? std::string::npos : end - start - 3);
}

void remember(const std::string& url) {
  if (!session || !web(url)) return;
  auto& trail = session->trail;
  trail.erase(std::remove(trail.begin(), trail.end(), url), trail.end());
  trail.insert(trail.begin(), url);
  if (trail.size() > 8) trail.pop_back();
}

bool wanted_file(Ref response, bool can_show) {
  const int status = api.URLResponseHTTPStatusCode(response);
  return (api.URLResponseIsAttachment(response) || !can_show) && status >= 200 && status <= 299 && status != 204 && status != 205;
}

void decide_response(Ref response, bool can_show, Ref listener) {
  if (!response) return api.FramePolicyListenerIgnore(listener);
  if (wanted_file(response, can_show)) return api.FramePolicyListenerDownload(listener);
  api.FramePolicyListenerUse(listener);
}

void popup(const std::string& url) {
  if (session) ++session->popups;
  emit({.type = "popup", .url = web(url) ? url : ""});
}

// An address outside the domains the app asked the page to stay on: an ad's redirect or frame.
bool kept_out(const std::string& url) {
  if (!session || session->blank || session->options.stay_on.empty() || !web(url)) return false;
  std::string host = host_of(url);
  host = host.substr(host.rfind('@') + 1); // npos + 1 is 0
  host = host.substr(0, host.find(':'));
  for (char& c : host) if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
  const auto within = [&host](const std::string& domain) {
    return host == domain || (host.size() > domain.size() && host.ends_with(domain) && host[host.size() - domain.size() - 1] == '.');
  };
  const auto& domains = session->options.stay_on;
  if (std::any_of(domains.begin(), domains.end(), within)) return false;
  if (++session->kept_out <= 20) async_log::write("[web-browser] kept out %s", host.c_str());
  popup(url);
  return true;
}

// ---- callbacks ----
void on_needs_display(Ref, Rect, const void*) { if (session) session->dirty = true; }

void on_action(Ref, Ref action, Ref listener, Ref, const void*) {
  if (Ref request = api.NavigationActionCopyRequest(action)) {
    const std::string url = take_url(api.URLRequestCopyURL(request));
    api.Release(request);
    if (kept_out(url)) return api.FramePolicyListenerIgnore(listener);
    remember(url);
  }
  if (api.NavigationActionShouldPerformDownload && api.NavigationActionShouldPerformDownload(action))
    return api.FramePolicyListenerDownload(listener);
  api.FramePolicyListenerUse(listener);
}
void on_response(Ref, Ref navigation, Ref listener, Ref, const void*) {
  Ref response = api.NavigationResponseCopyResponse(navigation);
  decide_response(response, api.NavigationResponseCanShowMIMEType(navigation), listener);
  if (response) api.Release(response);
}
void on_legacy_action(Ref, Ref, std::uint32_t, std::uint32_t, std::int32_t, Ref, Ref request, Ref listener, Ref, const void*) {
  if (request) {
    const std::string url = take_url(api.URLRequestCopyURL(request));
    if (kept_out(url)) return api.FramePolicyListenerIgnore(listener);
    remember(url);
  }
  api.FramePolicyListenerUse(listener);
}
void on_legacy_window(Ref, Ref, std::uint32_t, std::uint32_t, std::int32_t, Ref request, Ref, Ref listener, Ref, const void*) {
  popup(request ? take_url(api.URLRequestCopyURL(request)) : "");
  api.FramePolicyListenerIgnore(listener);
}
void on_legacy_response(Ref, Ref, Ref response, Ref, bool can_show, Ref listener, Ref, const void*) {
  decide_response(response, can_show, listener);
}
// The held window's own loads: only its blank page. An address it is sent to later is a popup's too.
void on_held_action(Ref page, Ref action, Ref listener, Ref, const void*) {
  std::string url;
  if (Ref request = api.NavigationActionCopyRequest(action)) {
    url = take_url(api.URLRequestCopyURL(request));
    api.Release(request);
  }
  if (url == "about:blank") return api.FramePolicyListenerUse(listener);
  api.FramePolicyListenerIgnore(listener);
  if (!session || !web(url)) return;
  for (auto& window : session->held)
    if (window.page == page && std::exchange(window.address, url) != url) popup(url);
}
void on_held_response(Ref, Ref, Ref listener, Ref, const void*) { api.FramePolicyListenerIgnore(listener); }

void on_challenge(Ref, Ref challenge, const void*);

void close_held(const Held& window) {
  api.PageSetPageUIClient(window.page, nullptr);
  api.PageSetPageNavigationClient(window.page, nullptr);
  api.PageClose(window.page);
  api.Release(window.view);
  api.Release(window.preferences);
}
// As Pegasus DL+ does: the opener's own process gets a page of its own, never seen and with scripts off.
Ref hold_window(Ref opener, const std::string& url) {
  if (!session || !session->options.hold_windows || opener != session->page || session->held.size() >= 2 ||
      !api.PageConfigurationSetRelatedPage || profile.legacy_policy) return nullptr;
  Held window{api.PreferencesCreate(), nullptr, nullptr, url, hui::sys::monotonic_us() + kHeldFor};
  if (!window.preferences) return nullptr;
  api.PreferencesSetJavaScriptEnabled(window.preferences, false);
  api.PreferencesSetAcceleratedCompositingEnabled(window.preferences, false);
  api.PreferencesSetAcceleratedDrawingEnabled(window.preferences, false);
  api.PreferencesSetCanvasUsesAcceleratedDrawing(window.preferences, false);
  api.PreferencesSetThreadedScrollingEnabled(window.preferences, false);
  if (Ref configuration = api.PageConfigurationCreate()) {
    api.PageConfigurationSetContext(configuration, context);
    api.PageConfigurationSetWebsiteDataStore(configuration, session->store ? session->store : data_store);
    api.PageConfigurationSetPreferences(configuration, window.preferences);
    api.PageConfigurationSetRelatedPage(configuration, opener);
    window.view = api.ViewCreate(configuration);
    api.Release(configuration);
  }
  if (window.view) window.page = api.ViewGetPage(window.view);
  if (!window.page) {
    if (window.view) api.Release(window.view);
    api.Release(window.preferences);
    return nullptr;
  }
  api.ViewSetSize(window.view, {double(web_browser::kWidth), double(web_browser::kHeight)});
  api.ViewSetVisible(window.view, false);
  api.ViewSetActive(window.view, false);
  api.ViewSetFocus(window.view, false);
  NavigationClient navigation{};
  navigation.calls[0] = reinterpret_cast<void*>(on_held_action);
  navigation.calls[1] = reinterpret_cast<void*>(on_held_response);
  navigation.calls[14] = reinterpret_cast<void*>(on_challenge);
  api.PageSetPageNavigationClient(window.page, &navigation);
  const UiClient ui{}; // a window it asks for in turn never opens
  api.PageSetPageUIClient(window.page, &ui);
  session->held.push_back(window);
  if (++session->windows <= 5) async_log::write("[web-browser] window held for %s", url.empty() ? "a blank page" : host_of(url).c_str());
  return api.Retain(window.page); // the engine keeps this reference
}
// Returning no page keeps a window from opening; the app decides what to do with the address.
Ref on_new_page(Ref opener, Ref request, Ref, std::uint32_t, std::int32_t, const void*) {
  const std::string url = request ? take_url(api.URLRequestCopyURL(request)) : "";
  popup(url);
  return hold_window(opener, url);
}
Ref on_early_new_page(Ref, Ref, std::uint32_t, std::int32_t, const void*) { return nullptr; }
// prompt() is how the scripts of page_workers and of run() reach the app; the page's own get no answer, as
// without this.
Ref on_prompt(Ref page, Ref message, Ref, Ref, const void*) {
  if (!session || page != session->page || !message || (!session->options.web_assembly && session->token.empty())) return nullptr;
  const std::string text = take_text(api.Retain(message), 32u << 20);
  if (!session->token.empty() && text.starts_with(session->token)) {
    emit({.type = "answer", .text = text.substr(session->token.size(), 256u << 10)});
    return api.StringCreateWithUTF8CString("");
  }
  if (!session->options.web_assembly || !page_workers::mine(text)) return nullptr;
  return api.StringCreateWithUTF8CString(page_workers::answer(text).c_str());
}

void on_start(Ref, Ref, Ref, const void*) {
  if (!session || session->blank) return;
  session->loading = true;
  emit({.type = "loading"});
}
void on_commit(Ref, Ref, Ref, const void*) {
  if (!session) return;
  if (!session->blank) {
    // The newest address is the page's own: its frames load after it.
    web_browser::Event event{.type = "page"};
    event.links = std::move(session->trail);
    session->trail.clear();
    emit(std::move(event));
    // In case this engine took no user script: before the page's own scripts have loaded.
    if (session->options.web_assembly && api.PageRunJavaScriptInMainFrame) {
      if (Ref script = api.StringCreateWithUTF8CString(page_workers::script("commit").c_str())) {
        api.PageRunJavaScriptInMainFrame(session->page, script, nullptr, [](Ref, Ref, void*) {});
        api.Release(script);
      }
    }
  }
  session->dirty = true;
}
void on_finish(Ref, Ref, Ref, const void*) {
  if (!session) return;
  if (session->blank) {
    // Opened from tick(): a load started inside this callback would replace the one just reported.
    session->blank = false;
    path_proven = true;
    return;
  }
  session->loading = false;
  emit({.type = "loaded"});
}
void on_fail(Ref, Ref, Ref error, Ref, const void*) {
  if (!session || session->blank) return;
  const int code = error ? api.ErrorGetErrorCode(error) : 0;
  session->loading = false;
  // A load that turned into a download, or was replaced by another one, left the page as it was.
  if (code == kPolicyInterrupted || code == kFrameLoadInterrupted || code == -999) return emit({.type = "loaded"});
  async_log::write("[web-browser] page failed, code %d", code);
  emit({.type = "failed", .error = std::to_string(code)});
}
void on_challenge(Ref, Ref challenge, const void*) {
  async_log::write("[web-browser] a certificate or sign-in request was refused");
  if (Ref listener = api.AuthenticationChallengeGetDecisionListener(challenge))
    api.AuthenticationDecisionListenerRejectProtectionSpaceAndContinue(listener);
}
void on_download_challenge(Ref, Ref, Ref challenge, const void*) { on_challenge(nullptr, challenge, nullptr); }
void on_crash(Ref, const void*) {
  async_log::write("[web-browser] the page's process ended unexpectedly");
  emit({.type = "crashed"});
}

// The app downloads the file itself: the engine's own transfer is stopped as soon as it is described.
void on_download_response(Ref, Ref download, Ref response, const void*) {
  if (cancels.size() < 16) cancels.push_back({api.Retain(download)});
  if (!session || !response) return;
  web_browser::Event event{.type = "download"};
  event.url = take_url(api.URLResponseCopyURL(response));
  event.mime = take_text(api.URLResponseCopyMIMEType(response), 128);
  event.filename = take_text(api.URLResponseCopySuggestedFilename(response), 512);
  const int status = api.URLResponseHTTPStatusCode(response);
  std::string method = "GET", asked;
  if (Ref request = api.DownloadCopyRequest(download)) {
    method = take_text(api.URLRequestCopyHTTPMethod(request), 16);
    asked = take_url(api.URLRequestCopyURL(request));
    api.Release(request);
  }
  async_log::write("[web-browser] download from %s: HTTP %d %s %s", host_of(event.url).c_str(), status, method.c_str(), event.mime.c_str());
  if (!web(event.url) || status < 200 || status > 299 || (!method.empty() && method != "GET")) return;
  if (web(asked)) event.links.push_back(asked);
  for (const auto& url : session->trail)
    if (url != event.url && url != asked) event.links.push_back(url);
  ++session->downloads;
  emit(std::move(event));
}

const DownloadClient kDownloadClient = {0, 0, nullptr, {nullptr, reinterpret_cast<void*>(on_download_challenge),
                                                        reinterpret_cast<void*>(on_download_response)}};
const ViewClient kViewClient = {0, 0, nullptr, {reinterpret_cast<void*>(on_needs_display)}};

// ---- bringing the engine up, before the app leaves its sandbox ----
bool load_module(std::uint32_t id, const char* name, bool optional) {
  int state = sceSysmoduleIsLoadedInternal(id);
  if (state == 0) return true;
  if (optional && static_cast<std::uint32_t>(state) == 0x805A1000u) return true; // not on this firmware
  const int result = sceSysmoduleLoadModuleInternal(id);
  state = sceSysmoduleIsLoadedInternal(id);
  hui::sys::log("[web-browser] %s load=0x%08x loaded=0x%08x", name, static_cast<unsigned>(result), static_cast<unsigned>(state));
  if (state == 0 || optional) return true;
  char text[96];
  std::snprintf(text, sizeof text, "%s 0x%08x", name, static_cast<unsigned>(result));
  current = {"failed", text};
  return false;
}

// sceKernelDlsym finds none of the engine's functions (13.20), so they are imports the console fills in as
// the module loads. One this firmware lacks is left pointing elsewhere: only code of the module counts.
template <class T> bool find(const WebModuleInfo& module, void (*import)(), T& out) {
  const auto* at = reinterpret_cast<const unsigned char*>(import);
  out = nullptr;
  for (std::uint32_t i = 0; i < module.count && i < 4; ++i) {
    const WebModuleSegment& segment = module.segments[i];
    if ((segment.protection & 4) && at >= segment.address && at < segment.address + segment.size)
      out = reinterpret_cast<T>(import);
  }
  return out != nullptr;
}

// Never inlined: the imports' addresses must not be read before the module is loaded.
[[gnu::noinline]] bool resolve(const WebModuleInfo& module) {
  const char* missing = nullptr;
#define NEED(name) if (!find(module, &WK##name, api.name) && !missing) missing = "WK" #name
#define WANT(name) find(module, &WK##name, api.name)
  NEED(ContextConfigurationCreate); NEED(ContextConfigurationSetWebProcessPath); NEED(ContextConfigurationSetNetworkProcessPath);
  NEED(ContextConfigurationSetUserId); NEED(ContextCreateWithConfiguration); NEED(ContextSetDownloadClient);
  NEED(WebsiteDataStoreCreateNonPersistentDataStore); NEED(PreferencesCreate);
  WANT(WebsiteDataStoreConfigurationCreate); WANT(WebsiteDataStoreConfigurationSetCookieStorageFile); WANT(WebsiteDataStoreCreateWithConfiguration);
  NEED(PreferencesSetAcceleratedCompositingEnabled); NEED(PreferencesSetAcceleratedDrawingEnabled);
  NEED(PreferencesSetCanvasUsesAcceleratedDrawing); NEED(PreferencesSetThreadedScrollingEnabled);
  NEED(PreferencesSetJavaScriptEnabled); WANT(PreferencesSetJavaScriptCanOpenWindowsAutomatically);
  NEED(PageConfigurationCreate); NEED(PageConfigurationSetContext); NEED(PageConfigurationSetPreferences);
  WANT(PageConfigurationSetRelatedPage); WANT(PageConfigurationSetUserContentController); WANT(UserContentControllerCreate);
  WANT(UserContentControllerAddUserScript); WANT(UserScriptCreateWithSource);
  NEED(PageConfigurationSetWebsiteDataStore); NEED(ViewCreate); NEED(ViewGetPage); NEED(ViewSetSize); NEED(ViewSetVisible);
  NEED(ViewSetActive); NEED(ViewSetFocus); NEED(ViewSetViewClient); NEED(PageSetCustomBackingScaleFactor);
  NEED(PageSetPageUIClient); NEED(PageSetPageNavigationClient); WANT(PageSetPagePolicyClient); NEED(PageLoadURL);
  NEED(PageLoadHTMLString); NEED(PageClose); WANT(PageRunJavaScriptInMainFrame); WANT(PageGoBack); WANT(PageReload); WANT(PageGetBackForwardList); WANT(BackForwardListGetBackItem);
  WANT(BackForwardListItemCopyURL); WANT(PageHandleMouseEvent); WANT(PageHandleWheelEvent); WANT(ViewHandleMouseEvent);
  WANT(ViewHandleWheelEvent); NEED(FramePolicyListenerUse); NEED(FramePolicyListenerDownload); NEED(FramePolicyListenerIgnore);
  WANT(NavigationActionShouldPerformDownload); WANT(NavigationActionCopyRequest); WANT(NavigationResponseCanShowMIMEType);
  WANT(NavigationResponseCopyResponse); NEED(URLRequestCopyURL); NEED(URLRequestCopyHTTPMethod); NEED(URLResponseCopyURL);
  NEED(URLResponseCopyMIMEType); NEED(URLResponseCopySuggestedFilename); NEED(URLResponseHTTPStatusCode);
  NEED(URLResponseIsAttachment); NEED(DownloadCopyRequest); NEED(DownloadCancel); NEED(AuthenticationChallengeGetDecisionListener);
  NEED(AuthenticationDecisionListenerRejectProtectionSpaceAndContinue); NEED(ErrorGetErrorCode); NEED(URLCreateWithUTF8CString);
  NEED(URLCopyString); NEED(StringCreateWithUTF8CString); NEED(StringGetMaximumUTF8CStringSize); NEED(StringGetUTF8CString);
  NEED(Retain); NEED(Release); NEED(RunLoopInitializeMain);
#undef NEED
#undef WANT
  profile.view_paint = !find(module, &WKPagePaint, api.Paint);
  if (profile.view_paint && !find(module, &WKViewPaint, api.Paint) && !missing) missing = "WKPagePaint";
  profile.legacy_policy = !api.NavigationActionCopyRequest || !api.NavigationResponseCopyResponse || !api.NavigationResponseCanShowMIMEType;
  if (profile.legacy_policy && !api.PageSetPagePolicyClient && !missing) missing = "WKPageSetPagePolicyClient";
  // The version picks between functions of one name that take different arguments; what is there decides the rest.
  profile.early_events = profile.version < 0x03000000u;
  profile.early_cancel = profile.version < 0x06000000u;
  if (profile.early_events ? !api.ViewHandleMouseEvent || !api.ViewHandleWheelEvent : !api.PageHandleMouseEvent || !api.PageHandleWheelEvent)
    if (!missing) missing = "WKPageHandleMouseEvent";
  if (profile.early_events ? !find(module, &_ZN3WTF7RunLoop5cycleERKNS_6StringE, api.CycleString)
                           : !find(module, &_ZN3WTF7RunLoop5cycleEj, api.CycleNumber))
    if (!missing) missing = "RunLoop::cycle";
  if (missing) current = {"failed", missing};
  return !missing;
}

bool file_there(const char* path) {
  struct stat info;
  return !stat(path, &info) && S_ISREG(info.st_mode);
}

// The payload's one-line answer: the libraries mapped into this sandbox, or why not.
std::string ask_payload() {
  struct stat root;
  if (stat("/", &root)) return "fail root";
  char request[160];
  std::snprintf(request, sizeof request, "OBM1\n" PS5_REACT_TITLE "\n%d\n%s\n%llu\n%llu\n", static_cast<int>(getpid()), word,
                static_cast<unsigned long long>(root.st_dev), static_cast<unsigned long long>(root.st_ino));
  std::string error;
  const int socket = payload_loader::send("browser-map.elf", request, 8'000'000, "WebBrowser", error);
  if (socket < 0) return "fail loader";
  std::string line;
  for (char byte; line.size() < 200 && payload_loader::receive(socket, &byte, 1) == 1 && byte != '\n';) line += byte;
  payload_loader::close(socket);
  return line.empty() ? "fail no answer" : line;
}

// ---- pages ----
// Where the two child programs are, for whichever root the system resolves the path from: the app's
// sandbox (Pegasus's case, which never leaves it), the console's root, the sandbox seen from there.
std::string child_path(int index, const char* name) {
  switch (index) {
    case 0: return std::string(sandbox_lib) + "/" + name;
    case 1: return std::string("/system_ex/common_ex/lib/") + name;
    default: return {};
  }
}

bool create_context() {
  int user = -1;
  if (sceUserServiceGetInitialUser(&user) != 0 || user == -1) return false;
  Ref configuration = api.ContextConfigurationCreate();
  if (!configuration) return false;
  Ref web_path = api.StringCreateWithUTF8CString(child_path(path_index, "NKWebProcess.self").c_str());
  Ref network_path = api.StringCreateWithUTF8CString(child_path(path_index, "NKNetworkProcess.self").c_str());
  if (web_path && network_path) {
    api.ContextConfigurationSetWebProcessPath(configuration, web_path);
    api.ContextConfigurationSetNetworkProcessPath(configuration, network_path);
    api.ContextConfigurationSetUserId(configuration, user);
    context = api.ContextCreateWithConfiguration(configuration);
  }
  if (web_path) api.Release(web_path);
  if (network_path) api.Release(network_path);
  api.Release(configuration);
  if (!context) return false;
  api.ContextSetDownloadClient(context, &kDownloadClient);
  data_store = api.WebsiteDataStoreCreateNonPersistentDataStore();
  return data_store != nullptr;
}

void release_context() {
  if (context) { api.ContextSetDownloadClient(context, nullptr); api.Release(context); }
  if (data_store) api.Release(data_store);
  context = data_store = nullptr;
}

// ---- a page with cookies of its own ----
// The engine keeps them in a file of the title's temporary folder, which the console empties when the app
// closes; here it goes with the page. The engine's processes see that folder from the sandbox's root.
constexpr const char* kJarFolder = "/download0/page-cookies";
std::string jar_folder() {
  char real[PATH_MAX];
  return host::resolve_path(kJarFolder, real, sizeof real) ? real : "";
}
void drop_jar() {
  const std::string folder = jar_folder();
  if (folder.empty()) return;
  for (const char* name : {"/jar.db", "/jar.db-wal", "/jar.db-shm", "/jar.db-journal"}) unlink((folder + name).c_str());
  rmdir(folder.c_str());
}
Ref own_store() {
  if (!api.WebsiteDataStoreConfigurationCreate || !api.WebsiteDataStoreConfigurationSetCookieStorageFile || !api.WebsiteDataStoreCreateWithConfiguration) {
    async_log::write("[web-browser] this firmware keeps a page's cookies to itself");
    return nullptr;
  }
  const std::string folder = jar_folder();
  if (folder.empty()) return nullptr;
  drop_jar();
  // The engine's network process may run as another user.
  if ((mkdir(folder.c_str(), 0777) && errno != EEXIST) || chmod(folder.c_str(), 0777)) {
    async_log::write("[web-browser] no folder for the page's cookies, errno=%d", errno);
    return nullptr;
  }
  Ref configuration = api.WebsiteDataStoreConfigurationCreate();
  Ref file = api.StringCreateWithUTF8CString(((path_index == 0 ? std::string(kJarFolder) : folder) + "/jar.db").c_str());
  Ref store = nullptr;
  if (configuration && file) {
    api.WebsiteDataStoreConfigurationSetCookieStorageFile(configuration, file);
    store = api.WebsiteDataStoreCreateWithConfiguration(configuration);
  }
  for (Ref item : {configuration, file}) if (item) api.Release(item);
  async_log::write("[web-browser] the page %s", store ? "has cookies of its own" : "got no store for its cookies");
  return store;
}

void drop_images() {
  for (auto& name : shown) {
    if (!name.empty()) er_image_unload(name.c_str());
    name.clear();
  }
}

void load(const std::string& address) {
  if (!session->page) return;
  session->home = address;
  if (Ref url = api.URLCreateWithUTF8CString(address.c_str())) {
    api.PageLoadURL(session->page, url);
    api.Release(url);
  }
}

void install_clients() {
  NavigationClient navigation{};
  if (!profile.legacy_policy) {
    navigation.calls[0] = reinterpret_cast<void*>(on_action);
    navigation.calls[1] = reinterpret_cast<void*>(on_response);
  }
  navigation.calls[3] = reinterpret_cast<void*>(on_start);
  navigation.calls[5] = reinterpret_cast<void*>(on_fail);
  navigation.calls[6] = reinterpret_cast<void*>(on_commit);
  navigation.calls[7] = reinterpret_cast<void*>(on_finish);
  navigation.calls[8] = reinterpret_cast<void*>(on_fail);
  navigation.calls[14] = reinterpret_cast<void*>(on_challenge);
  navigation.calls[15] = reinterpret_cast<void*>(on_crash);
  api.PageSetPageNavigationClient(session->page, &navigation);
  UiClient ui{};
  ui.calls[8] = reinterpret_cast<void*>(on_prompt);
  if (profile.legacy_policy) {
    PolicyClient policy{};
    policy.version = 1;
    policy.calls[1] = reinterpret_cast<void*>(on_legacy_window);
    policy.calls[4] = reinterpret_cast<void*>(on_legacy_action);
    policy.calls[5] = reinterpret_cast<void*>(on_legacy_response);
    api.PageSetPagePolicyClient(session->page, &policy);
    ui.calls[0] = reinterpret_cast<void*>(on_early_new_page);
  } else {
    ui.version = 1;
    ui.calls[39] = reinterpret_cast<void*>(on_new_page);
  }
  api.PageSetPageUIClient(session->page, &ui);
}
static_assert(offsetof(UiClient, calls) + 39 * sizeof(void*) == 328);

// Gives the page about to be made the WebAssembly this engine lacks.
void add_web_assembly(Ref configuration) {
  page_workers::open();
  if (!api.PageConfigurationSetUserContentController || !api.UserContentControllerCreate || !api.UserContentControllerAddUserScript ||
      !api.UserScriptCreateWithSource) {
    async_log::write("[web-browser] this firmware takes no user script%s", api.PageRunJavaScriptInMainFrame ? "" : ", so its pages have no WebAssembly");
    return;
  }
  Ref source = api.StringCreateWithUTF8CString(page_workers::script("start").c_str());
  Ref script = source ? api.UserScriptCreateWithSource(source, 0, true) : nullptr; // at the document's start, main frame only
  Ref controller = script ? api.UserContentControllerCreate() : nullptr;
  if (controller) {
    api.UserContentControllerAddUserScript(controller, script);
    api.PageConfigurationSetUserContentController(configuration, controller);
  }
  for (Ref item : {source, script, controller}) if (item) api.Release(item);
}

// Opens the blank page every session starts from: it proves the child programs run.
bool begin(std::string& error) {
  if (!context && !create_context()) { release_context(); error = "the engine's processes could not be set up"; return false; }
  session->preferences = api.PreferencesCreate();
  if (!session->preferences) { error = "no preferences"; return false; }
  // The page is painted into memory, so everything the GPU would draw is off.
  api.PreferencesSetAcceleratedCompositingEnabled(session->preferences, false);
  api.PreferencesSetAcceleratedDrawingEnabled(session->preferences, false);
  api.PreferencesSetCanvasUsesAcceleratedDrawing(session->preferences, false);
  api.PreferencesSetThreadedScrollingEnabled(session->preferences, false);
  if (api.PreferencesSetJavaScriptCanOpenWindowsAutomatically)
    api.PreferencesSetJavaScriptCanOpenWindowsAutomatically(session->preferences, true);
  Ref configuration = api.PageConfigurationCreate();
  if (!configuration) { error = "no page configuration"; return false; }
  api.PageConfigurationSetContext(configuration, context);
  api.PageConfigurationSetPreferences(configuration, session->preferences);
  if (session->options.own_cookies) session->store = own_store();
  api.PageConfigurationSetWebsiteDataStore(configuration, session->store ? session->store : data_store);
  if (session->options.web_assembly) add_web_assembly(configuration);
  session->view = api.ViewCreate(configuration);
  api.Release(configuration);
  session->page = session->view ? api.ViewGetPage(session->view) : nullptr;
  if (!session->page) { error = "no page"; return false; }
  api.PageSetCustomBackingScaleFactor(session->page, 1.0);
  api.ViewSetSize(session->view, {double(web_browser::kWidth), double(web_browser::kHeight)});
  api.ViewSetVisible(session->view, true);
  api.ViewSetActive(session->view, true);
  api.ViewSetFocus(session->view, true);
  api.ViewSetViewClient(session->view, &kViewClient);
  install_clients();
  session->blank = true;
  session->opened_at = hui::sys::monotonic_us();
  Ref html = api.StringCreateWithUTF8CString("<!doctype html><html><body></body></html>");
  Ref base = api.URLCreateWithUTF8CString("about:blank");
  api.PageLoadHTMLString(session->page, html, base);
  if (html) api.Release(html);
  if (base) api.Release(base);
  return true;
}

void flush_cancels() {
  std::vector<Cancel> pending;
  pending.swap(cancels);
  for (const Cancel& item : pending) {
    if (profile.early_cancel) reinterpret_cast<void (*)(Ref)>(api.DownloadCancel)(item.download);
    else reinterpret_cast<void (*)(Ref, const void*, const void*)>(api.DownloadCancel)(item.download, nullptr, nullptr);
    api.Release(item.download);
  }
}

void end_page() {
  if (!session) return;
  page_workers::close();
  flush_cancels();
  if (session->preferences) api.PreferencesSetJavaScriptEnabled(session->preferences, false);
  for (const Held& window : session->held) close_held(window);
  session->held.clear();
  if (session->page) {
    api.PageSetPageUIClient(session->page, nullptr);
    api.PageSetPageNavigationClient(session->page, nullptr);
    if (profile.legacy_policy) api.PageSetPagePolicyClient(session->page, nullptr);
  }
  if (session->view) {
    api.ViewSetViewClient(session->view, nullptr);
    api.ViewSetFocus(session->view, false);
    api.ViewSetActive(session->view, false);
    api.ViewSetVisible(session->view, false);
  }
  if (session->page) api.PageClose(session->page);
  if (session->view) api.Release(session->view);
  if (session->preferences) api.Release(session->preferences);
  if (session->store) { api.Release(session->store); drop_jar(); }
  session->view = session->page = session->preferences = session->store = nullptr;
}

void paint() {
  const std::int64_t now = hui::sys::monotonic_us();
  if (!session->dirty || session->blank || now - session->painted_at < kFrameGap) return;
  session->dirty = false;
  session->painted_at = now;
  // The buffer shown before the last one: the screen has moved on from its image.
  std::string& name = shown[back_buffer];
  if (!name.empty()) er_image_unload(name.c_str());
  const Size size{double(web_browser::kWidth), double(web_browser::kHeight)};
  api.Paint(profile.view_paint ? session->view : session->page, frames[back_buffer], size, {{0, 0}, size});
  name = "@web:" + std::to_string(++frame_serial);
  if (!er_image_load_argb(name.c_str(), frames[back_buffer], web_browser::kWidth, web_browser::kHeight, true)) {
    name.clear();
    return;
  }
  // Only the newest frame matters to the app.
  std::erase_if(events, [](const web_browser::Event& event) { return event.type == "frame"; });
  emit({.type = "frame", .image = name});
  if (!session->frames++) async_log::write("[web-browser] first frame after %lldms", static_cast<long long>((now - session->opened_at) / 1000));
  back_buffer ^= 1;
  session->slowest_paint = std::max(session->slowest_paint, hui::sys::monotonic_us() - now);
}

void mouse(int type, double x, double y) {
  if (!session || !session->page || session->blank) return;
  x = std::clamp(x, 0.0, web_browser::kWidth - 1.0);
  y = std::clamp(y, 0.0, web_browser::kHeight - 1.0);
  const bool held = session->pressed;
  const std::int32_t button = held || type != kMove ? 0 : -2;
  const std::uint32_t modifiers = held ? 1u << 20 : 0;
  if (profile.early_events) {
    EarlyMouse event{};
    event.type = type;
    event.button = button;
    event.buttons = static_cast<std::uint16_t>((modifiers >> 20) & 7);
    event.position = event.global = {x, y};
    event.clicks = type < kMove;
    event.modifiers = modifiers & 0x1f;
    reinterpret_cast<void (*)(Ref, EarlyMouse)>(api.ViewHandleMouseEvent)(session->view, event);
  } else {
    reinterpret_cast<void (*)(Ref, Mouse)>(api.PageHandleMouseEvent)(session->page, Mouse{type, button, {x, y}, modifiers, 0});
  }
}
}

namespace web_browser {
Status status() { return current; }

void prepare() {
  WebSystemVersion version{};
  version.size = sizeof version;
  if (sceKernelGetSystemSwVersion(&version) != 0 || version.version < 0x01000000u) {
    current = {"failed", "firmware"};
    return;
  }
  profile.version = version.version;
  // This browser is the default; choosing the PS5's leaves a file in the title's folder, which some
  // consoles show inside the sandbox and others do not: there the payload, which sees it always, answers.
  struct stat info;
  char console[96];
  std::snprintf(console, sizeof console, "%s/console", kFolder);
  if (!stat(console, &info)) return;
  const char* random = sceKernelGetFsSandboxRandomWord();
  if (!random || !*random || std::strlen(random) >= sizeof word) {
    current = {"failed", "sandbox"};
    return;
  }
  std::snprintf(word, sizeof word, "%s", random);
  std::snprintf(sandbox_lib, sizeof sandbox_lib, "/%s/common_ex/lib", word);
  const std::string answer = ask_payload();
  hui::sys::log("[web-browser] libraries: %s, system software 0x%08x", answer.c_str(), version.version);
  if (answer == "off") return;
  if (answer == "guard") { current = {"guard", ""}; return; }
  if (answer != "mapped" && answer != "present") {
    current = {"failed", answer.starts_with("fail ") ? answer.substr(5) : answer};
    return;
  }
  guarded = true;
  if (!file_there(child_path(0, "NKWebProcess.self").c_str()) || !file_there(child_path(0, "NKNetworkProcess.self").c_str())) {
    current = {"failed", "libraries are not visible"};
    return;
  }
  std::size_t before = 0, after = 0;
  sceKernelAvailableFlexibleMemorySize(&before);
  const struct { std::uint32_t id; const char* name; bool optional; } modules[] = {
    {0x800000acu, "libcairo", false}, {0x800000a9u, "libSceGLSlimVSH", false}, {0x800000b8u, "libSceLibreSsl3", false},
    {0x800000b1u, "libcurl", false}, {0x800000ceu, "libSceVshJpeg", true}, {0x800000d0u, "libSceVshWebP", true},
    {0x8000007au, "libSceNKWebKit", false}};
  for (const auto& module : modules)
    if (!load_module(module.id, module.name, module.optional)) return;
  int handle = -1;
  const int result = sceSysmoduleGetModuleHandleInternal(0x8000007au, &handle);
  if (result != 0 || handle < 0) {
    current = {"failed", "module handle"};
    return;
  }
  WebModuleInfo engine{};
  engine.size = sizeof engine;
  const int described = sceKernelGetModuleInfo(handle, &engine);
  if (described != 0) {
    char text[48];
    std::snprintf(text, sizeof text, "module info 0x%08x", static_cast<unsigned>(described));
    current = {"failed", text};
    hui::sys::log("[web-browser] %s", text);
    return;
  }
  hui::sys::log("[web-browser] engine handle=%d name=%.64s segments=%u", handle, engine.name, engine.count);
  if (!resolve(engine)) {
    hui::sys::log("[web-browser] missing %s", current.detail.c_str());
    return;
  }
  sceKernelAvailableFlexibleMemorySize(&after);
  hui::sys::log("[web-browser] ready: paint=%s policy=%s events=%s cancel=%s, flexible memory %zu -> %zu MiB",
                profile.view_paint ? "view" : "page", profile.legacy_policy ? "legacy" : "current",
                profile.early_events ? "early" : "current", profile.early_cancel ? "early" : "current", before >> 20, after >> 20);
  current = {"ready", ""};
}

void started() {
  if (!guarded) return;
  guarded = false;
  char marker[96];
  std::snprintf(marker, sizeof marker, "%s/starting", kFolder);
  if (unlink(marker) != 0) async_log::write("[web-browser] start marker not removed, errno=%d", errno);
}

bool open(const std::string& url, const Options& options, std::string& error) {
  if (current.state != "ready") { error = current.detail.empty() ? "the engine is " + current.state : current.detail; return false; }
  if (session) { error = "a page is open already"; return false; }
  for (auto& frame : frames) {
    if (!frame) frame = static_cast<unsigned char*>(std::malloc(kFrameBytes));
    if (!frame) { error = "not enough memory"; return false; }
    std::memset(frame, 0xff, kFrameBytes);
  }
  if (!run_loop) { api.RunLoopInitializeMain(); run_loop = true; }
  events.clear();
  session = new Session;
  session->address = url;
  session->options = options;
  async_log::write("[web-browser] opening %s", host_of(url).c_str());
  if (begin(error)) return true;
  async_log::write("[web-browser] could not open: %s", error.c_str());
  end_page();
  delete session;
  session = nullptr;
  return false;
}

void navigate(const std::string& url) {
  if (!session) return;
  if (session->address.empty() && !session->blank) load(url);
  else session->address = url;
}

void close() {
  if (!session) return;
  async_log::write("[web-browser] closed after %u frames, %u downloads, %u windows stopped, slowest paint %lldms, slowest engine turn %lldms",
                   session->frames, session->downloads, session->popups, static_cast<long long>(session->slowest_paint / 1000),
                   static_cast<long long>(session->slowest_turn / 1000));
  end_page();
  delete session;
  session = nullptr;
  events.clear();
  drop_images();
  for (auto& frame : frames) { std::free(frame); frame = nullptr; }
}

void back() {
  if (!session || !session->page || session->blank || !api.PageGoBack) return;
  // The page before the first is the blank one, which has nothing to show.
  if (api.PageGetBackForwardList && api.BackForwardListGetBackItem && api.BackForwardListItemCopyURL) {
    Ref list = api.PageGetBackForwardList(session->page);
    Ref item = list ? api.BackForwardListGetBackItem(list) : nullptr;
    if (!item || !web(take_url(api.BackForwardListItemCopyURL(item)))) return;
  }
  api.PageGoBack(session->page);
}

void reload() {
  if (!session || !session->page || session->blank) return;
  if (api.PageReload) api.PageReload(session->page);
  else load(std::string(session->home));
}

bool showing() { return session != nullptr; }

void move(double x, double y) { mouse(kMove, x, y); }

void press(bool down, double x, double y) {
  if (!session || session->pressed == down) return;
  if (down && session->view) api.ViewSetFocus(session->view, true);
  if (down) session->pressed = true;
  mouse(down ? kDown : kUp, x, y);
  session->pressed = down;
}

void scroll(double x, double y, double dx, double dy) {
  if (!session || !session->page || session->blank) return;
  const Point at{std::clamp(x, 0.0, kWidth - 1.0), std::clamp(y, 0.0, kHeight - 1.0)};
  const Size delta{-dx, -dy}, ticks{-dx / 120, -dy / 120};
  if (profile.early_events) {
    EarlyWheel event{};
    event.type = kWheel;
    event.position = event.global = at;
    event.delta = delta;
    event.ticks = ticks;
    event.one = 1;
    reinterpret_cast<void (*)(Ref, EarlyWheel)>(api.ViewHandleWheelEvent)(session->view, event);
  } else {
    reinterpret_cast<void (*)(Ref, Wheel)>(api.PageHandleWheelEvent)(session->page, Wheel{kWheel, 0, at, delta, ticks, 0, 0});
  }
}

bool run(const std::string& script) {
  if (!session || !session->page || session->blank || !api.PageRunJavaScriptInMainFrame) return false;
  if (session->token.empty()) {
    unsigned char random[16];
    arc4random_buf(random, sizeof random);
    session->token = "ps5-react-answer-";
    for (const unsigned char byte : random) { session->token += "0123456789abcdef"[byte >> 4]; session->token += "0123456789abcdef"[byte & 15]; }
    session->token += '/';
  }
  Ref source = api.StringCreateWithUTF8CString(("(answer=>{" + script + "\n})(value=>{prompt(\"" + session->token + "\"+value);});").c_str());
  if (!source) return false;
  api.PageRunJavaScriptInMainFrame(session->page, source, nullptr, [](Ref, Ref, void*) {});
  api.Release(source);
  return true;
}

bool cookies(std::vector<browser_cookies::Cookie>& out, std::string& error) {
  out.clear();
  if (!session || !session->store) { error = "the page has no cookies of its own"; return false; }
  const std::string file = jar_folder() + "/jar.db";
  struct stat info;
  if (stat(file.c_str(), &info)) { error = "the engine wrote none, errno " + std::to_string(errno); return false; }
  return browser_cookies::read_jar(file, std::time(nullptr), out, error);
}

std::vector<Event> poll() {
  std::vector<Event> out(events.begin(), events.end());
  events.clear();
  return out;
}

void tick() {
  if (!run_loop) return;
  flush_cancels();
  const std::int64_t turned = hui::sys::monotonic_us();
  if (profile.early_events) {
    const void* none = nullptr; // a null WTF::String
    api.CycleString(&none);
  } else {
    api.CycleNumber(0);
  }
  if (!session) return;
  if (!session->blank) session->slowest_turn = std::max(session->slowest_turn, hui::sys::monotonic_us() - turned);
  if (!session->blank && !session->address.empty()) {
    const std::string address = std::exchange(session->address, {});
    load(address);
  }
  if (session->blank && hui::sys::monotonic_us() - session->opened_at > kBlankTimeout) {
    async_log::write("[web-browser] no page from %s in %llds", child_path(path_index, "").c_str(), static_cast<long long>(kBlankTimeout / 1000000));
    end_page();
    release_context();
    std::string error;
    if (path_proven || child_path(++path_index, "").empty() || !begin(error)) {
      if (!path_proven) path_index = 0;
      session->blank = false; // reported once; the app closes the page
      session->address.clear();
      emit({.type = "crashed", .error = "the engine's processes did not start"});
    }
    return;
  }
  if (const bool working = page_workers::working(); working != session->working) {
    session->working = working;
    emit({.type = working ? "working" : "idle"});
  }
  // Closed here and not in a callback, which may still be using them.
  const std::int64_t now = hui::sys::monotonic_us();
  std::erase_if(session->held, [now](const Held& window) {
    if (now < window.until) return false;
    close_held(window);
    return true;
  });
  if (session->page) paint();
}

void stop() {
  close();
  page_workers::stop();
  if (run_loop) release_context();
}
}
#else
namespace web_browser {
Status status() { return {}; }
bool open(const std::string&, const Options&, std::string& error) { error = "webBrowser is off in app.json"; return false; }
bool showing() { return false; }
void navigate(const std::string&) {}
void close() {}
void back() {}
void reload() {}
void move(double, double) {}
void press(bool, double, double) {}
void scroll(double, double, double, double) {}
bool run(const std::string&) { return false; }
bool cookies(std::vector<browser_cookies::Cookie>&, std::string& error) { error = "webBrowser is off in app.json"; return false; }
std::vector<Event> poll() { return {}; }
void prepare() {}
void started() {}
void tick() {}
void stop() {}
}
#endif
