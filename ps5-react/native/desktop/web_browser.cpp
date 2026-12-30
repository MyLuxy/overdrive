// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#include "web_browser.hpp"

// The page is drawn by the console's WebKit, which the preview does not have.
namespace web_browser {
Status status() { return {}; }
bool open(const std::string&, const Options&, std::string& error) {
  error = "WebBrowser requires a PS5";
  return false;
}
bool showing() { return false; }
void navigate(const std::string&) {}
void close() {}
void back() {}
void reload() {}
void move(double, double) {}
void press(bool, double, double) {}
void scroll(double, double, double, double) {}
std::vector<Event> poll() { return {}; }
void prepare() {}
void started() {}
void tick() {}
void stop() {}
}
