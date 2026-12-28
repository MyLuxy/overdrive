// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
//
// Makes the console's WebKit reachable from the app's sandbox, for the browser drawn inside the app
// (web_browser.cpp). A game's sandbox carries only some of the system libraries: WebKit's two child
// programs and one library it needs are not among them, so the console's own folder is mounted, read-only,
// where the app looks for it. The approach is Pegasus DL+'s (GPL-3.0-or-later).
//
// Request lines: "OBM1", title ID, app pid, sandbox word, device and inode of the app's own "/".
// Answers one line: "off" (the player uses the PS5's browser), "guard" (a start with the engine
// never finished, so it stays off until the player chooses it again), "present", "mapped", or "fail <reason>". After "mapped" the
// program stays until the app has gone, then removes its mount.
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/param.h>
#include <sys/mount.h>
#include <sys/stat.h>
#include <sys/uio.h>
#include <unistd.h>

#define SOURCE "/system_ex/common_ex/lib"
#define SANDBOXES "/mnt/sandbox"

static const char* const kFiles[] = {"libScePosixForWebKit.sprx", "NKWebProcess.self", "NKNetworkProcess.self"};

static int read_line(char* line, size_t capacity) {
  size_t length = 0;
  for (;;) {
    char byte;
    if (read(STDIN_FILENO, &byte, 1) != 1) return 0;
    if (byte == '\n') { line[length] = 0; return 1; }
    if (length + 1 >= capacity) return 0;
    line[length++] = byte;
  }
}

static int answer(const char* text) {
  char line[256];
  const int length = snprintf(line, sizeof line, "%s\n", text);
  if (length > 0 && length < (int)sizeof line) (void)!write(STDOUT_FILENO, line, (size_t)length);
  return 1;
}

static int fail(const char* what) {
  char line[200];
  snprintf(line, sizeof line, "fail %s errno=%d", what, errno);
  return answer(line);
}

static bool valid_title(const char* id) {
  if (strlen(id) != 9) return false;
  for (int i = 0; i < 4; ++i) if (id[i] < 'A' || id[i] > 'Z') return false;
  for (int i = 4; i < 9; ++i) if (id[i] < '0' || id[i] > '9') return false;
  return true;
}

// The sandbox word is one path component: anything else could name a folder outside the sandbox.
static bool valid_word(const char* word) {
  const size_t length = strlen(word);
  if (!length || length > 32) return false;
  for (size_t i = 0; i < length; ++i) {
    const char c = word[i];
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9'))) return false;
  }
  return true;
}

static bool complete(const char* folder) {
  for (size_t i = 0; i < sizeof kFiles / sizeof *kFiles; ++i) {
    char path[256];
    struct stat info;
    snprintf(path, sizeof path, "%s/%s", folder, kFiles[i]);
    if (stat(path, &info) || !S_ISREG(info.st_mode)) return false;
    const int fd = open(path, O_RDONLY);
    char head[16];
    const bool readable = fd >= 0 && read(fd, head, sizeof head) == (ssize_t)sizeof head;
    if (fd >= 0) close(fd);
    if (!readable) return false;
  }
  return true;
}

// The app's own sandbox among /mnt/sandbox/<TITLE>_NNN: the one whose root is the app's root.
static bool find_sandbox(const char* title, unsigned long long device, unsigned long long inode, char* out, size_t size) {
  DIR* dir = opendir(SANDBOXES);
  if (!dir) return false;
  bool found = false;
  for (struct dirent* item; !found && (item = readdir(dir));) {
    if (strncmp(item->d_name, title, 9) || item->d_name[9] != '_') continue;
    struct stat info;
    snprintf(out, size, SANDBOXES "/%.32s", item->d_name);
    found = !stat(out, &info) && S_ISDIR(info.st_mode) &&
            (unsigned long long)info.st_dev == device && (unsigned long long)info.st_ino == inode;
  }
  closedir(dir);
  return found;
}

static bool mounted_at(const char* path, struct statfs* info) {
  return !statfs(path, info) && !strcmp(info->f_mntonname, path) && !strcmp(info->f_fstypename, "nullfs");
}

static int mount_null(const char* from, const char* to) {
  char type[] = "fstype", nullfs[] = "nullfs", target[] = "from", path[] = "fspath", source[128], place[128];
  snprintf(source, sizeof source, "%s", from);
  snprintf(place, sizeof place, "%s", to);
  struct iovec options[] = {
    {type, sizeof type}, {nullfs, sizeof nullfs},
    {target, sizeof target}, {source, strlen(source) + 1},
    {path, sizeof path}, {place, strlen(place) + 1},
  };
  return nmount(options, 6, MNT_RDONLY);
}

