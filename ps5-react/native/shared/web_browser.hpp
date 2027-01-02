// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include "browser_cookies.hpp"
#include <cstdint>
#include <string>
#include <vector>

// A browser page drawn inside the app by the console's own WebKit (native/ps5/web_browser.cpp), which
// hands the app the downloads a page starts instead of saving them. Everything runs on the render
// thread, one page at a time. An app asks for it with "webBrowser" in app.json.
namespace web_browser {
// The page's size, which its frames, pointer and scrolling use.
constexpr int kWidth = 1280, kHeight = 720;

struct Status {
  // "ready"; "off" (not switched on when the app started); "guard" (the last start with the engine
  // never finished, so it was switched off); "failed", with `detail`; "unsupported".
  std::string state = "unsupported";
  std::string detail;
};

struct Event {
  // "loading" | "page" | "loaded" | "failed" | "frame" | "download" | "popup" | "crashed"; "answer" from
  // run(); and with web_assembly "working" and "idle": its workers have started, and none of them is left
  std::string type{};
  // For a download the final address; for a popup the address it asks for.
  std::string url{};
  // The addresses a page, or a download, was reached through, the newest first.
  std::vector<std::string> links{};
  std::string filename{}, mime{};
  std::string image{}; // "frame": the engine image holding the page
  std::string error{};
  std::string text{}; // "answer": what the script gave
};

Status status();
// Opens the one page; false with `error` when the engine is not ready or a page is open. With `stay_on`,
// the page and its frames only load those domains and their subdomains: any other address is not loaded
// and arrives as a "popup" event. With `hold_windows` a window the page opens is given to it hidden, without scripts and
// without its address being loaded: a page that waits for its ad to open goes on. With `web_assembly` the workers a page
// makes from a Blob can use WebAssembly, which the engine lacks: the app runs them (native/page_worker).
// With `own_cookies` the page shares no cookie with the app's other pages, and cookies() can read them: a
// person who signs in on it can lend that session to the app.
struct Options {
  std::vector<std::string> stay_on{};
  bool hold_windows = false;
  bool web_assembly = false;
  bool own_cookies = false;
};
bool open(const std::string& url, const Options& options, std::string& error);
bool showing(); // a page is open
void navigate(const std::string& url);
void close();
void back();
void reload();
void move(double x, double y);
void press(bool down, double x, double y);
void scroll(double x, double y, double dx, double dy);
// Runs the app's own script in the page; what it hands to answer(value) arrives as an "answer" event. False
// when there is no page to run it in, or this firmware's engine runs none for the app.
bool run(const std::string& script);
// Vikingfile's cookies of a page opened with own_cookies. False with `error` when they cannot be read, as
// where the engine could not write them down.
bool cookies(std::vector<browser_cookies::Cookie>& out, std::string& error);
// Events since the last call, oldest first.
std::vector<Event> poll();

// The hosts' side. `prepare` runs before the app leaves its sandbox and before any thread starts.
void prepare();
// The app is up: the engine's modules did not stop it.
void started();
// Once per frame, before JavaScript.
void tick();
void stop();
}
