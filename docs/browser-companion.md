# Browser companion and independent service (development)

## Result latency

The bridge now flushes completed command results immediately, then resumes its
existing two-second idle cadence. Upload failures retain their pending results and
use the existing backoff. Native queue, download, install and helper execution are
unchanged by this transport optimization.

`GET /api/remote/device/result/:id?wait=1` optionally waits on the relay for up to
ten seconds. The relay limits waits to 32 globally and four per device, saves a
result before notifying waiters, and rechecks authorization after waiting. Closing
the client/proxy connection releases its waiter. Immediate legacy GET behavior
remains available without the query. Existing clients and old relays still work;
the new website falls back to one-second polling with a legacy relay. No-store
headers, device scoping, revocation, rate limits and command journals remain.

These changes require the matching relay deployment and a later service artifact;
host tests do not demonstrate PS5 stability or measured console latency.

This work is not a public release. The service and web bridge require PS5 hardware
testing before distribution. An unlinked website preview is available at
`https://overdriveps5.dev/connect`; existing public application releases are unchanged.

## Runtime ownership

`overdrive-service.elf` runs one QuickJS instance without React mounting, graphics,
image workers, video, audio or controller rendering. It imports the existing
`app/state/downloads.js` factory and `download-queue.js`: there is one queue, not a
second download implementation. An OS lifetime lock prevents two services owning
the queue. The service bundles its release/page metadata, certificates and helper
payloads, extracted to a build-specific directory under the title's persistent
service directory. Existing queue/settings locations are preserved.

A service-enabled TV build uses a file mailbox to command the service. It never
starts another native download queue, including when service startup fails.
Heartbeat and build identity checks fail closed. Native I/O runs on the existing
workers; JavaScript and timers remain on one dedicated service thread. No JS is
called from native I/O workers.

The service survives closure of the TV interface by running as an independent
loader payload. Closing a phone page or losing the relay does not cancel native
transfers. Reboot, rest mode and loader compatibility still need hardware tests.
An ELF loader on port 9021 is required for launch from the app and for the existing
capture/install/archive helper payloads. Running the ELF manually is also supported.

Automatic launch uploads the bundled ELF itself; users do not need to upload that
file separately. The loader may print `[SceLncUtil]` module diagnostics before the
payload replies. Startup now waits for an explicit `ready <port>` or `fail <reason>`
line within the deadline, logs preceding diagnostics, and then checks the IPC
heartbeat. After failure, background queue refreshes do not relaunch the service or
repeat its notification. An explicit Connect a device action may retry; a fresh
heartbeat recovers a manually started compatible service.

## Pairing and web access

The browser stays on the public HTTPS origin. It uses only same-origin HTTPS
requests; there is no browser-to-LAN HTTP connection and no LNA browser permission.
The PS5 initiates outbound HTTPS exchanges with the relay. Download bytes go from
providers to the PS5, not through the relay. The service's internet route therefore
does not depend on the phone remaining online or on sharing its Wi-Fi network.

TV route: Settings → Connect a device. Opening the page enables browser access and
automatically displays a five-minute QR/code. Entering the valid code on a device
authorizes it immediately, without a confirmation on the console. An idle expired
code renews while the page is open. The page uses the existing Settings detail
layout, with instructions on the left and the QR/code panel on the right. It has
one normal action for a new code; there is no Allow/Reject prompt.
Codes and pairing-page grants expire on relay restart; paired device credentials
persist. A code is consumed once and devices can still be revoked on the PS5.

ELF-only route: manual launch enables the bridge and opens a lightweight pairing
status page in the PS5 system browser. Enter its code at `/connect` on the other
device to connect automatically. The short-lived page grant displays pairing status;
it cannot read the queue, issue download commands or enumerate device credentials.
After pairing, close the PS5 browser; the service remains running. The TV app is
not needed. This launch/notification/browser behavior needs console validation.

New relays authorize the device when the code is submitted and retain the existing
claim/status exchange for browser compatibility. Console exchanges report current
devices and the consumed code's result so the service clears that code and persists
the connection immediately. With an older relay, the service automatically accepts
its code-based pending request, with no console UI prompt. These source changes
require a later app/service build or relay deployment; existing artifacts are unchanged.

Use the ELF with its matching service-enabled TV test build. Do not run it beside
the public 1.1.3 TV app: older releases do not know about the service's queue
ownership and can start their own downloader. Close the older app before testing.

