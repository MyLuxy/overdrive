// Copyright (C) 2026 Overdrive contributors
// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <string>

// The title's folder on the console's disk can be left owned by another user, after which the app
// and its background service are refused every new file in it.
namespace title_folder {
using Probe = bool (*)(const char* folder);
// Opens the permissions of what this process is allowed to change. Does nothing elsewhere.
void open_permissions(const std::string& title);
// The app and the background service can run as different users and share these folders:
// creates the ones both use and opens everything this process owns or may change.
void share(const std::string& title);
// The downloads folder of a drive is shared by both too: what it holds, down to each game's set of
// parts, and the homebrew folder that finished games are moved into.
void share_downloads(const std::string& root);
// share_downloads for internal storage and every USB or M.2 drive.
void share_drives();
// Whether the folder and the subfolders it already has take new files. A missing folder is healthy.
bool healthy(const std::string& title, Probe takes_files);
// Sets the folder aside as `.old`, creates it again and copies the settings and the queue back.
// Falls back to the parent folder when it holds nothing but this title. Leaves everything as it was
// when the new folder takes no files either.
bool repair(const std::string& title, Probe takes_files);
}
