// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include <string>

// The workers of the page in the built-in browser that use WebAssembly, which the console's WebKit does
// not have. They run in page-worker.elf (native/page_worker), started through the payload loader; the page
// reaches them through a script added to it, whose messages arrive as prompt() texts. Render thread only.
namespace page_workers {
// Starts the program, in the background, for the page about to open.
void open();
// The script for that page. It does nothing where it has run already; `when`, for the log: "start" or "commit".
std::string script(const char* when);
// Whether a prompt() is the script's, and its answer. Anything else a page asks is not this one's.
bool mine(const std::string& message);
std::string answer(const std::string& message);
// Whether any of them is running.
bool working();
// The page is gone: so are its workers.
void close();
// Waits for what close() left ending.
void stop();
}
