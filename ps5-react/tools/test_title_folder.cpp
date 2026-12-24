// Copyright (C) 2026 Overdrive contributors
// SPDX-License-Identifier: GPL-3.0-or-later
#include "../native/ps5/title_folder.cpp"
#include <cassert>
#include <cstdlib>
#include <string>

namespace {
std::string root, refused;
bool takes_files(const char* folder) { return refused != folder; }
void put(const std::string& path, const char* text) {
  FILE* file = std::fopen(path.c_str(), "wb");
  assert(file);
  std::fputs(text, file);
  std::fclose(file);
}
std::string get(const std::string& path) {
  FILE* file = std::fopen(path.c_str(), "rb");
  if (!file) return "";
  char text[64] = {};
  const auto count = std::fread(text, 1, sizeof text - 1, file);
  std::fclose(file);
  return std::string(text, count);
}
std::string build(const char* name) {
  const std::string parent = root + "/" + name, title = parent + "/PPSA99058";
  assert(mkdir(parent.c_str(), 0755) == 0 && mkdir(title.c_str(), 0755) == 0);
  for (const char* sub : {"/overdrive", "/queue", "/service"}) assert(mkdir((title + sub).c_str(), 0755) == 0);
  put(title + "/overdrive/settings.json", "kept");
  put(title + "/queue/downloads.json", "queued");
  put(title + "/service/service.log", "old");
  return title;
}
}

int main() {
  char pattern[] = "/tmp/title-folder-XXXXXX";
  root = mkdtemp(pattern);
  struct stat info;

  std::string title = build("open");
  title_folder::open_permissions(title);
  assert(stat((title + "/service").c_str(), &info) == 0 && (info.st_mode & 0777) == 0777);
  assert(stat((title + "/overdrive/settings.json").c_str(), &info) == 0 && (info.st_mode & 0777) == 0666);
  assert(title_folder::healthy(title, takes_files));
  assert(title_folder::healthy(root + "/missing", takes_files));

  // Sharing creates what the app and the service both use, open to either user.
  title = build("share");
  put(title + "/service/owner.lock", "");
  chmod((title + "/service/owner.lock").c_str(), 0600);
  title_folder::share(title);
  assert(stat((title + "/service/ipc").c_str(), &info) == 0 && (info.st_mode & 0777) == 0777);
  assert(stat((title + "/service/owner.lock").c_str(), &info) == 0 && (info.st_mode & 0777) == 0666);

  // A downloads folder another user made is opened down to a set's parts.
  const std::string drive = root + "/drive";
  for (const char* sub : {"", "/downloads", "/downloads/sets", "/downloads/sets/game", "/homebrew"})
    assert(mkdir((drive + sub).c_str(), 0755) == 0);
  put(drive + "/downloads/sets/game/part1", "");
  chmod((drive + "/downloads/sets/game/part1").c_str(), 0600);
  put(drive + "/downloads/sets/eboot.bin", "");
  chmod((drive + "/downloads/sets/eboot.bin").c_str(), 0755);
  title_folder::share_downloads(drive);
  assert(stat((drive + "/downloads/sets/eboot.bin").c_str(), &info) == 0 && (info.st_mode & 0777) == 0777);
  for (const char* sub : {"/downloads", "/downloads/sets/game", "/homebrew"})
    assert(stat((drive + sub).c_str(), &info) == 0 && (info.st_mode & 0777) == 0777);
  assert(stat((drive + "/downloads/sets/game/part1").c_str(), &info) == 0 && (info.st_mode & 0777) == 0666);
  title_folder::share_downloads(root + "/no-drive");

  title = build("repair");
  refused = title + "/service";
  assert(!title_folder::healthy(title, takes_files));
  refused.clear();
  assert(title_folder::repair(title, takes_files));
  assert(get(title + "/overdrive/settings.json") == "kept");
  assert(get(title + "/queue/downloads.json") == "queued");
  assert(get(title + ".old/service/service.log") == "old");
  assert(lstat((title + "/service").c_str(), &info) != 0);

  // Neither the folder nor its parent takes files afterwards: nothing moves.
  title = build("refused");
  assert(!title_folder::repair(title, [](const char*) { return false; }));
  assert(get(title + "/service/service.log") == "old");
  assert(lstat((title + ".old").c_str(), &info) != 0);

  // The parent is renewed only when the title is alone in it.
  title = build("parent");
  static std::string only_title;
  only_title = title;
  assert(title_folder::repair(title, [](const char* folder) { return only_title != folder; }));
  assert(get(title + "/overdrive/settings.json") == "kept");
  assert(get(root + "/parent.old/PPSA99058/service/service.log") == "old");

  title = build("shared");
  assert(mkdir((root + "/shared/PPSA00000").c_str(), 0755) == 0);
  only_title = title;
  assert(!title_folder::repair(title, [](const char* folder) { return only_title != folder; }));
  assert(get(title + "/service/service.log") == "old");

  return std::system(("rm -rf '" + root + "'").c_str()) == 0 ? 0 : 1;
}