The TV page does not list connected devices or expose service maintenance controls.
Disconnect this device on the website calls the authenticated self-revocation
endpoint: it invalidates that browser's credential and discards its pending relay
commands, then clears its saved local token. Other devices and active downloads
are unaffected. Self-revocation works while the console is offline. No account is
required. The service's lower-level disable/revoke/stop operations remain internal.

## Relay deployment boundary

Run `node remote/server.mjs` with Node 22+ on loopback behind the existing HTTPS
site. The default origin is `https://overdriveps5.dev`. Keep the persistent JSON
store outside release directories, owned by a dedicated non-root service user.
The current store supports one process only; use a transactional shared store
before introducing horizontal replicas. Pairing is bounded, rate-limited and
authenticated. Store permissions are private and only credential hashes persist.
Do not log authorization headers or request bodies.

For the Astro website's existing server wrapper, configure:

```
OVERDRIVE_REMOTE_URL=http://127.0.0.1:4330
```

The companion page belongs to the separate `OverdriveWebsite` project:
`src/pages/connect.astro`, `src/styles/connect.css` and `src/scripts/connect.js`.
It imports the site's real Header, Footer, global styles and AnimatedTexture
component. Astro bundles the client alongside existing site assets. The relay's
standalone HTML is a development fallback, not the public site's frontend.

The website's `scripts/connect-proxy.mjs` delegates only `/api/remote/*`,
`/connect/approve` and `/connect/approve.js` to the relay; `/connect` and its bundles
remain website-owned. The proxy rejects arbitrary upstream destinations. Set
`OVERDRIVE_SITE_TRUST_PROXY=1` only if the site is bound to loopback behind your own
reverse proxy which appends the actual client IP to `X-Forwarded-For`. Set
`OVERDRIVE_TRUST_PROXY=1` on the relay only when it is also bound to loopback and
reached through this site wrapper. Never expose the relay port publicly.

The relay holds command payloads/results for at most ten minutes, with a bounded
pending command queue. Public snapshots deliberately exclude passwords, account
credentials, signed URLs and raw native exceptions. A user-pasted download link is
necessarily part of its explicitly submitted command. Service command journals
persist before mutations to avoid replay after connection loss or restart.

HTTP website hosting alone does not provide production TLS; the existing trusted
HTTPS reverse proxy must terminate TLS. This design does not depend on disabling
browser security protections or installing certificates on user devices.

## Build and verification

Run relay tests with `node --test remote/test/*.test.mjs`. Build a service-enabled
test title through the dedicated VPS Docker environment:

```
python3 ps5-react/tools/build_ps5.py --app-dir app --llvm /usr/bin --with-service
```

The title contains `overdrive-service.elf` and its source/resource receipt. The same
ELF can be copied out for separate loader use; its resources are embedded. The
service receipt is also nested in the title receipt and the title ZIP/exFAT must
still undergo the existing full integrity checks. `build_service.py --desktop`
builds the same queue and native network/archive code for isolated integration
tests; console payload execution explicitly fails in that host.

The current local test version is 1.1.4. No new Git tag or public application
release has been published for this feature. An unlinked development preview is
available at `https://overdriveps5.dev/connect`; the public 1.1.3 application does
not include the required service. Use the matching service-enabled test build.

The preview uses dedicated Nginx routes: `/connect` and `/connect/*` go to the
website, while `/api/remote/*` goes to the loopback relay. The website delegates
the lightweight PS5 approval page to that relay. Existing homepage and guide
content remain unchanged. The relay runs as a dedicated non-root
systemd service and is not enabled at boot during this preview. Deployment records
capture web source hashes separately from the frozen native build snapshot.

## Hardware acceptance

User-provided PS5 evidence on 2026-12-01 for version 1.1.4, snapshot
`3fcf81f4aba3`: the Settings UI rendered, the 54,543,704-byte service ELF uploaded
in 491 ms, the service acquired ownership and finished first-run extraction after
65,817 ms. It then failed network initialization at 65,819 ms with errno 13.
The previous SDK-diagnostic parsing issue did not recur. The app log reports the
network startup stage but not which internal startup check failed, so it alone
does not establish the precise network failure cause.

A targeted Linux regression reproduces an access(R_OK) false negative for private
resources under differing real/effective credentials while actual fopen succeeds.
Source fixes now use direct reads for the CA bundle and identity marker, forward
the network startup reason into the loader response, and configure its receive
timeout once per line instead of once per byte. These fixes are not in the above
artifact and have not yet been verified on PS5. The subsequently supplied
service.log confirms that the `network_init=... pool=...` line is absent. In the
exact frozen source for this artifact, the CA-bundle access(R_OK) check is the
only failing return before that unconditional line. Together with errno 13 this
identifies that preliminary CA permission probe as the failing startup check.
The precise real/effective credential values on the affected PS5 were not logged;
their mismatch remains a reproduced mechanism rather than a measured console fact.

