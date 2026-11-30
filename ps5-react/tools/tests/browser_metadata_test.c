#include "browser_metadata.h"
#include <assert.h>
#include <stdbool.h>
#include <string.h>
#include <stdio.h>

typedef struct { unsigned calls, copies; int failure; bool always, oversized, empty; } Query;
static int snapshot(void *context, void *bytes, size_t *size) {
    Query *query = context;
    query->calls++;
    if (!bytes) { *size = query->oversized ? 8193 : 16; return 0; }
    query->copies++;
    if (query->failure && (query->always || query->copies == 1)) {
        errno = query->failure; *size = 9000; return -1;
    }
    assert(*size >= 16);
    memset(bytes, 'x', 16);
    *size = query->oversized ? *size + 1 : query->empty ? 0 : 16;
    return 0;
}
int main(void) {
    size_t size = 99;
    Query race = {.failure = ENOMEM};
    void *bytes = browser_metadata_snapshot(snapshot, &race, 8192, &size);
    assert(bytes && size == 16 && race.copies == 2);
    free(bytes);
    Query interrupt = {.failure = EINTR};
    bytes = browser_metadata_snapshot(snapshot, &interrupt, 8192, &size);
    assert(bytes && interrupt.copies == 2); free(bytes);
    Query denied = {.failure = EPERM, .always = true};
    assert(!browser_metadata_snapshot(snapshot, &denied, 8192, &size));
    assert(size == 0 && denied.copies == 1);
    Query busy = {.failure = ENOMEM, .always = true};
    assert(!browser_metadata_snapshot(snapshot, &busy, 8192, &size));
    assert(size == 0 && busy.copies == 4);
    Query too_large = {.oversized = true};
    assert(!browser_metadata_snapshot(snapshot, &too_large, 8192, &size));
    assert(size == 0 && too_large.copies == 0);
    Query empty = {.empty = true};
    assert(!browser_metadata_snapshot(snapshot, &empty, 8192, &size));
    assert(size == 0);
    puts("browser metadata tests passed");
    return 0;
}
