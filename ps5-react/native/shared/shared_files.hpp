#pragma once

// What the app and its background service make on the console is open to every user, as archives.cpp's extractions
// are: the two can run as different users, and so do the payloads the app starts and the games it sets up. Since
// 14.23 none of them can override the others' permission bits: a payload was refused a file in a 0755 folder the
// app made (EACCES), and a game can't read a 0600 download. chmod by path after the create, whatever the umask
// (a title has no umask(): only libkernel_sys has it), and only on what this call made: an existing file or
// folder keeps its owner's choice. A refused chmod never fails the create; the file is still made.
// The desktop preview keeps the usual 0755 and 0644.
#include <fcntl.h>
#include <sys/stat.h>
#include <cerrno>
#include <climits>
#include <cstring>

namespace shared_files {

#if defined(PROSPERO) || defined(__PROSPERO__) || defined(SHARED_FILES_TEST)
inline constexpr bool shared = true;
#else
inline constexpr bool shared = false;
#endif
inline constexpr mode_t folder_mode = shared ? 0777 : 0755, file_mode = shared ? 0666 : 0644;

inline void share(const char* path, mode_t mode) {
  if (shared) (void)chmod(path, mode);
}

// After a refusal (EACCES or EPERM in errno): opens the file at `path` and the folder it is in, and says whether
// that changed anything, so the caller tries once more. The app itself is two users on a 14.23 console: 0 once
// filesystem access is granted, 1 on a start without it (no loader yet), and neither gets past what the other
// made as 0755 or 0600 ("downloads.json.tmp: Permission denied" on the first start with access).
// User 0 may still chmod another's file. Only on the console's data drives, never a system path; errno is kept.
inline bool open_up(const char* path) {
  const int error = errno;
  bool opened = false;
#ifndef SHARED_FILES_ANYWHERE
  const bool ours = !std::strncmp(path, "/data/", 6) || !std::strncmp(path, "/mnt/", 5);
#else
  const bool ours = true;
#endif
  const char* slash = std::strrchr(path, '/');
  if ((error == EACCES || error == EPERM) && ours && slash && slash != path && slash - path < PATH_MAX) {
    char folder[PATH_MAX];
    std::memcpy(folder, path, static_cast<std::size_t>(slash - path));
    folder[slash - path] = '\0';
    struct stat st;
    if (stat(folder, &st) == 0 && (st.st_mode & 0777) != folder_mode) opened = chmod(folder, folder_mode) == 0;
    if (lstat(path, &st) == 0 && S_ISREG(st.st_mode) && (st.st_mode & 0666) != file_mode)
      opened = chmod(path, file_mode | (st.st_mode & 0111)) == 0 || opened;
  }
  errno = error;
  return opened;
}

// mkdir that opens what it made; false with errno as mkdir's (EEXIST when it was there).
inline bool make_folder(const char* path) {
  if (mkdir(path, folder_mode) != 0 && !(open_up(path) && mkdir(path, folder_mode) == 0)) return false;
  share(path, folder_mode);
  return true;
}

// open(flags | O_CREAT): a new file is opened to everyone, an existing one is opened as it is.
inline int open_file(const char* path, int flags) {
  int fd = open(path, flags | O_CREAT | O_EXCL, file_mode);
  if (fd < 0 && open_up(path)) fd = open(path, flags | O_CREAT | O_EXCL, file_mode);
  if (fd >= 0) {
    share(path, file_mode);
    return fd;
  }
  if (errno != EEXIST || (flags & O_EXCL)) return -1;
  fd = open(path, flags & ~O_CREAT);
  return fd < 0 && open_up(path) ? open(path, flags & ~O_CREAT) : fd;
}

// An existing file for reading, opened up first when the app's other user made it private.
inline int open_existing(const char* path, int flags) {
  const int fd = open(path, flags);
  return fd < 0 && open_up(path) ? open(path, flags) : fd;
}

}  // namespace shared_files