User-provided PS5 logs for snapshot `50a04dd0b416` confirm cached resources,
network initialization, JavaScript startup, handshake and relay registration now
succeed. Pairing returns HTTP 200 repeatedly but logs `expiresInMs: 0`; the UI
therefore hides the QR and renews the code roughly every 1.5 seconds. The console
timestamps are ahead of the relay clock. Pairing now derives its local deadline
from an explicit validity duration, with HTTP Date compatibility for the existing
relay deployment, instead of comparing absolute timestamps across devices.
Malformed or expired responses enter the existing retry error state. Targeted
regressions cover clock skew, duration, transport time and invalid metadata;
this follow-up fix still requires a new PS5 artifact and hardware test.

User-provided PS5 logs for snapshot `91544a4c8c2b` confirm service startup and
relay exchanges succeed after restart. Pair requests return HTTP 200 but fail
locally before `pair.created`. Inspection of that artifact's native response
header allowlist establishes that HTTP Date was omitted: the legacy relay has
no explicit duration and the client therefore rejects its expiry metadata.
The next source revision includes Date in the bounded native allowlist, parses
IMF-fixdate without engine-dependent Date.parse, and exposes the safe pairing
expiry message through IPC. `test_pairing_http.py` checks actual native HTTP
headers followed by the pairing deadline calculation with skewed clocks; it
also verifies that cookies and authentication headers remain filtered.
This next revision is not yet a new PS5 build or hardware result.

User-provided PS5 logs for snapshot `216d7cf1d530` confirm pairing approval and
browser-triggered downloads work. Its first-run resource phase took 67,813 ms;
JavaScript became ready at 69,032 ms. The next revision boots with only CA roots
and the locale, materializing other embedded resources on first use, including
complete directory contents when explicitly listed. The page restores the service
snapshot on mount and uses idempotent `service.connect` to reuse a live code or
an approved device. Approved pairing state survives service restart and reconciles
with the relay device list once per minute; it indicates authorization, not that
the browser tab is currently online. Console timing for this revision still
needs hardware measurement; immediate first-launch readiness is not established.

Focused validation for these changes: 16 JavaScript lifecycle/pairing/IPC/client
tests passed, as did the isolated native resource regression and native HTTPS
integration (empty metadata directories at startup, on-demand selected-game data,
pair approval and reopening, singleton ownership, download pause/resume, SHA256,
and revocation). In the final Linux run resource preparation finished at 3 ms
and the native handshake at 984 ms. These are Linux test timings, not PS5 figures.

The local website store now ports BrowsePage sections, GameHero/GameFacts and the
download list/summary to React inside Astro. `catalog.home` provides bounded public
presentation data; `catalog.list` validates genre, format and sort filters before
pagination. Detail replies include artwork, screenshots, descriptions and related
games, and exclude paused sources. Download requests revalidate source availability.
Only public DTOs cross the relay: provider URLs, passwords and native file paths
remain on the console. The relay and console service need this protocol revision
for full detail/filter support; older consoles retain a basic library fallback.

The service's candidate USB/extended paths previously used stat(directory), which
can list an unmounted directory and report its parent filesystem's tiny capacity.
Discovery now accepts the kernel-reported mount record only when it matches the
candidate storage path. It does not impose a free-space threshold; real full
devices remain visible. Targeted Linux integration creates an unmounted USB folder
and verifies that only actual storage is reported, alongside home/detail/download
checks. PS5 SDK syntax compilation passes; the exact hardware drive set still needs
verification in a new test build. No new console artifact or deployment is implied.

- Pair through QR and manual code on Safari iPhone, Chrome Android and Firefox PC.
- Reject a request, expire a code and revoke an already connected device.
- Start a download from the web and observe the same job on TV.
- Close the TV app and phone page; confirm transfer continues.
- Reopen the TV app; verify it attaches to the existing service and same queue.
- Start the ELF twice; verify there remains exactly one owner and one transfer.
- Run only the ELF, pair through the PS5 browser, and start a web download.
- Complete VikingFile/AkiraBox verification on PS5; confirm native capture returns
  the right file. Web control does not move provider verification onto the phone.
- Disconnect the relay; confirm active transfers continue and reconnect without
  replaying enqueue/cancel commands. Restart the service and verify queue recovery.
- Check storage selection, account refresh, download cap, pause/resume and archive
  extraction on the intended firmware/loader. Do not infer rest-mode support.