static bool alive(pid_t pid) { return !kill(pid, 0) || errno == EPERM; }

int main(void) {
  signal(SIGPIPE, SIG_IGN);
  char magic[8], title[16], pid_text[16], word[40], device[24], inode[24];
  if (!read_line(magic, sizeof magic) || strcmp(magic, "OBM1") || !read_line(title, sizeof title) || !valid_title(title) ||
      !read_line(pid_text, sizeof pid_text) || !read_line(word, sizeof word) || !valid_word(word) ||
      !read_line(device, sizeof device) || !read_line(inode, sizeof inode)) {
    errno = EINVAL;
    return fail("request");
  }
  const pid_t pid = (pid_t)strtol(pid_text, NULL, 10);
  if (pid <= 1 || !alive(pid)) return fail("app");

  char own[96], console[96], starting[96], failed[96];
  snprintf(own, sizeof own, "/data/ps5-react/%s/browser", title);
  snprintf(console, sizeof console, "/data/ps5-react/%s/browser/console", title);
  snprintf(starting, sizeof starting, "/data/ps5-react/%s/browser/starting", title);
  snprintf(failed, sizeof failed, "/data/ps5-react/%s/browser/failed", title);
  struct stat info;
  if (!stat(console, &info)) return !answer("off");
  if (!stat(failed, &info)) return answer("guard");
  // Left behind by a start that never reached its first screen: that must not happen twice.
  if (!stat(starting, &info)) {
    rename(starting, failed);
    return answer("guard");
  }

  char sandbox[64], folder[128];
  if (!find_sandbox(title, strtoull(device, NULL, 10), strtoull(inode, NULL, 10), sandbox, sizeof sandbox)) return fail("sandbox");
  // The mount table keeps at most 88 bytes of a path; a longer one could not be told apart afterwards.
  if (snprintf(folder, sizeof folder, "%s/%s/common_ex/lib", sandbox, word) >= MNAMELEN) { errno = ENAMETOOLONG; return fail("path"); }

  bool mapped = false;
  if (!complete(folder)) {
    if (!complete(SOURCE)) return fail("libraries");
    char part[128];
    snprintf(part, sizeof part, "%s/%s", sandbox, word);
    if (mkdir(part, 0755) && errno != EEXIST) return fail("mkdir");
    snprintf(part, sizeof part, "%s/%s/common_ex", sandbox, word);
    if (mkdir(part, 0755) && errno != EEXIST) return fail("mkdir");
    if (mkdir(folder, 0755) && errno != EEXIST) return fail("mkdir");
    // The console's own, partial, mount gives way to the whole folder.
    struct statfs state;
    if (mounted_at(folder, &state) && unmount(folder, 0)) return fail("unmount");
    if (mount_null(SOURCE, folder)) return fail("mount");
    if (!mounted_at(folder, &state) || strcmp(state.f_mntfromname, SOURCE) || !(state.f_flags & MNT_RDONLY) || !complete(folder)) {
      const int saved = errno;
      unmount(folder, 0);
      errno = saved;
      return fail("verify");
    }
    mapped = true;
  }

  // A first start finds no folder yet; the app writes in it too, whichever user it runs as.
  char parent[64];
  snprintf(parent, sizeof parent, "/data/ps5-react/%s", title);
  if (!mkdir("/data/ps5-react", 0777)) chmod("/data/ps5-react", 0777);
  if (!mkdir(parent, 0777)) chmod(parent, 0777);
  if (!mkdir(own, 0777)) chmod(own, 0777);
  const int guard = open(starting, O_WRONLY | O_CREAT | O_TRUNC, 0666);
  if (guard < 0) {
    const int saved = errno;
    if (mapped) unmount(folder, 0);
    errno = saved;
    return fail("guard");
  }
  fsync(guard);
  close(guard);
  // The app removes it once it is up, whichever user it runs as by then.
  chmod(starting, 0666);
  answer(mapped ? "mapped" : "present");
  if (!mapped) return 0;

  close(STDIN_FILENO);
  close(STDOUT_FILENO);
  while (alive(pid)) sleep(2);
  // The console usually removes the sandbox, mount included, by itself.
  for (int attempt = 0; attempt < 15; ++attempt) {
    struct statfs state;
    if (!mounted_at(folder, &state) || strcmp(state.f_mntfromname, SOURCE) || !unmount(folder, 0)) break;
    sleep(2);
  }
  return 0;
}
