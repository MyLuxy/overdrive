// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
#pragma once
#include <string.h>

// The console tells an install's status by content ID, and a PS4 update shares its base game's. With the
// base on the console the status reads "playable" before the update has copied a byte: taken as the end,
// it had the app delete the PKG while the console was still reading it. So "playable" ends an install only
// when it was not there before it began, or when the install was seen at work first.
enum { INSTALL_GOING, INSTALL_DONE, INSTALL_ACCEPTED };
// How long a game that was already playable is watched for a sign of the install.
#define INSTALL_ACCEPT_MS 15000u

typedef struct {
  int doubtful;  // finished before the install began, or no content ID to ask about then
  int worked;    // seen transferring, promoting or waiting since
  unsigned elapsed_ms;
} InstallWatch;

static inline int install_finished(const char* status) {
  return !strcmp(status, "playable") || !strcmp(status, "completed");
}

// Takes the status read `step_ms` after the one before. INSTALL_ACCEPTED: the console took the package, and
// nothing says when it is done with it.
static inline int install_look(InstallWatch* watch, const char* status, unsigned step_ms) {
  watch->elapsed_ms += step_ms;
  if (!install_finished(status)) {
    if (status[0] && strcmp(status, "none")) watch->worked = 1;
    return INSTALL_GOING;
  }
  if (!watch->doubtful || watch->worked) return INSTALL_DONE;
  return watch->elapsed_ms >= INSTALL_ACCEPT_MS ? INSTALL_ACCEPTED : INSTALL_GOING;
}
