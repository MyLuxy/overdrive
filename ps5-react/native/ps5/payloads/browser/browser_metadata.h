// Copyright (C) 2026 PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef BROWSER_METADATA_H
#define BROWSER_METADATA_H
#include <errno.h>
#include <stddef.h>
#include <stdlib.h>

typedef int (*BrowserMetadataQuery)(void *, void *, size_t *);
/* sysctl's sizing and copy calls are not atomic: a browser navigation can grow the VM map
 * between them. Retry bounded snapshots, without ever consuming a partial/oversized map. */
static void *browser_metadata_snapshot(BrowserMetadataQuery query, void *context, size_t limit, size_t *size) {
    *size = 0;
    for (unsigned attempt = 0; attempt < 4; attempt++) {
        size_t needed = 0;
        if (query(context, NULL, &needed)) {
            if (errno == EINTR || errno == ENOMEM) continue;
            return NULL;
        }
        if (!needed || needed > limit) return NULL;
        const size_t slack = needed / 4 + 4096;
        const size_t capacity = slack <= limit - needed ? needed + slack : limit;
        void *bytes = calloc(1, capacity);
        if (!bytes) return NULL;
        size_t copied = capacity;
        const int result = query(context, bytes, &copied);
        const int failure = errno;
        if (!result && copied && copied <= capacity) {
            *size = copied;
            return bytes;
        }
        free(bytes);
        if (!result || (failure != EINTR && failure != ENOMEM)) return NULL;
    }
    return NULL;
}
#endif
