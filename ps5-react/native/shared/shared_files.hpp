#pragma once

// What the app makes outside its sandbox is open to every user, as archives.cpp's extractions are. On a console
// the app, the payloads it starts (elfldr's, user 0) and the games it sets up run as different users, and since
// 14.23 none of them can override the others' permission bits: a payload was refused a file in a 0755 folder the
// app made (EACCES), and a game can't read a 0600 download. chmod by path after the create, whatever the umask
// (a title has no umask(): only libkernel_sys has it), and only on what this call made: an existing file or
// folder keeps its owner's choice. A refused chmod never fails the create; the file is still made.
#include <fcntl.h>
#include <sys/stat.h>
#include <cerrno>

namespace shared_files {

inline constexpr mode_t folder_mode = 0777, file_mode = 0666;

// mkdir that opens what it made; false with errno as mkdir's (EEXIST when it was there).
inline bool make_folder(const char* path) {
  if (mkdir(path, folder_mode) != 0) return false;
  (void)chmod(path, folder_mode);
  return true;
}

// open(flags | O_CREAT): a new file is opened to everyone, an existing one is opened as it is.
inline int open_file(const char* path, int flags) {
  const int fd = open(path, flags | O_CREAT | O_EXCL, file_mode);
  if (fd >= 0) {
    (void)chmod(path, file_mode);
    return fd;
  }
  if (errno != EEXIST || (flags & O_EXCL)) return -1;
  return open(path, flags & ~O_CREAT);
}

}  // namespace shared_files
