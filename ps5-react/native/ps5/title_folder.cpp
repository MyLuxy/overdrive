// Copyright (C) 2026 Overdrive contributors
// SPDX-License-Identifier: GPL-3.0-or-later
#include "title_folder.hpp"
#include <cstdio>
#include <vector>
#include <dirent.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

namespace title_folder {
namespace {
// What has to survive a repair; caches and the extracted service runtime are rebuilt.
const char* const kKept[] = {"overdrive", "queue"};

bool is_directory(const std::string& path) {
  struct stat info;
  return lstat(path.c_str(), &info) == 0 && S_ISDIR(info.st_mode);
}

std::vector<std::string> entries(const std::string& path) {
  std::vector<std::string> names;
  if (DIR* dir = opendir(path.c_str())) {
    while (dirent* item = readdir(dir)) {
      const std::string name = item->d_name;
      if (name != "." && name != "..") names.push_back(name);
    }
    closedir(dir);
  }
  return names;
}

bool make_directory(const std::string& path) {
  if (mkdir(path.c_str(), 0777) != 0) return false;
  chmod(path.c_str(), 0777);
  return true;
}

void copy_file(const std::string& from, const std::string& to) {
  struct stat info;
  if (lstat(from.c_str(), &info) != 0 || !S_ISREG(info.st_mode)) return;
  FILE* in = std::fopen(from.c_str(), "rb");
  if (!in) return;
  if (FILE* out = std::fopen(to.c_str(), "wb")) {
    char buffer[16384];
    std::size_t count;
    while ((count = std::fread(buffer, 1, sizeof buffer, in)) > 0)
      if (std::fwrite(buffer, 1, count, out) != count) break;
    std::fclose(out);
    chmod(to.c_str(), 0666);
  }
  std::fclose(in);
}

// Only ever adds: an extracted executable keeps its execute bit.
void add_mode(const std::string& path, const struct stat& info, mode_t mode) {
  chmod(path.c_str(), (info.st_mode & 07777) | mode);
}

void open_tree(const std::string& folder, int depth) {
  struct stat own;
  if (lstat(folder.c_str(), &own) != 0 || !S_ISDIR(own.st_mode)) return;
  add_mode(folder, own, 0777);
  for (const std::string& name : entries(folder)) {
    const std::string path = folder + "/" + name;
    struct stat info;
    if (lstat(path.c_str(), &info) != 0) continue;
    if (S_ISREG(info.st_mode)) add_mode(path, info, 0666);
    else if (S_ISDIR(info.st_mode) && depth > 0) open_tree(path, depth - 1);
  }
}

// `inner` is where the title sits below the renewed folder: empty for the title folder itself.
bool renew(const std::string& folder, const std::string& inner, Probe takes_files) {
  std::string aside = folder + ".old";
  struct stat info;
  for (int n = 2; lstat(aside.c_str(), &info) == 0; ++n) {
    if (n > 20) return false;
    aside = folder + ".old-" + std::to_string(n);
  }
  if (std::rename(folder.c_str(), aside.c_str()) != 0) return false;
  if (!make_directory(folder) || !takes_files(folder.c_str())) {
    rmdir(folder.c_str());
    std::rename(aside.c_str(), folder.c_str());
    return false;
  }
  if (!inner.empty()) make_directory(folder + inner);
  for (const char* kept : kKept) {
    const std::string from = aside + inner + "/" + kept, to = folder + inner + "/" + kept;
    if (!is_directory(from) || !make_directory(to)) continue;
    for (const std::string& name : entries(from)) copy_file(from + "/" + name, to + "/" + name);
  }
  return true;
}
}

void open_permissions(const std::string& title) {
  if (!is_directory(title)) return;
  for (const char* sub : {"", "/overdrive", "/queue", "/service", "/service/ipc", "/service/data", "/cache"})
    if (is_directory(title + sub)) chmod((title + sub).c_str(), 0777);
  for (const char* sub : {"", "/overdrive", "/queue", "/service", "/service/ipc", "/service/data"})
    for (const std::string& name : entries(title + sub)) {
      const std::string path = title + sub + "/" + name;
      struct stat info;
      if (lstat(path.c_str(), &info) == 0 && S_ISREG(info.st_mode)) chmod(path.c_str(), 0666);
    }
}

void share(const std::string& title) {
  const std::string parent = title.substr(0, title.rfind('/'));
  for (const std::string& path : {parent, title, title + "/service", title + "/service/ipc"})
    make_directory(path);
  if (is_directory(parent)) chmod(parent.c_str(), 0777);
  open_permissions(title);
}

void share_downloads(const std::string& root) {
  // Deeper than this is extracted game content, which extraction already writes open.
  if (is_directory(root + "/downloads")) open_tree(root + "/downloads", 2);
  if (is_directory(root + "/homebrew")) chmod((root + "/homebrew").c_str(), 0777);
}

void share_drives() {
  share_downloads("/data");
  for (const char* drive : {"/mnt/usb", "/mnt/ext"})
    for (int n = 0; n < 8; ++n) share_downloads(drive + std::to_string(n));
}

bool healthy(const std::string& title, Probe takes_files) {
  if (!is_directory(title)) return true;
  for (const char* sub : {"", "/overdrive", "/queue", "/service", "/service/ipc", "/service/data"})
    if (is_directory(title + sub) && !takes_files((title + sub).c_str())) return false;
  return true;
}

bool repair(const std::string& title, Probe takes_files) {
  if (renew(title, "", takes_files)) return true;
  const auto slash = title.rfind('/');
  const std::string parent = title.substr(0, slash), name = title.substr(slash + 1);
  // Another title's data is never moved.
  if (entries(parent) != std::vector<std::string>{name}) return false;
  return renew(parent, "/" + name, takes_files);
}
}
