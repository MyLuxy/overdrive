# Console-confirmed removal from Overdrive Link

Completed entries are removed with downloads.remove. The console dispatcher
checks the job is completed, calls the existing queue.remove (which saves and
publishes the updated queue), and acknowledges only after the entry is absent.
Active downloads are rejected. No cancel, uninstall or file deletion is invoked.
The existing independent-helper protection in queue.remove remains in effect.

The optional snapshot capability downloads.remove identifies updated console
services. Older snapshots remain compatible; their UI shows an update-required
message instead of reporting local success. The website no longer filters jobs
using browser dismissal IDs and clears those obsolete preferences on opening
Downloads. A failed command leaves the console entry visible. Other paired
clients receive the same queue update through the normal snapshot/delta channel.

The pairing, resolving spinner and disconnect confirmation remain unchanged.
The demo simulates the same console mutation rather than hiding a browser row.

Tests cover completed removal, active-state rejection, declined removal and save
errors, repeated command delivery, re-enqueue, capability filtering and a full
relay round trip observed by two paired devices. Website tests hold back the
command result and verify that the row is not hidden before console confirmation.
The old-build path shows an error and does not send an unsupported operation.

A new console test build is required because the native service validates its
command allowlist. If the previous service is still running, the existing service
identity check requests a PS5 restart before using the newly installed service.
