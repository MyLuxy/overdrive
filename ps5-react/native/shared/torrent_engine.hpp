// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <string>

namespace torrent_engine {
enum class Action { Open, Add, Pause, Resume, Preview, CancelPreview, DownloadPreview };

struct Snapshot {
  bool busy = false;
  std::string error;
  std::string json = "{\"result\":{\"torrents\":[]}}";
  std::string preview = "null";
};

bool submit(Action action, std::string value, std::string root, std::string ca, std::string& error);
Snapshot snapshot();
void stop();
}
