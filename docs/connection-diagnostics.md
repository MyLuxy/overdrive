# Connection and ELF support logs

These source changes are not in the existing PS5 test artifact. No new console
build or live relay deployment was made for this logging work. Native additions
still require compilation and hardware validation in the next authorized build.

## Files to collect

- The application's usual `app.log`: automatic ELF launch, local loader TCP/file
  upload diagnostics, SDK startup output, readiness, IPC round trips and heartbeat
  loss/recovery. The launcher reports upload bytes and elapsed time without its
  request body.
- `/data/ps5-react/PPSA99058/service/service.log` and, if present, `service.log.1`:
  native service boot/resource/network/JavaScript phases, its build identity,
  initialization errors and shutdown, plus structured bridge, queue, capture,
  persistence and command events. Each log rotates at approximately 512 KiB, with
  a 4 KiB per-line limit and private permissions. Rotation preserves one predecessor.
- The website's **Save connection log** button, shown after a page error:
  `overdrive-connection-log.json` contains the current page's bounded diagnostic
  buffer. It is also written to the browser console with the `[Overdrive]` prefix.
  Export does not make an external request. Save before reloading the page.
- Server-side `journalctl -u overdrive-remote.service` and
  `journalctl -u overdrive-web.service`: relay audit/HTTP events and website-proxy
  errors. A failed proxy request can be diagnosed even when it never reaches the
  relay. Journal disk retention follows the VPS's journald configuration.

## Correlation and coverage

`remote/diagnostics.js` defines the platform-neutral event format. Its website
counterpart is `OverdriveWebsite/src/lib/connection-diagnostics.js`; keep these
copies identical when updating the logging contract.

Every record includes a timestamp, component, session and named event. HTTP calls
send an `X-Overdrive-Trace` identifier, forwarded by the site proxy and returned by
the relay. Command IDs follow enqueue, relay delivery, ELF execution, persisted
result and browser completion. Entity/request IDs are represented consistently by
short fingerprints in the logs; these labels are for support correlation only,
not security hashes. Local pairing command IDs also accompany the bridge's pairing
and approval HTTP requests.

Events cover:

- Loader socket/options/connect, ELF transfer and startup protocol; native resource
  preparation, singleton ownership, runtime creation, JavaScript failure and exit.
- Local command submission/response, latency, timeout, replay, invalid IPC records,
  heartbeat transitions and atomic state/journal write failures.
- Relay registration, connection/reconnection with retry count and delay; HTTP
  status, timing, authentication/TLS/network/JSON failures, exchange summaries.
- Pair creation, request, approval/rejection, expiry, claim and self-revocation.
- Browser command lifecycle and outcomes; relay queue/results, duplicate handling,
  download state/capture-state changes and periodic engine summaries.
- Browser API/JavaScript failures, online/offline and page visibility transitions.

Successful polling HTTP requests are summarized at most every 30 seconds; repeated
equivalent errors are suppressed for 30 seconds and the next event reports how
many were suppressed. Engine summaries appear once per minute. Heartbeats are
logged on state transitions rather than every tick. In-memory buffers hold at
most 200 records or 64 KiB of compact records; throttle tables are capped at 256
keys. Failed log sinks cannot fail a command or download.

## Data excluded from diagnostic events

Structured events allow only known fields and values: durations, status codes,
counts, booleans, normalized route/method names, error categories and ID
fingerprints. They never serialize request/response bodies, authorization headers,
pairing codes, claims, grants, bearer credentials, device names, game titles,
filenames, searches, provider URLs or archive passwords. Raw exceptions remain
excluded from these events; useful failure categories are retained.

The native logger additionally strips HTTP(S) URLs and common credential markers
from existing native/free-text output. JavaScript stack traces remain available
there for runtime faults. Do not treat arbitrary third-party/native messages as
equivalent to the stricter structured-event allowlist.

This gives diagnostic coverage of the implemented connection path; it does not
guarantee that every possible firmware, loader, network or storage failure can be
reproduced without additional evidence from the affected console.
