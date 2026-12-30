// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#undef NDEBUG
#include "install_watch.h"
#include <assert.h>
#include <stdio.h>

int main(void) {
  // A new game: its first "playable" is the end.
  InstallWatch fresh = {0};
  assert(install_look(&fresh, "transferring", 200) == INSTALL_GOING);
  assert(install_look(&fresh, "playable", 1000) == INSTALL_DONE);
  InstallWatch quick = {0};
  assert(install_look(&quick, "completed", 200) == INSTALL_DONE);
  // An update over its base game, whose status never moves: accepted, never done.
  InstallWatch update = {.doubtful = 1};
  unsigned waited = 0;
  int result;
  do { waited += 1000; result = install_look(&update, "playable", 1000); } while (result == INSTALL_GOING);
  assert(result == INSTALL_ACCEPTED && waited == INSTALL_ACCEPT_MS);
  // The same update when the console does show its work: done at the end of it, however late.
  InstallWatch seen = {.doubtful = 1};
  assert(install_look(&seen, "playable", 200) == INSTALL_GOING);
  assert(install_look(&seen, "promoting", 60000) == INSTALL_GOING);
  assert(install_look(&seen, "playable", 1000) == INSTALL_DONE);
  // An empty status or "none" is no work.
  InstallWatch idle = {.doubtful = 1};
  assert(install_look(&idle, "", 200) == INSTALL_GOING && install_look(&idle, "none", 200) == INSTALL_GOING && !idle.worked);
  puts("Install watch: new games, updates over a base game and visible work passed.");
}
