# Link scalability

## Storage and request routing

Node 24 runs a single relay writer. `OVERDRIVE_RELAY_STORE` is the private JSON
import path; SQLite defaults to that path plus `.sqlite` and can be overridden
with `OVERDRIVE_RELAY_SQLITE`. The first import and initialization marker are
transactional; the JSON backup is left untouched. Later starts use SQLite.

A bounded worker executes explicit row changes in small WAL/FULL transactions.
Runtime requests no longer compare or rewrite the whole store. A download
mutation is delivered to the console only after its enqueue commits, and its
result is acknowledged only after the result commits. Command identity includes
the console ID. Credentials, revocations and mutation acknowledgements survive
restart. Catalogue commands/results are transient and may be requested again.
Logs do not contain bearer tokens, private URLs, passwords or request bodies.

Authentication, pending work, result IDs, subscribers and waiters have scoped
indexes. Valid devices behind the same carrier NAT have independent request
budgets; anonymous/invalid requests retain the IP guard. Registered consoles are
bounded to 20,000, paired devices to ten per console, HTTP connections to 24,000.
These are guards, not supported-capacity promises.

## Shared public catalogue

Updated consoles produce a canonical listing and SHA-256 digest. Uploads use
100-row chunks with one uploader per revision; other consoles reuse the verified
revision. The schema excludes download/source URLs, passwords and device state.
Only home/list queries are shared. Game details, source availability and every
download action still go to the paired console and its existing validation.

Up to four packs / 16 MiB are retained. Normalized search text and sorted views
are indexed once, with a 2 MiB / 128-entry shared query cache. Private catalogue
reads retain their console/version scope, 30-second TTL and 8 MiB / 1,024-entry
cache. Identical pending reads coalesce within a console; revoking their leader
promotes remaining readers. Cached replies retain only identity/scope for 30
seconds, rather than pinning a full DTO per request. Native read results expire
within a minute, bounded to 16 MiB / 16,000 entries. Mutations are never evicted
to make room for read results.

## Event and console transport

Browsers prefer a WebSocket authenticated through a header subprotocol, with an
exact Origin check. The selected subprotocol is only `overdrive-v1`; credentials
never enter the URL or echoed protocol. Compression is disabled. Clients receive
a full initial state, subsequent field/job deltas and their own command results.
Revocation closes the stream. Heartbeats are staggered and output buffers bounded.
Blocked WebSockets fall back to header-authenticated SSE, then HTTP waits. Hidden
pages close the stream. Reconnects use jitter; the handshake allows 15 seconds.

Console HTTP waits last up to twenty seconds and wake immediately for actions.
Watched transfers keep a two-second cadence; unwatched active queues can use ten
seconds. Console snapshots can also be deltas against an acknowledged revision.
A stale base requires a full snapshot without discarding results or replaying
actions. Legacy clients remain supported. The new console path requires the
updated bridge in a future PS5 build; publishing the website does not update an
installed console binary.

nginx must forward WebSocket upgrades, disable SSE buffering (the relay sends
`X-Accel-Buffering: no`) and allow 30-second upstream reads. The nginx upstream
idle timeout is 30 seconds; Node keeps its side for 65 seconds plus a five-second
buffer, avoiding a pooled-connection close/reuse race on POSTs. Do not enable
automatic retries of non-idempotent POSTs. Production worker connection capacity
must accommodate both client and proxy sockets, not just the number of people.

## Tests and resource profiles

Install the pinned relay dependency with `npm ci --prefix remote`. Run
`node --test remote/test/*.test.mjs` and the website's
`node --test scripts/*.test.mjs`. Tests cover migration, restart durability,
export/rollback, commit-before-delivery, asynchronous pairing races, cross-console
isolation, cache bounds, canonical hashes, listing parity for sorting/filtering/
Unicode, delta resynchronization, origins, stream revocation and aborted waits.

`remote/benchmark-large.mjs` accepts only loopback or its fixed synthetic test
hostname, never a public target. Linux runs use a separate loopback nginx and
temporary databases/credentials, with bounded containers and production page
health checks. No real PS5 or production download command is issued.

The profile has a 4,000-game catalogue, one console/browser per user, and 20%
active consoles with one progressing and two queued jobs each. Navigation uses
distinct queries; 10% of actions are synthetic pause commands. All browsers
disconnect together and reconnect with a five-second retry spread. Cleanup must
leave zero subscribers, waits and pending writes.

Measurements on the current four-vCPU VPS, Node 24.22.3, isolated HTTP proxy:

| Users | Relay quota | Mixed phase | Completed HTTP 200 | Errors | HTTP command p95 | Action result p95 | Peak cgroup RAM |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1,000 | 256 MiB | 20 s | 6,128 | 0 | 10.9 ms | 31.3 ms | 95 MiB |
| 3,000 | 256 MiB | 20 s | 18,361 | 0 | 84.8 ms | 207.9 ms | 195 MiB |
| 5,000 | 512 MiB | 60 s | 62,467 | 0 | 472.6 ms | 1,039.3 ms | 295 MiB |

The large profile caps the relay at 1.25 vCPU, isolated nginx at 0.5 vCPU / 512 MiB
and the generator at 0.75 vCPU / 1 GiB, leaving capacity for live services.
Generator/proxy RAM is excluded from relay memory; cgroup memory includes the
database worker and charged socket/file memory. RSS differs because runtime
pages can be shared with the host. Completed HTTP counts exclude the held console
requests deliberately cancelled during cleanup and WebSocket handshakes.

These profiles do not measure public TLS, real PS5/native transfers, arbitrary
queue sizes or every user transferring simultaneously. A 5,000-user run at the
unchanged 256 MiB quota exhausted its isolated container, and an overly tight
V8 profile exhausted its heap. A later repeat exposed five pooled HTTP connection
resets, addressed by aligning idle timeouts and verified by a clean repeat.
The final 5,000-user run reconnected every browser in 13.5 seconds and left zero
waits, subscribers or pending writes after cleanup. Failed runs are retained with the
private raw results; do not silently treat them as passes.

The production service retains 256 MiB with V8 old space 144 MiB / semi-space
2 MiB. The tested 5,000-session profile requires the optional
`remote/deploy/large-profile.conf.example` (512 MiB, old space 256 / semi-space
4 MiB), which is not applied automatically. Production CPU/RAM quotas and other
VPS services are unchanged. The RAM increase would use the existing VPS, not a
different server, but requires a separate operator decision under the user's
explicit instruction to leave resource quotas unchanged.

## Deployment and rollback

Health-check a separate website process before routing traffic to it; use graceful
nginx reloads and drain only the backend being replaced. Shared nginx workers may
remain alive for unrelated sites and must not be stopped. `remote/handoff.mjs`
temporarily holds new HTTP requests and WebSocket upgrades while the single
writer restarts. It forwards each request once. SIGUSR2 drains supported relays;
the handoff can also close its upgrades after direct routing is restored.

Keep the handoff within request deadlines and retain the previous release and
private SQLite snapshot. Before reverting to a JSON-only relay, stop the SQLite
owner and run `node remote/store-admin.mjs export <sqlite> <private-json>` so new
pairing grants and acknowledgements survive. Never run two writers on one store.

Pending console checks are recorded in `build-vps/NEXT-TESTS.md` outside the app
repository. No PS5 build is started by this server/site work.
