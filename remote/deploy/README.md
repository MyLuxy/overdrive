# Link relay deployment

Use Node 24, install the pinned `remote/package-lock.json` with `npm ci`, and
give one service sole ownership of the private SQLite directory. The supplied
service preserves the existing 256 MiB RAM quota. Its V8 heap flags leave room
for the database worker, sockets and runtime memory.

For the event transport, install `nginx-shared.conf` in the nginx http context
and insert `nginx-location.conf` inside Overdrive's HTTPS server. These are an
optional Link addon, not a dependency of the standalone website installer.
Allow at least 8,192 connections per worker with four workers and an adequate
descriptor limit (65,536 or more). nginx counts both client and proxy sockets.
Run `nginx -t` before a graceful reload; do not restart unrelated services.

`large-profile.conf.example` is the separately reviewed 512 MiB / 5,000-session
test profile. It is not enabled by default because the operator requested that
production CPU/RAM quotas remain unchanged. See `docs/remote-scalability.md` for
the measured workload and its limits, rather than treating connection guards as
capacity guarantees.
When explicitly enabling that profile, install it as
`/etc/systemd/system/overdrive-remote.service.d/zz-large-profile.conf` so its
ExecStart overrides the default `scalable-profile.conf` in lexical order.

Stage a website process before switching its route. During a relay replacement,
route protocol traffic through `handoff.mjs`, then signal SIGUSR2 only if the
old server advertises its `overdrive-drain-signal` handler. Older relays must
drain their outstanding HTTP requests normally. Stop the old writer, retain a
private database snapshot and start the new writer before releasing the gate.
Restore direct routing, signal SIGUSR2 to the temporary handoff to close its
upgrades, and drain remaining requests before stopping it. Never replay POSTs.
Keep the handoff within existing client deadlines and retain an automatic rollback.

## Consoles that no longer connect

The relay keeps the last day (only the day) each console connected, written once a day per console. To see
how many a cleanup would remove, beside the running relay: `node store-admin.mjs absent <sqlite>`.

`OVERDRIVE_RELAY_CLEANUP_DAYS=30,60` removes a console after 30 days without connecting when no device is
linked to it, and after 60 when at least one is; without the variable nothing is removed. Set it only when
nearly every console runs 1.2.1 or later: earlier versions cannot register again. Consoles from before the
recording count from the day it started, and so does everyone after more than two days nobody recorded.
