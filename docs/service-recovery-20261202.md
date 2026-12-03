# Background download and queue recovery

## Observed failures

The supplied application, service and helper logs contain several sessions. The
service keeps producing heartbeats and retrying requests while downloads and
unrelated image, relay and catalogue hosts start timing out. This establishes
loss of connectivity as seen by Overdrive, but does not establish a kernel fault,
a global DNS change, or the cause of the console-wide network failure.

The queue adapter used by the TV app omitted `remove`, `restart` and
`deleteFromDisk`. Calling these methods produced the reported function error.
Source selection also calls `remove`, so the same omission prevented switching
away from an uncaptured browser source. The manual-link dialog did not await the
service response and could close before an error was delivered.

The headless service did not initialize the translator. Existing English and
translated messages consequently appeared as IDs such as
`downloads.helperProgress`, `downloads.notice.failed` and `capture.*`.

The helper's December 2 session shows repeated 64 KiB AppInst probes, including
one near the end of the package, starting large read-ahead windows. A seek could
cancel a curl write callback and mark the cached origin broken. The logged write
error in this path does not by itself indicate a disk write failure. Subsequent
pass-through requests still delivered package bytes; the helper later expired
after an hour without requests.

## Changes

- Forward the missing queue methods over local IPC. Preserve rejected promises
  for callers that await them and report errors from buttons that do not.
- Await manual-link acceptance, prevent duplicate submissions and keep rejected
  input visible. Removing a history row preserves an independent helper transfer
  already handed to the PS5 system downloader.
- Initialize service localization before creating the queue, package every locale
  for lazy loading, and normalize legacy untranslated status IDs in TV snapshots.
- Limit headless queue transfers to four connections and each native headless
  network pool to eight handles. Use 256 KiB background receive windows; retain
  the foreground title's existing network limits.
- Limit the package proxy to eight clients and two read-ahead origin requests.
  Bypass read-ahead for metadata requests up to 64 KiB and treat a read-window
  change as cancellation rather than permanent origin failure.
- Display connection errors in the browser companion and disable unavailable
  controls until connectivity returns.

## Validation and remaining limits

The JavaScript regression suite passed 138 tests, with one optional native
integration test skipped. Seven focused service localization, queue-adapter and
manual-link tests also passed after legacy snapshot normalization was added.
Native HTTP proxy tests and both foreground/headless network policy tests passed
in the isolated development container. These checks cover range validation,
small metadata probes, authenticated requests, cache recovery and connection
limits; they do not establish PS5 runtime stability.

No application build or deployment was performed for these changes. Console
validation must use a later artifact containing them, with a game running and a
phone connected. The general console network outage remains unproven as to cause;
the new limits reduce resource pressure but are not evidence of its resolution.
Raw logs are not included here because they can contain private download URLs.
