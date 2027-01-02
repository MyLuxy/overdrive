# Changelog

## Unreleased - 1.2.2

- Workers of a page opened inside the app can use WebAssembly, which the console's own engine is built
  without: they run in a program of their own, which turns the modules into code for the processor, or
  interprets them where the console gives no memory for that. `working` and `idle` events say when they
  compute, since the whole console slows down meanwhile. The app asks for it on VikingFile, whose human
  check computes with it. Tried on one console: the check took 25 to 41 seconds, 92 and 99 interpreted.
- The VikingFile sign-in opens inside the app instead of in the console's browser, which cannot pass that
  page's check. `ownCookies` gives a page cookies of its own, `page.cookies()` reads VikingFile's from them
  and `page.run()` runs a script of the app's in the page: the app saves the session on the console and
  asks for files with it. `BrowserCapture.vikingCookies` is gone. Not yet tried on a console.
- VikingFile drops a session nobody uses for about half an hour. The background service keeps the saved
  one in use, and the hash is saved on the console, so that signing in again only takes the check. A
  download that finds the session over says so with a notice, once, and goes on with the usual check.

## 1.2.1

- When FileKeeper's quota runs out (HTTP 429), the download waits as long as it asks, ten minutes as a
  rule, and goes on by itself with what it has, instead of failing. The time left shows on the download,
  and other sources download meanwhile. Every other source, TorBox included, retries as before. Tried on
  a console with FileKeeper.

## 1.2.0

- A web page can open inside the app, on the console's own WebKit. Tried on firmware 13.20 only; the
  console's browser is used when it cannot start.
- The package server reads ahead on up to 64 connections, asks again for a piece that fails, and no
  longer hands over wrong bytes. A host that counts requests is read as one long request.
- An interrupted range keeps the bytes it received, and a download goes on when a new link serves the
  same file from another server.

## 1.1.10

- FileKeeper is available again. When its server is busy, or answers too many requests, the app waits
  and asks for a new link instead of opening the browser, and large downloads are no longer limited to
  30 new links.
- FileKeeper is the default source of every game it has whole.
- The browser capture accepts FileKeeper's new, longer links, but it still failed when tried on a
  console: FileKeeper relies on the direct download.

## 1.1.9

- The downloads and homebrew folders are opened to both the app and the background service,
  for consoles where the two run as different users. Not yet verified on such a console.
- A download no longer stops when a server wrongly answers HTTP 416 for one of its ranges.

## 1.1.8

- Fix "Cannot open the service ownership lock" and "Permission denied" on consoles where
  the app and the background service run as different users. Not yet verified on such a console.

## 1.1.7

- Build with PS5 payload SDK at dfcd88c5 (after v0.50). The previous v0.42 payloads had no kernel
  offsets for firmware 14 and exited before their own code ran, so the background
  service did not start. A user confirmed the background service on firmware 14.23.
- When the console access request fails but `/data` is already writable, keep
  networking and `app.log` available.
- When the title's data folder takes no new files, set it aside as `.old`, create
  it again and keep the settings and the download queue. The service's lock error
  now names the error code, user and folder.

## 1.1.6

- Restore 64 KiB EXFAT allocation units and pack catalog JSON resources to reduce
  image size without altering game metadata, links or archive passwords.
- Share indexed, bounded catalog packs between the app and background service,
  preserving catalog update precedence and existing cache limits. See
  [catalog resource packs](../docs/catalog-resource-packs.md).

## 1.1.5

- Restore background download parallelism and the native 64-connection budget,
  retaining provider-specific limits.
- Add a Files action to move PS4 packages to a selected USB drive's root for
  PS4Mount, with asynchronous progress, cancellation and storage checks (#99).
- Fix cancellation during extraction: remove the completed archive and unfinished
  output instead of refusing cleanup because a final file exists (#139).
- Include the integrated community fixes detailed below. The user reports positive
  results on console with build `48b0a432518f+af542275d497`; its verified EXFAT is
  reused for this release without recompilation.

## Unreleased - integrated community fixes for 1.1.5

- Integrate KaiserBh's PRs #154, #158, #159, #160, #163, #164, #165, #166,
  #167, #168, #169, #170 and #171. Preserve the contributor's original commits.
- Retain the 1.1.5 throughput test policy when integrating #158: background
  downloads use the foreground provider policy, the native pool has 64 handles
  and receive windows request 2 MiB. Keep larger TorBox ranges, resume handling
  and speed diagnostics. Existing provider-specific caps remain in place.
- Combine existing-file and installed-version refusals with #165's deliberate
  public error messages. Record pending console checks in
  ../docs/console-tests-community-prs.md; no new console build is produced here.

## Unreleased - installed games in Discover lists

- Say "Installed" after the detail line of installed games in Discover's Most
  popular, New releases and Top rated lists, whose small covers have no badge.

## Unreleased - replace an older background service

- When the app finds a background service from an older build, it pauses active downloads, asks that
  service to stop and starts the new one, instead of asking for a PS5 restart. A service that is busy
  installing is left alone and the app says to wait.
- Paused downloads stay paused after the swap; the app says so and they resume from Downloads.

## Unreleased - installed games

- Read installed apps from `/user/appmeta`, internal and extended storage alike,
  and mark installed games with a check badge on their covers.
- Refuse a release whose version is already installed, or older, and ask before
  downloading one that names no version. Newer releases download as updates.
- Show the installed version under the game page's Download button, and let the
  Files screen count games installed on extended storage too.
- Pass the homebrew flag when the app enqueues through the background service.
- Treat a release whose minor version is written in another width ("v1.12"
  beside "01.100.000") as unknown, so it asks rather than refusing an update.

## Unreleased - game page back link from favorites

- A game opened from Favorites, Files or Settings names that screen on its back
  link instead of showing the raw key (`game.back.favorites`), in every language.

## Unreleased - TorBox fallback notice

- Read each host's `per_link_size_limit` from TorBox's host list and skip TorBox
  for a catalog file over it, instead of asking TorBox and failing (VikingFile
  links are capped at 100 GiB apart from the plan's own limit).
- When a catalog download falls back from TorBox to the host, show a notice
  saying why: over the host limit, refused as too big, host offline at TorBox, or
  conversion failed. Once per download, also for releases in parts.

## Unreleased - download refusals through the background service

- With the background service on, a download the queue refuses ("Destination
  already exists", "Not enough space", "Queue has 32 unfinished downloads", a
  catalog's unavailable reason, an open verification) now shows that reason
  instead of "The service could not complete this action." Unexpected errors
  still show the generic message.

## Unreleased - game page completion toast

- Show "Download complete" on a game page only when its download finishes while
  the page is open, not every time the page opens on a finished download or a
  finished release is picked.

## Unreleased - service heartbeat during checkpoint syncs

- Start the background header check from the bytes written so far instead of
  statting the partial file, so a long checkpoint fsync on extended storage no
  longer stalls the service's JavaScript thread and its heartbeat ("The service
  did not become ready").

## Unreleased - install from extended storage

- Packages on extended storage (`/mnt/ext*`) install through a loopback link the
  app serves from the file (`Packages.proxy({path, total, file})`, advertised as
  `packages.proxyFiles`), because the console's install service refuses such a
  path with `0x80B2150F` (PlayGo "invalid content_uri"). The link and the PKG stay
  until the console has fetched every byte; a console that has not started within
  30 minutes, or stops asking for 10, gives the link up and keeps the PKG.
  `/data` and `/mnt/usb` packages and hosts without the flag install by path.
  Tested on a PS5: a 43.8 GB PKG on `/mnt/ext1`, refused by path before, installed
  through the link; the console fetched it all in about two minutes.

## 1.1.5 private test - restore download throughput budgets

- Temporarily restore the pre-service connection policy for background file
  downloads: up to 64 connections, with existing provider-specific caps retained.
- Restore the headless native pool to 64 connections and its requested socket
  receive window to 2 MiB. Restore PKG proxy clients to 32 and read-ahead workers
  to eight. Keep range validation, unique-byte accounting, cancellation recovery
  and small-metadata-probe handling from 1.1.4.
- This is a throughput comparison build for issue #155, not evidence that the
  previously reported console-wide network outage is resolved.

## Unreleased - browser companion latency

- Flush completed bridge results without waiting for another idle interval;
  preserve idle polling, failed-result retention and retry backoff.
- Add bounded, cancellable result waits in the relay with authorization rechecks
  and legacy immediate-response compatibility. No native transfer changes.
- The website adds bounded catalogue caching, request coalescing, one-page
  prefetch and responsive local covers. These remain separate deployment and
  hardware-validation steps; no new PS5 build is produced here.

## Unreleased - faster debrid downloads in the background service

- Let downloads from TorBox, Real-Debrid and Premiumize CDNs use all eight
  handles of the headless pool, single-file and multipart alike; other hosts
  keep four. Widen the headless receive window from 256 KiB to 1 MiB.
- Request new TorBox downloads in 128 MiB ranges instead of 4 MiB. Its CDN
  answered HTTP 429 with a five-minute Retry-After after about 550 to 780 range
  requests (roughly 3 GB at 4 MiB), while one browser request ran past 5 GB at
  100 MB/s. Resumed downloads keep their checkpointed range size.
- Log each download's speed, connections and retries to the service log every
  30 seconds.
- Tested on a PS5 on firmware 8.40 with test build 72d34353: in-Overdrive TorBox
  downloads held 92 to 119 MB/s on eight connections with no retries and no
  429s, and a 19 GB download while a demanding game was running caused no stutter.

## Unreleased - background service recovery and queue controls

- Initialize the headless translator before the queue, embed all locale resources
  for lazy loading, and normalize legacy untranslated status IDs in TV snapshots.
- Restore remove, restart and delete actions through the service queue. Keep
  independent PKG transfers alive when their history row is removed, and await
  manual-link acceptance before closing the input dialog.
- Limit background downloads to four connections, native headless pools to
  eight handles, and helper read-ahead to two origin connections. Reduce background
  receive windows and proxy clients; avoid prefetching for small AppInst probes.
  Treat seek cancellation as a window change instead of a permanent origin failure.
- Show connection loss explicitly in the browser companion. Console-wide network
  recovery still requires PS5 validation; these changes do not establish its cause.

## Unreleased - pair devices with the code only

- Authorize a browser immediately after it enters a valid one-use pairing code;
  remove the console Allow/Reject step and update both pairing pages.
- Persist automatic connection state and clear consumed codes through relay
  exchanges. Complete code-based requests automatically with older relays too.
  Keep expiry, attempt limits, device limits and revocation.

## Unreleased - catalog refresh (2026-12-02)

- Add 53 catalog entries: 44 games and nine PS5 editions of existing games.
  Refresh Pegasus and SuperPSX sources, complete available artwork and metadata,
  and mark 16 PS VR2 and five PS VR entries among the additions.
- Preserve verified passwords, add 44 per-source password associations and 22
  published fallback candidates. Keep FileKeeper and DataNodes disabled; every
  new entry has an active VikingFile or AkiraBox recommendation.

## Unreleased - native PS5 package handoff reliability

- Forward authenticated PKG links through the independent helper or app proxy,
  resolving redirects first and scoping cookies to trusted origins. Prefer the
  helper for signed GET links that cannot answer the system downloader's HEAD.
- Validate origin range identity, size and encoding in both shared read-ahead
  and pass-through. Count unique delivered bytes so retries cannot complete an
  incomplete package transfer.
- Require native registration or transferred bytes before confirming handoff;
  release a refused installer session before trying another URL.

## Unreleased - FPKG source priority (issue #149)

- Recommend available full-game PKG/FPKG sources before image formats, while
  respecting disabled providers and excluding DLC or patch-only defaults.
- Remove the obsolete PS5 fake-PKG firmware 11.60 warnings from source selection
  and download tips. Keep PS5 browser instructions and game firmware requirements.

## Unreleased - browser companion and independent service (local tests)

- Send public home sections, artwork, screenshots, game facts and related games
  to the browser; support paginated genre/format/platform filters and sorting.
  Keep download URLs and credentials private and exclude paused providers.
- Discover service storage from kernel mount records instead of treating existing
  USB/extended-storage directories as connected drives. Include total capacity,
  download artwork and display metadata in the public snapshot.
- Prepare only CA roots and the locale when the independent service starts;
  materialize embedded metadata, helper payloads and notices on demand. Preserve
  directory listings and reuse already materialized files.
- Reopening Connect a device restores a valid QR or the approved pairing instead
  of requesting another code. Persist pairing status and reconcile it with the
  relay; keep explicit Connect another device available.
- Expose the HTTP Date response header through the native allowlist so existing
  relays can supply pairing validity. Parse HTTP dates consistently across JS
  engines and show an actionable pairing expiry error in Settings.
- Keep pairing codes and QR visible when the PS5 and relay clocks differ. Derive
  a local deadline from the relay duration or HTTP Date header, and reject invalid
  expiry metadata without repeatedly creating new codes.
- Probe the service CA bundle and cache marker through real file reads instead of
  access(R_OK), which may reject private files under differing real/effective
  credentials. Propagate the precise network startup error to app.log. Update the
  loader receive timeout once per protocol line rather than per byte.
- Add structured, bounded connection diagnostics across browser, website proxy,
  relay, local IPC and ELF bridge/queue. Correlate requests and commands, classify
  failures without raw payloads, and export browser support logs on errors. Add
  native loader/boot phases and preserve one rotated service log.
- Match the console pairing page to Settings detail pages, show QR/code on open,
  and reduce its controls to code refresh and request approval. Reuse the link icon
  for its Settings shortcut. Move browser disconnection to authenticated website
  self-revocation, including while the console is offline.
- Wait for an explicit payload ready/fail response after SDK diagnostics such as
  `[SceLncUtil]`; preserve loader diagnostics in app.log. Suppress repeated failed
  background launches and duplicate startup notifications; allow explicit retries.
- Add an outbound HTTPS relay and same-origin browser panel for pairing, catalog
  browsing, drive selection and download control. No game bytes pass through it.
- Build an optional standalone `overdrive-service.elf`, reusing the existing queue
  and native transfers/capture/archive helpers without starting the renderer.
- Service-enabled TV builds attach to that one queue through private atomic IPC.
  Add QR/code pairing, console approval, device revocation and idle service stop.
- Support ELF-only pairing through a short-lived approval page on the PS5 browser.
- Add native ABI v22 service launch and headless identification on both hosts;
  coordinate helper polling so simultaneous loader results cannot be discarded.
- Keep browser access opt-in. Preserve version 1.1.3 for local testing, and retain
  the old queue path when the service is not packaged. Hardware validation pending.

## Unreleased - temporarily pause FileKeeper and DataNodes

- Add explicit provider switches in `app/state/paused-hosts.js`, keeping both
  providers' records, passwords, resolvers and capture code available to restore.
- Exclude their sources and Browse filters, and choose recommendations from
  enabled sources. Treat user-verified AkiraBox alongside VikingFile in host ranking.

## Unreleased - update release-note line endings

- Normalize CRLF and lone CR in GitHub/GitLab release descriptions to LF before
  displaying them. Carriage returns no longer reach the bitmap renderer as
  missing-glyph question marks at the ends of release-note lines. Keep the
  update dialog's existing line limit and preserve actual question marks.

## Unreleased - provider resolution and capture

- Adapt Orbit Store 1.9.7's AkiraBox ready-link query normalization and expiry
  checks, preserving signed paths and matching both ASCII and UTF-16 links.
- Try FileKeeper and DataNodes public free-download forms before browser capture:
  preserve published hidden fields, wait the countdown, and validate redirects
  or JSON links with HEAD or a bounded one-byte range when HEAD is refused.
- Preserve the public file-code selector through the providers' `/download`
  redirect and parse FileKeeper's actual countdown-button attributes. A live
  FileKeeper file resolves directly and passes a one-byte HTTP 206 probe on PC;
  DataNodes' observed free flow still requires manual Cloudflare Turnstile.
- Recheck transient gateway failures after an eight-second cooldown, at most
  twice within the capture deadline. Cancellation stops retries; files explicitly
  naming another game are rejected even on a known provider host.
- Align the native capture API's rejected-link limit with the queue and payload
  at nine, preventing resumed captures from failing after six rejected links.

## VikingFile browser rollback

- Remove the embedded browser pilot and its optional engine build integration.
- Restore VikingFile to the system browser with filename-bound link capture.
- Retain the FileKeeper, AkiraBox and DataNodes capture fixes.

## Unreleased - browser capture reliability

- Retry bounded browser metadata snapshots when navigation grows the memory map
  between sysctl's sizing and copy calls. Persistent errors and process identity
  changes still stop capture; memory selection and read budgets are unchanged.
- User cancellation no longer logs a misleading payload-disconnected reason.
- Recognize single-digit fetchio edge servers and reject nonnumeric edge names.

## Unreleased — Vikingfile redirect alias

- Browser capture recognizes `vik1ngf1le.online` for Vikingfile file pages and
  filename-bound downloads, following the provider's verified redirect. Existing
  aliases, page/file separation and lookalike-host rejection remain enforced.

## Unreleased — package links served by the app

- `Packages.proxy({url, total, file, token, port})` (ABI v21) serves `url` for the console's
  download queue on the console's LAN address (and on `127.0.0.1`), behind a 256-bit token. The
  console asks a link with a `HEAD` first, and a pre-signed S3 or R2 link answers it 403 (it signs
  only the `GET`), so the console refused it with `0x80B22403`. The app answers the `HEAD` from the
  size it read and fetches each `GET` range from the origin. The link works while the app runs; a
  later session serves the same URL again from its token and port. `Packages.proxyStats()` reports
  what the console fetched of each link, `Packages.proxyRemove(token)` forgets one.
- `Packages.startHelper({port, secret, log})` runs that server as `pkg-helper.elf`, a payload sent
  to the loader on 9021 that outlives the app, controlled over HTTP from 127.0.0.1 only: the
  console's own Downloads keep fetching a package after the app has closed. A checkpoint's identity no longer includes the storage root's device and
  inode, which a USB drive changes at every boot; a checkpoint written with the old identity still
  resumes.

## Unreleased — debrid download nodes

- A download whose link is a debrid service's CDN (`tb-cdn.io`, `real-debrid.com`, `premiumize.me`)
  gets eight connections at most, whatever the app asked for, and honours the server's `Retry-After`
  in full (up to five minutes rather than one). Those nodes count connections per account and shed
  the rest with HTTP 429; a probe answered 429 is retried with the same wait, and every attempt is
  logged with the node, the status and the wait it asked for. Every other host downloads exactly as
  before.

## Unreleased — packages installed from a link

- `Packages.install({url, name, contentId})` (ABI v20) hands an http(s) link to the console's own
  download queue: the console fetches and installs the package in the background, with the app
  closed too and no copy on a drive first. A PS4 package needs its content ID, which the app reads
  from the header with a ranged request; a PS5 one goes without. `pkg-installer.elf` speaks `PKI2`
  (a fourth line, the content ID) for paths and links alike.

## Unreleased — certificates for old firmwares

- Networking apps ship Mozilla's root certificates (curl's `cacert.pem`, pinned as `caBundle`). At
  start the PS5 host writes the console's own store plus the bundle into one file in the cache and
  hands curl that path, so sites whose roots an old firmware never received (4.03: GitHub, image
  hosts) verify. Any failure keeps the system store alone, as before; trust is only added.
  `python3 tools/ca_bundle.py` pins the newest copy after checking that OpenSSL loads every certificate.

## Unreleased — requests beside a download

- `Http.request` (and every task without a file destination) runs on a network thread of its own,
  apart from file downloads. The one service ran its tasks one at a time, so while a download went on
  for minutes every request waited behind it: the app's JSON, ShadowMount+'s local API, a host's page
  for the next download. Task ids stay unique across both; only the download service starts and stops
  libSceNet, and only it holds the disk buffers and writer threads.

## Unreleased — traditional Chinese text

- Add the `chinese-traditional` text font: Noto Sans TC 2.004, subset to Big5 level 1 (5,401 hanzi
  and its symbols). Han characters take it first when the language is `zh-Hant` (or `zh` with region
  TW, HK or MO); in other languages it comes after the simplified Chinese font and before the
  Japanese one, so a character GB 2312 lacks no longer draws in Japanese forms when both are listed.

## Unreleased — header checks off the render thread

- Add `Archives.inspectAsync(sources)` (ABI v19): `inspect` on a native worker thread, one at a time,
  through `archives.inspectAsync`, `inspections.poll` and `inspections.cancel`. A read of a download's
  growing file waits behind its writes while they keep the drive at its write rate: on a console
  downloading at ~100 MB/s to internal storage, `inspect` on the `.part` file held the render thread
  until the download ended (122 s and 341 s in a tester's log, issue #71), and a probe writing that way
  reproduced it (18 s at 115 MiB/s, a few ms at 100 MiB/s).
- Each async inspection logs when it is queued and when it is done, with the time it waited and took.
- overdrive treats optional header inspection failure as unknown result. (the download
  finishes are still downloaded. multi-part archives will resort to
  extract-on-all-volumes-complete). header outright refusal will still fail the
  archive. archive contents will still be validated for extraction preflight.

## Unreleased — image registry headroom

- The engine's image registry holds 512 images (was 256). It holds every decoded image, the decoded
  cache's up to 256 and the app's baked ones, so a cache full of small images (an app's icons, well under
  its 64 MiB) filled it, and each new image after that was discarded with "Image.load: the engine image
  registry is full" and never drew. 512 slots cost 45 KB.
- When the registry is full all the same, the image about to be published makes room: cached images
  nothing holds are evicted, least recently used first, until it fits; only when every cached image is
  held is it discarded. The `images:` stats line adds `cached`, `pinned` (held) and `registry` counts.

## Unreleased — dependencies kept at MyLuxy/overdrive-deps

- ps5-homebrew-ui and the ps5-opengl SDK are no longer available from github.com/blackbearreloaded;
  builds worked only from CI's cache. The pinned ps5-homebrew-ui history and the SDK archive are kept,
  unchanged, at MyLuxy/overdrive-deps, and the lock file and the build fetch them there. The revision
  and the SDK's SHA-256 are the same.

## Unreleased — large 7z archives in rar-extract

- A 7z whose decoder needs more than the title heap's 64 MiB, up to 288 MiB, is extracted by
  `rar-extract` (a `7ZX1` request, `native/rar_worker/sevenzip.cpp`, libarchive) in its own process
  instead of being refused: repacks set a 256 MiB LZMA2 dictionary (issue #57, Cyberpunk 2077). The
  preflight reports the memory a 7z declares (`preflight(sources, seven_zip_memory)`); the engine sends
  such a 7z to the worker over the RAR worker's protocol and checks its files the same way.
- The worker takes the decoder's memory and touches every page before decoding, and stops when the
  console needs over a second to give it: a payload's `malloc` has no ceiling of its own, and a probe
  that took 512 MiB and more froze a console's interface. The process exits after each archive, which
  hands the memory back.
- A 7z the preflight admits is no longer refused when the title's heap happens to be full: the
  extraction asks the heap before it starts and, with no room even for the archive's own dictionary,
  sends the 7z to `rar-extract` as it does the larger ones. Covers on screen are never trimmed, so a
  title on its Downloads page held 121 MiB live and 34 MiB decoded, and a small 7z failed with "Not
  enough memory to extract." every time. The in-process hold also reserves the memory the archive
  declares rather than the preflight's 64 MiB ceiling, so a small dictionary extracts in the app on a
  heap that has room for it and no more; `extraction memory:` logs that `decoder=` beside the heap.
- What both extractors share (report lines, path rule, SHA-256, the writer thread) moved from
  `rar_worker.cpp` to `worker_io.hpp`.
- A 7z that stores its files declares no decoder memory at all, and a 0 the preflight reported read as
  a size nobody knew: the host held its 64 MiB ceiling back even so, and a title on its Downloads page
  (128 MiB live) refused the archive with "Not enough memory to extract." every time (Poppy Playtime).
  The preflight now also reports whether the figure was measured, so a measured 0 reserves nothing.
- A 7z the in-process decoder runs out of memory on, where the preflight and the probe both saw room,
  is retried in `rar-extract` rather than failed: free memory in fragments libarchive cannot use failed
  a 32 MiB LZMA2 dictionary on a heap with 76 MiB free (art of rally), and the worker claims that
  memory before it decodes. A 7z that stores its files goes there the same way, `memory 0` being a
  valid request. Only a run that wrote nothing is retried, and the staging keeps this run's own
  metadata and loses whatever the attempt left half-made.

## Unreleased — home-screen backgrounds

- The build copies `.dds` files from an app's `sce_sys/` as well as `.png`: the home screen shows
  `pic0.dds` while the app is selected and `pic1.dds` while it launches (3840x2160, BC7 DX10 DDS) and
  ignores a `pic0.png`, which the README said was the background. The README now names the DDS files.
- `fs.copyFile(from, to)` (ABI v18) copies a file's bytes, written beside `to` and renamed over it;
  `readFile` and `writeFile` carry text only.

## Unreleased — extraction receipts of any size

- An extraction's receipt (one checksum line per file) is written to disk as it grows, through a 1 MiB
  buffer, instead of kept whole in memory, and a later run reads it back a line at a time. A game packed
  as a folder (issue #52: ASTRO BOT, Resident Evil Requiem) holds more files than the 16 MiB a receipt
  could take, and failed with "Extraction receipt exceeds the metadata limit." Memory now stays the same
  whatever the number of files; an archive may hold up to 1,000,000 entries (was 100,000). The receipt
  file keeps its format, so extractions made before still recover.

## Unreleased — PS5 packages install

- The package installer payload takes a PS5 package (`\x7F` `FIH`) as well as a PS4 one
  (`\x7F` `CNT`). A PS5 header has no content ID field, so it goes to the install service with none
  and the service's answer names it; before, the payload answered "The file is not a PKG." and the
  console was never asked. When the service answers no ID, the payload says `started (unknown)` and
  `ok` once the service has taken the package, since there is nothing to follow it by.

## Unreleased — app.log keeps five sessions

- app.log holds up to five sessions, each opened by a `[PS5-REACT] session <local date and time>`
  line; the sixth start moves it to app.prev.log (the five before) and opens a new one. A file over
  10 MiB moves aside whatever its count, and one session stops logging at 8 MiB (was 16), so the two
  files stay under about 20 MiB. Before, every start replaced app.log and kept one session aside.

## Unreleased — resumable download progress

- Download task snapshots expose `completedBytes` independently of the live `written`
  counter, so the app can show progress based on completed ranges across pause/resume.

## Unreleased — Vikingfile names with spaces

- Vikingfile mode reads a file name that keeps its spaces as they are in the page's JSON (or as
  ` `): a space where the expected name has one continues the link, handed out as `%20`, where
  before it ended the link and no name with a space could ever match. A literal `+` reads as a space
  too, `%2B` stays a plus. A space anywhere else still ends a link. When nothing is found, the error
  counts the "near misses", links that began with the name and broke off from it.

## Unreleased — PS5 packages by their header

- `Archives.inspect` reports `pkg` for a PS5 package (`\x7F` `FIH`) as it does for a PS4 one
  (`\x7F` `CNT`), so a download of unknown format is routed to the package installer.

## Unreleased — desktop preview on Linux, with a mouse

- The desktop preview builds and runs on Linux: `sysinfo`, `/proc/self/mounts` and `xdg-open` stand
  in for the Mach, BSD and Launch Services calls, FFmpeg and `rar-extract` take TLS and SHA-256 from
  the system OpenSSL, and the JS stack guard is 4 MiB there. macOS keeps SecureTransport and
  VideoToolbox; the PS5 build is unchanged. Build with `CC=clang CXX=clang++`: GCC rejects a
  bounds warning in `archive_preflight.cpp`.
- A mouse drives the preview as a developer's pointer: a left click focuses the smallest navigable
  element under it and confirms, a right click is `back`, and the wheel is `up`/`down`.
  `ps5_drive.py click <x> <y>` does the same in the snapshot's logical pixels. The click goes
  through `globalThis.__ps5ReactHit(nx, ny)`, a hit-test over the focus manager's nodes that takes
  the point as fractions of the screen; the desktop host maps the window point through the frame's
  letterbox first.
- None of this reaches the console. The Linux stand-ins, the mouse handling and the `click` command
  live in `native/desktop/` and `tools/`, which the PS5 build never compiles; `ffmpeg.ps5()` and the
  PS5 `rar-extract` link line are untouched. The one shared file is the JS bundle: `__ps5ReactHit` is
  defined only when the host sets `globalThis.__ps5ReactPointer` before the bundle loads, which the
  desktop host does and the PS5 host does not, so on the console the hook is never created and
  nothing calls it. Its source text (about 600 bytes of the 2.4 MB bundle) still ships, as the
  existing `__ps5ReactInspect` and `__ps5ReactFocus` dev hooks do; stripping it would need a
  target-aware bundle step, a change to the PS5 build path this entry deliberately avoids.
  

## Unreleased — far focus scrolls skip ahead

- A focus reveal more than two viewports away (Circle back to the top of a long page) jumps to one
  viewport short of its target, then eases the rest. Easing the whole way ran at a catch-up speed
  that rasterized screens of rows per frame and stuttered.
- A VirtualList re-basing its rows shifts only offsets at or below its top: a view or a scroll target
  on the content above the list (a jump back to a page's top) keeps its offset instead of being
  carried back down into the list.

## Unreleased — Buzzheavier's file server

- Anchor mode accepts Buzzheavier's file server, `<server>.buzzheavier.com/d/<id>?v=<signed token>`,
  which its Download button's `hx-redirect` answer names and which carries no file name (observed
  2026-10-17; the file's name comes in its Content-Disposition). Its pages stay on the bare domain.

## Unreleased — links up to 2047 bytes

- A captured link may be up to 2047 bytes (was 543, Orbit Store's limit): FileKeeper hands its file
  out through Datanodes' `tunnel<n>.dlproxy.uk` gateway as `/download/<598-character token>?sig=...`,
  about 675 bytes, which the scan cut short and so never returned. `rejected` links follow.

## Unreleased — a vault's Vikingfile page, and a PKG's own title id

- Page mode: `prefix: 'https://vikingfile.com/f/'` with the suffix `/` returns the Vikingfile file
  page, `/f/<10-character id>`, that a LinkVault vault opens. The app reads that page's public
  metadata and captures the file it names next, so a vault's Vikingfile download is bound to its
  exact filename and size, as a direct Vikingfile source's is.
- `Archives.inspect` also returns `title`: for a PKG, the title id its content id names (the
  header's `UP0001-CUSA01234_00-...` at 0x40), so the app can tell another game's file early.

## Unreleased — only links that appear after the capture starts

- The browser's network process keeps the addresses of files it fetched earlier in memory it never
  clears, and a capture took one of them, another game's file, the moment it started. A capture now
  first fingerprints every link already in memory that names no game, before the app opens the page
  (the task stays `queued` until that pass ends and logs what it found), and only a new such link is
  taken after it. A link bound to the game, by its title id or Vikingfile's expected filename, is
  accepted however old. `resume: true` restarts after a refused link with those fingerprints.

## Unreleased — 1fichier and Datanodes routes, and no stop on a host's own page

- Anchor mode accepts the generated routes that carry no file name, adapted from Orbit Store
  1.3.5's `backend/providers.c`: 1fichier's `a-<n>.1fichier.com/<token>` and Datanodes'
  `tunnel<n>.dlproxy.uk/<8>/<name>?sig=<signature>` gateway.
- A host's own page is never taken for its file, even when it names the archive: LinkVault,
  MediaFire's `www` page, an AkiraBox path outside `/download/`, Vikingfile's `/f/` and the
  `/<12-character id>` pages of Datanodes, Filekeeper and Datavaults. A LinkVault vault lists
  those pages, so the capture used to stop on one before the player picked a mirror.
- `BrowserCapture.capture` takes `rejected`, up to six links the app already probed and refused;
  the payload scans past them, so a wrong candidate no longer ends the session (Orbit Store 1.3.5
  keeps six). The deadline may be up to 300 seconds and the read budget is 3 GiB, enough for a
  LinkVault page's own check and mirror before the host's.

## Unreleased — one capture for every browser-only provider

- Browser capture also takes the file link from the browser for the hosts whose check only the
  console browser passes (LinkVault's mirror pages, Akirabox, Datanodes, Filekeeper), not just
  Vikingfile: `prefix: 'https://'` with the game's title id as the suffix returns the file link that
  carries that id in its own name, or, on a host known to serve files, one that names its archive
  freely. The payload's name check reads the last path segment only, so an advertisement that hides
  the real address in its query is not the file, and the app's one-byte range probe still decides
  whether the captured URL is the game's own file.

## Unreleased — Vikingfile capture without the Download button

- Browser capture finds the verified Vikingfile link as the page holds it once the verification
  passes, a JSON string with escaped slashes, so the user no longer selects Download and the
  advertisements around it. The scanner reads at about 8 MiB/s with a 1 GiB session budget, so it
  keeps looking through a slow verification; both changes follow Orbit Store 1.3.5.

## Unreleased — download speed limit

- Add `Downloads.setRateLimit(bytesPerSecond)` (native ABI v17, `network.setRateLimit`): every file
  download shares the cap, and a new value applies at once, to running downloads too. A capped
  download opens about one connection per MB/s and resumes its paused connections in turn, so none
  sits long enough to hit the 30-second low-speed cutoff. `unlimited: true` exempts a download.

## Unreleased — comparing upscalers

- `<Video compare={{upscale, split}}>` (native ABI v15, `video.setCompare`): right of `split` (0 to 1
  across the picture) the picture goes through a second model, or none, so two upscalers show side
  by side on the same frame. The second model runs whole in the display frame its picture first
  shows in, on top of the element's own: a heavy pair drops frames while playing, a paused picture
  costs one run per model.

- A model picked while the video was paused never ran: an upscaler started only on a new picture,
  so the paused one went on showing as it came. A model picked over a paused picture now runs on it
  once.

## Unreleased — focus returns through stacked pages

- Add `useFocusActions()`: `focus`, `blur` and `focusedRect` without subscribing to focus changes.
  A component that called `useFocus()` only to move focus re-rendered, with everything under it, on
  every D-pad move.

- A page that had another opened over it (a detail page under a player) forgot where it was
  opened from once that one closed: focus coming back overwrote the page's return target with the
  closed layer, so closing the page too sent focus to whatever lay nearest, often a tab. Focus that
  goes back to where a closed layer was opened from now leaves the return targets of the scopes it
  lands in alone.

## Unreleased — local time

- Add `DeviceInfo.utcOffset(time)` (native ABI v14, `device.utcOffset`): the system time zone's
  offset from UTC in minutes at an instant, from `localtime_r` in the shared host. The runtime has
  no `Date` objects, so apps had no way to show a local clock short of hard-coding a zone. The
  PS5's libc gives the console's zone in the calendar fields but leaves `tm_gmtoff` 0, so the
  offset is the fields less the instant.

## Unreleased — HDMI audio passthrough

- `<Video audioOutput>`: `'pcm'` (the default, as before) decodes the track; `'auto'` sends AC-3,
  E-AC-3 and DTS (the core) at 48 kHz to the TV or receiver undecoded when its EDID lists the codec;
  `'passthrough'` does so whatever the EDID says. Frames are packed as IEC 61937 bursts (ported from
  SlopFin, checked byte for byte against FFmpeg's spdif muxer) and sent on the HDMI output the
  console's disc player uses. The bursts are the clock, so pause, seek and buffering work as with
  decoded audio; `volume` has no effect on a bitstream, `muted` sends silence. The status has
  `audioPassthrough`. TrueHD and multichannel PCM output are not supported: decoded audio stays stereo.
- `AudioOutput.capabilities()` (native ABI v13): the connected sink's audio formats from its EDID, the
  codecs it can be passed, and its most PCM channels, for an app to decide what to ask a media
  server for. The desktop preview reports `known: false`.

## Unreleased — light on glass

- Add the View styles `roundedClip` and `mixBlendMode: 'plus-lighter'`
  (`patches/embeddedReact-rounded-clip-blend.patch`). `roundedClip: true` clips children to the
  view's rounded border box, anti-aliased like a rounded background of that box; `overflow:
  'hidden'` alone is unchanged. `plus-lighter` adds a subtree's drawing to what is beneath it,
  through the new optional backend `add_rect`, which the software backend implements and the
  damage tracker wraps. Neither has a Tailwind class; `mix-blend-*` now names the style in its
  error. Desktop tests only; not yet run on a PS5.

## Unreleased — rows and the touchpad

- `FocusScope row`: Left and Right stop at a row's ends instead of stepping into the rows around it
  (a `blocked` move), and a row entered for the first time starts at its `selected` element or its
  first, later at the one it had.
- The touchpad navigates (input protocol v5): hosts report the DualSense's first finger to
  `__ps5ReactTouch`, and the focus runtime steps focus once per stretch of a swipe, locked to the
  axis it started on. Its moves carry `source: 'touchpad'` in navigation events. The PS5 reads the
  touch data beside the pad's sample queue with `scePadReadState`; not yet validated on hardware.
- `useFocus().focusedRect()`: the focused element's rectangle on screen, to place a menu beside it.
- Input scripts and `ps5_drive.py script` take `swipe:DIRECTION:TRAVEL`.

## Unreleased — controller events and trigger effects

- Add `useControllerEvents(handler)` and `Controller.subscribe(listener)`: once per frame, from one
  shared read of the controller state, `press` and `release` (with `heldMs`) for every
  `GamepadState` button, L2/R2 at the host's half-travel press and the touchpad included, and
  `trigger` when L2's or R2's travel changes; `{frames: true}` adds a `frame` event for work that
  steps while something is held. Apps no longer poll `getState()` on a timer to see a release or
  a trigger's depth. `useGamepad` reads on the same per-frame reader instead of a 16 ms timer;
  `intervalMs` now defaults to every frame and, when given, throttles by frame time.
- Add `Controller.setTriggerEffect(trigger, effect)` (native ABI v12, `pad.setTriggerEffect`, which
  replaces `pad.setTriggerResistance`): `off`, `resistance`, `weapon` (resists over part of the
  travel, then gives way) and `vibration`, through the generalized `Pad::set_trigger_effect` of
  `patches/platform-trigger-effect.patch`. `setTriggerResistance` is now a wrapper for
  `resistance`. The PS5 host logs each mode's first `scePadSetTriggerEffect` result. The PS5 host
  builds; neither the new modes nor the events have been run on a PS5 yet.
- The desktop preview puts every key's button into `Controller.getState()`, not only the first
  six: Z and C hold L2 and R2 at full travel, or a light 0.4 with Shift, and fire `l2`/`r2` as the
  travel crosses half, like an analog trigger; P is the touchpad.
- Tools hold buttons and set trigger travel: `ps5_drive.py hold BUTTON [ms]`, `release BUTTON` and
  `trigger l2|r2 VALUE [ms]`, and the input-script steps `hold:`, `release:` and `trigger:` on both
  hosts. A held button with an action dispatches it as it goes down.

## Unreleased — Options for apps

- Options reaches every app as the `options` action, as upstream now delivers it (O and a
  controller's Start on the desktop); the PS button leaves, Escape on the desktop. The
  `"optionsButton"` app.json setting this fork added for the same is gone: an app that sets it
  builds as before, and the key is ignored.

## Unreleased — resolution auto

- The starter, and so every `npm run create` scaffold, uses `"resolution": "auto"` at 60 Hz. It
  rendered at 2560×1440 into a 1920×1080 surface, which the presenter scaled down 0.75× and a 4K
  TV upscaled again, softening text. Its pinned font sizes fit only the 2560-wide layout, so the
  bundler now picks them per layout.
- `"resolution": "auto"` in `app.json` builds an app at 1920×1080 and 3840×2160, and the title picks
  the layout matching the console's video output at launch (4K and 1440p get 3840×2160). The output
  mode comes from `sceVideoOutGetCurrentOutputMode_` on the main AvSetting bus. Generated bundles and
  assets moved to `.build/<app>/generated/<width>x<height>/`, and `--resolution 1080p` previews the
  small layout.

## Unreleased — runtime refresh rate

- Add `Display.refreshRate()` and `Display.setRefreshRate(hz)` (native ABI v11): an app switches
  between 60 and 120 Hz while it runs, among the rates app.json `"refreshRates"` lists. The PS5 host
  reopens the display at the new rate between frames and rebuilds the presenter; app state is kept,
  the TV resyncs. The desktop preview rebuilds its presenter and keeps the monitor's rate. Not yet
  validated on a PS5.

## Unreleased — fixes

- The glyph cache unlinked its oldest glyph from the wrong end of its recently-used list, so
  evicting it once the cache was full left the freed glyph listed as the oldest.
- `<Video resizeMode="contain">` left its letterbox bars undrawn, so layers under the element (a
  page's backdrop) showed through them on screen. The presenter now paints the bars black. `shot:`
  screenshots already composited them black, which hid it.

## Unreleased — video upscalers

- `<Video upscale>` doubles a picture shown bigger than its source with a network for animation
  before it is scaled to its box: `'artcnn'` (ArtCNN C4F16, the luma) or `'anime4k-s'`, `-m`, `-l`,
  `-vl`, `-ul` (Anime4K Upscale CNN x2). Their mpv user shaders are embedded unchanged and run as
  GL compute passes, split over two display frames; needs compute shaders (the PS5).
- 10-bit pictures from the PS5 decoder are read as low-aligned samples: HEVC Main 10
  showed green.

## Unreleased — less CPU per frame

- The presenter keeps the framebuffer in a GPU texture: moved rects are blitted there, damaged
  rows are uploaded in merged bands through small buffer textures, and one draw composites the
  layers and the framebuffer on screen. On the PS5 the render thread's present went from 3.3 to
  0.9 ms of CPU per frame and the process from 0.90 to 0.75 cores on a tour of a media browser
  app, at 59 fps. Desktop snapshots are unchanged; PS5 readbacks match the software
  screenshots within 1/255.
- Hosts neither draw nor swap a frame that changed nothing, and sleep to the next vertical sync.
- Patch Embedded React (`patches/embeddedReact-slice-by-area.patch`) so a repaint forks across
  workers once per commit, in bands of about equal damaged area (at least 128 Ki pixels each),
  instead of once per damage rect across every worker, and wakes only the workers with a band:
  the same tour went from 0.75 to 0.66 cores with as many slow frames.
- Patch Embedded React (`patches/embeddedReact-layer-radius.patch`) so a rounded `<Image layer>`
  at full opacity is drawn by the host too, except a square of its radius at each rounded corner,
  and an image scrolled out of view no longer takes a layer slot from one in view. Making the
  cards of a media browser app layers saved no CPU on the PS5: their repaints are mostly other
  content drawn over and under the image.
- The frame-time log reports `cpu=` cores and the render thread's CPU ms per frame
  (docs/ANIMATION.md).

## Unreleased — cheaper mounts

- `motion` elements run two effects each instead of six and add a context provider only
  when they pass new variant labels down. Their animations now start in a microtask after the
  commit, still before the frame paints, instead of in a passive effect each. Mounting a
  `motion.View` costs about a fifth less JavaScript.
- Patch Embedded React's QuickJS bridge (`patches/embeddedReact-host-props-cost.patch`) so a host
  element copies only the props it was given and a plain style object is not re-flattened.
- The frame-time log splits `present` into `upload` and `draw` and reports the kilobytes uploaded
  per frame (docs/ANIMATION.md).
## Unreleased — render thread freed during downloads, RAR sets checked before decoding

- `Archives.inspect` reads a RAR's first file header, then walks the next ones for about 100 ms
  (plus the header under way), instead of up to 4096 of them. Each header sits after the previous
  file's data, so on a large volume each is a disk read of its own: on a tester's console, inspecting
  a game archive while it downloaded at ~105 MB/s held the render thread for over 40 s. A header the
  walk misses is still refused before anything is extracted: by the preflight, or in a set extracted
  while it downloads (also checked with `inspect`), by the RAR worker.
- `FileSystem.removeAsync(path)` removes a file, or a directory and everything in it, on a worker
  thread and returns a promise: a path already gone resolves, a failure rejects with the path and the
  system error. On a tester's console, `fs.remove` of a large download held the screen for 5 s.
- rar-extract reads the end block of a set's last volume and the header of its first before decoding,
  headers decrypted with the set's password. A whole last volume that says more follow (or, in RAR5, has
  no end) fails at once with `Incomplete RAR archive or missing volume.`, a first one that is not the first with
  `Missing first RAR volume.`, both without the volume suffix. A set lacking its last volume decoded
  every other one first: hours on the console. While a set downloads, its first volume is checked at
  once and its last as soon as it arrives. Headers that cannot be read (no password, a wrong one)
  leave the reason to the extraction, as before. A last volume cut short (a download stopped early) fails
  as before, now always named: `... Volume 4 of 4 looks incomplete.`

## Unreleased — extracted file permissions

- Archives extracted in the app (ZIP, 7z, TAR, and RAR when rar-extract cannot start) write folders
  0777 and files 0666, and every extraction root is 0777, whatever the app's umask. They were 0700
  and 0600: a game extracted that way and installed by ShadowMount froze the console at launch until
  its tree was set to 0777 by hand. rar-extract already wrote its files open.

## Unreleased — verified sandbox roots

- After filesystem elevation, find /app0, /download0 and /temp0 from a descriptor opened on each
  before the root change (the helper replaces only the root and jail), checked by device and inode,
  else by that identity among the title's /mnt/sandbox/<TITLE>_NNN folders, instead of assuming
  _000. A console with a ShadowMount image install found no app files at _000: no locale files,
  runtime fonts or payloads. Without an identity the app root is the newest candidate holding
  eboot.bin, ShadowMount's /system_ex/app/<TITLE> included; each rejected candidate is logged.
- app.log keeps the lines logged before it opens, so it shows how filesystem access chose its roots.

## Unreleased — download tail splitting

- Once every range of a download has a connection, idle connections split the range with the most
  bytes left and fetch its second half, down to 1 MiB parts. Files with fewer ranges than allowed
  connections (under 1 GiB at 16 MiB ranges) now use every connection, and a slow connection or the
  last ranges no longer hold the end of a download: a 432 MiB file from a 1.4 MB/s-per-connection
  origin went from 14.3 s to 8.4 s on a localhost benchmark. The stats line counts `splits`.
- An origin's connection window grows while nine-tenths of it is busy, not only when it is full: a
  console download held 25 of 27 connections for most of a 1.27 GB file and never grew.

## Unreleased — RAR extraction threads

- rar-extract decodes with 6 threads when no download runs and 4 while one does (or while the set
  itself still downloads), instead of 4 always; it never takes more than the cores but one. Its
  `throughput` trace line adds the threads, cores, process CPU time, write and fsync time and the
  decoder's waits, which the worker now reports on a `t` line.

## Unreleased — downloads across rest mode

- A download whose connections die while the title is suspended (rest mode, or another app in
  front) retries the ranges they carried without counting them as a busy server's refusals: they
  no longer halve the origin's connection window, which then only grew back one connection a
  second for the rest of the job, nor spend the attempts that fail a download. Connection failures
  in the minute after the suspension, while the network comes back, are treated the same way.

## Unreleased — multi-core rendering

- Keep translated framebuffer copies out from under translucent ancestors, use
  clipped coverage for image crossfades, retain images by the displayed scroll
  position, advance screen switches when an outgoing screen is removed, and
  clamp screenshot sampling taps independently at image edges.

- Render each commit's repaint in horizontal slices across up to eight render
  workers, one per available CPU (docs/ARCHITECTURE.md). On a PS5 at 3840×2160
  a scripted tour of a private app spent 2.7 s over the 16.7 ms frame budget,
  against 9.3 s single-core (docs/HARDWARE.md).
- Present the framebuffer through as many buffer-texture slices as the render
  size needs (eight at 2160p), so changed rows avoid `glTexSubImage2D` at 4K.
- Log the worker count at launch and `parallel=` per stats window; set
  `PS5_REACT_RENDER_WORKERS` (desktop) or `dev/render-workers.txt` (PS5 test
  deploy) to pick the count.
- `npm test` now also renders the self-test single-core and fails unless the
  parallel snapshots are byte-identical.
- Force the opacity strip height (128 rows) and transform buffer size (768 px)
  in `native/ps5/CMakeLists.txt`: they were taken from a build directory's
  first configure, and per-worker strips at 768 rows shrank the PS5 heap to
  192 MiB.
- Two Embedded React patches, maintained here and not proposed upstream, render
  vector paths from workers under a lock and look up a worker's context once
  per call.
- Keep the source of a scaling or rotating view across frames, shared by every
  worker (`ERUI_XFORM_CACHE_SLOTS`, two on the PS5), so a focus scale no longer
  re-renders the card's subtree each frame.
- Both hosts defer the paint of commits made during input and JavaScript to the
  frame's own commit, so a region that React and an animation change in the same
  frame is painted once. Layout and `onLayout` still run at each React commit.
  The two changes cut a PS5 tour's time over budget from 1.4 s to 0.66 s
  (docs/HARDWARE.md).
- Raise the PS5 node pool (`ERUI_MAX_NODES`) and bridge handles from 2048 to
  4096, so an app can keep a screen mounted while hidden. The heap still lands
  at 256 MiB, and the per-commit pool walks stay at 0.1–0.3 ms.
- Add `ReleaseImages`: the remote images under it stop holding their cache
  entries while `when` is true, except those on screen at that moment, and are
  taken again without re-rendering when it turns false (docs/IMAGES.md).
- Remote images decode on four threads within the same 40 MB decode-memory
  bound, so a screen of cached images appears 3–4 times sooner on the desktop
  preview. Decode errors no longer include stb_image's reason.
- Deliver finished image loads under a per-frame budget of about 4 ms of
  `<Image>` re-renders, at least one a frame: dozens finishing together on a
  page mount re-rendered in one frame, 50–70 ms of React work on the PS5
  (docs/IMAGES.md).
- Fix scaled images and gradients wider than `ERUI_MAX_IMG_ROW_PIXELS` (2560 on
  the PS5) being cut off at that width: a full-width 4K cover image lost its
  right third. Rows are now rendered in chunks, and a gradient's colours no
  longer shift by one step with the clip window. Drawing the whole image makes
  full-screen crossfades at 3840×2160 cost about 30 ms of raster per frame.
- Add `<Image layer>`: when the image qualifies (opaque, untinted, square,
  `cover` or `stretch`, no scale or rotation, and for a translucent one an opaque
  layer directly beneath), both hosts draw it as a GPU texture under the
  framebuffer, and fading it repaints nothing (docs/IMAGES.md). An Embedded React
  patch, maintained here and not proposed upstream, adds the layer list and a
  backend clear, and makes the software backend's blends keep destination alpha,
  bit-identical over opaque pixels. Set `PS5_REACT_LAYERS=0` (desktop) or
  `dev/layers.txt` to 0 (PS5 test deploy) to rasterize every image. On the desktop
  preview, single-core, the frames of a 4K crossfade went from about 130 ms of
  raster each to none; the two that add and drop an image still repaint what is
  drawn over it (about 45 ms there).
- Add `Screens`, `Screen` and `useIsScreenActive`: a leave-then-enter page
  switcher that keeps every page it has shown mounted, hidden, inert and without
  image cache entries, and can preload pages not shown yet (docs/NAVIGATION.md,
  "Tabs that keep their pages").
- A variant label change re-renders only the motion elements that use labels.
  Every motion element under a labelled parent re-rendered before: about 157 of
  them per tab switch in a PS5 app, which took a page switch from 203 ms to 69 ms.
- Move a full-screen opaque page that only an animated translate moves by
  copying its pixels, repainting only what the move uncovers (docs/ANIMATION.md,
  "Page transitions"). An Embedded React patch, maintained here and not proposed
  upstream. A details sheet sliding in at 3840×2160 had every frame at about
  20 ms with 10–12 ms of raster; now every frame of the slide fits 16.7 ms.
- Fix nodes that a translate moved wholly off the screen in one frame (a top bar
  scrolled away) repainting their old footprint on every later commit; with a
  focus ring animating, that was 1.4 million pixels a frame. An Embedded React
  patch, maintained here and not proposed upstream.
- `"refreshRate": 120` requests 120 Hz output and sets the `param.json` bits the
  console requires; a display without 120 Hz stays at 60, and the log reports the
  accepted mode after the first frame. The PS5 host counts vblanks at that mode
  and carries the engine clock's sub-millisecond remainder, and focus scrolling
  shows the positions between its 60 Hz steps, so motion keeps its speed.
- Idle garbage collections wait for a still screen (three frames that repainted
  under a fiftieth of it) until three quarters of their room is garbage, and the
  room is at least 8 MiB (docs/ARCHITECTURE.md). On a PS5 burst of detail pages
  and grid scrolling, the previous policy collected automatically inside a
  full-screen frame in both runs (51–58 ms); this one in neither.
- A PS5 test deploy can report every slow frame with a limit in
  `dev/slow-frame-lines.txt`, instead of the first eight per window.
- A JavaScript sampling profiler: `dev/profile.txt` on a PS5 test deploy (the
  interval in microseconds) or `PS5_REACT_PROFILE=<file>` for the preview writes
  folded stacks of where JavaScript time went (docs/ANIMATION.md, "Profiling
  JavaScript"). A QuickJS patch, maintained here and not proposed upstream, lets
  the interrupt handler sample the stack.
- Per-frame callbacks run in one React batch, through an Embedded React patch
  that exports `unstable_batchedUpdates`: each image delivered and each
  VirtualList step rendered on its own before.
- VirtualList spreads a mount across frames while focus is outside it: rows on
  screen fill a row a frame instead of all at once. A PS5 search keystroke that
  remounts a results grid went from a 44 ms frame to 26 ms (docs/LISTS.md).

## Unreleased — browser capture

- Add ABI v7 `BrowserCapture.capture`, a bounded, read-only Vikingfile URL
  matcher running through a loader payload, with cancellation and desktop failure.
  Adapted from Orbit Store 1.0.1; firmware execution still needs hardware validation.

## Unreleased — package installation

- Add `Packages.install` (ABI v5 additive `packages.install/cancel/poll`): a
  `.pkg` installs through the console's install service from a loader payload,
  with the install stage and bytes reported once a second (docs/NATIVE-API.md).
- Resolve image hosts a blocking DNS refuses over DoH, and name each image
  origin's last failure in the stats line.
- Also reroute an image host over DoH when the DNS points it at another server
  (a TLS handshake for the wrong certificate, or an empty reply), and fall back
  from 1.1.1.1 to 8.8.8.8 when the network blocks the first.
- Pin a DoH-resolved image host to the address its first load connected to,
  instead of a DoH query per image: a fresh install's covers appear at once.
- Elevate under ShadowMountPlus 1.7beta4, which mounts /data into the sandbox:
  the elevation client (filesystemHelperClient 335d8c4) no longer mistakes
  that mount for console access, which left the app sandboxed with no image
  cache and froze it in fs.mounts.

## Unreleased — international text

- Add the `latin-ext`, `cyrillic` and `european` baked glyph sets, so runtime
  text in Spanish, French, German, Portuguese, Indonesian, Russian and the other
  European languages renders without listing each letter (docs/TEXT.md).
- Draw Chinese and Japanese text: app.json `textFonts` packages subset Noto Sans
  SC (GB 2312) and JP (JIS X 0208) fonts, which HarfBuzz shapes and rasterizes
  on demand into a 4 MiB glyph cache, loading each font only when text needs
  it. CJK text breaks between characters with basic kinsoku rules.
  `Fonts.setLanguage` (ABI v6) picks Japanese or Chinese Han forms; it defaults
  to the system language.
- Shape Hindi (Devanagari), Bengali, Arabic and Urdu with HarfBuzz and order
  right-to-left text with the Unicode bidi algorithm (SheenBidi 3.0.0); add
  `textFonts` `devanagari`, `bengali` and `arabic`. The inherited `direction`
  style lays rows out right to left, Text takes `writingDirection`, and
  `textAlign` gains `start` (now the default) and `end`, which `text-start` and
  `text-end` compile to.
- Hindi, Bengali, Arabic and Urdu text breaks at spaces: it broke between any
  two letters, like CJK, so a line could end mid-word (`गे|म`). A word wider
  than its line breaks between grapheme clusters and never inside a conjunct,
  and a truncated line keeps whole clusters. `tools/test_text.py` checks the
  layouts of Overdrive's notes in each script against text-lab's fonts.
- Text, TextInput and nested-Text span strings are clipped at their 255- and
  63-byte limits on a character boundary (`er_utf8_clip`): a span could end in
  half a UTF-8 sequence, and a clipped string in a mark without its letter.

## Unreleased — native archive extraction

- Skip optional RAR5 quick-open (`QO`) service indexes and read original headers.
  3D MiniGolf's index carried a different password check, causing a false incorrect
  password error after its files. Every file password, output CRC and header CRC
  remains enforced; incomplete index data still fails. Full-archive streaming on
  macOS verified 128 files (1,331,695,832 decoded bytes), and a worker reproduction
  using the original index extracted the eboot successfully. The corrected build
  still needs PS5 hardware validation.
- Accept an optional archive password, including ordered volumes. Stream-decrypt
  RAR5 AES-256 headers and file data before libarchive decodes them, retaining CRC
  verification, memory limits, safe staging and cancellation. ZIP uses libarchive
  passphrases; RAR5 files without CRC32, keyed RAR5 checksums and encrypted older RAR/7z remain unsupported.
- Verify password-protected RAR5/ZIP extraction, incorrect passwords and encrypted
  RAR5 volumes; a local test extracted the actual 3D MiniGolf eboot with its source
  CRC preserved. Hardware execution is not established by those tests.
- Add cancellable `Archives.extract` with streaming ordered-volume extraction,
  bounded output, safe paths, atomic staging and SHA-256 completion recovery.
- Reuse native task polling and integrity hashing for HTTP and archive workers.
- Link pinned PacBrew archive/compression ports into native PS5 titles; add
  `tools/build_ps5.py --compile-only` for package-free linker validation.

## Unreleased — video

- Add `<Video>` (native ABI v10, docs/VIDEO.md): files and http(s) streams, demuxed by FFmpeg 7.1.5
  (LGPL-3.0-or-later, pinned and built static for both hosts by `tools/ffmpeg.py`), decoded on the
  PS5 by `libSceVideodec2` for H.264, HEVC Main/Main 10 and VP9 up to 3840×2160 and by FFmpeg for
  the rest up to 1080p. The picture is a layer the presenter draws (YUV to RGB, HDR tone-mapped to
  SDR); the audio plays through the sound mixer and is the clock; seeking, pause, volume, looping
  and audio track selection; an audio delay for TVs that show the picture late; text subtitles from
  the file or from separate files, given to the app as text to draw (`onSubtitle`). A stream that
  breaks off is opened again where it stopped once the network is back. Apps opt in with `"video": true`, which also raises the PS5 title's
  flexible memory to 1 GiB and keeps 448 MiB of it outside the heap for the decoders.
- `apps/video-lab`: plays the files in its `media/` folder and URLs, with the player's measurements
  on screen and an unattended playlist mode for console runs.

## Unreleased

- Add `LocalNetwork.broadcast({port, message})` (native ABI v9): a UDP broadcast on the local
  network whose replies come back with their sender's address, for service discovery such as
  Jellyfin's `who is JellyfinServer?` on port 7359 (docs/NATIVE-API.md).

- `VirtualList` takes a `ref` whose `focusIndex(index)` scrolls to and focuses any item, including
  rows that are not mounted yet (docs/LISTS.md). The jump scrolls at once, and focus recovery waits
  for it instead of moving focus out of the list when the focused row unmounts.
- Add `Controller.setTriggerResistance(trigger, strength, from)` (native ABI v8): DualSense
  adaptive trigger resistance from a point of the travel on, in eight strengths, through
  `scePadSetTriggerEffect` (`patches/platform-trigger-effect.patch`). The triggers are released when
  the app quits. The desktop preview logs the request.
- Text with a `lineHeight` taller than its font's is centred in the line, with half the extra space
  above it, as in CSS and React Native. It used to sit at the top: an 18 px label in a 27 px line
  (`text-md`) sat 2.5 px above an icon centred beside it. Text with a `lineHeight` set moves down by
  half the difference.
- Downloads treat a busy server as busy, not as a damaged file. archive.org's storage node answered
  HTTP 500 to some of 16 or 64 concurrent ranges, which failed the whole task as "server changed the
  resource"; now HTTP 5xx/429/408 and broken connections retry the range up to eight times (0.5 to
  30 s apart with jitter, Retry-After honored up to a minute), a 200 that ignores `Range` or a wrong
  span retries three times, and only validators that differ on the probed URL fail as changed. A
  pinned redirect target is resolved again after a range's second 5xx and the new one pinned.
- `adaptive` is now a per-origin AIMD window: it starts at 8, grows by half each second while
  healthy, halves on 5xx/429/408 or a broken connection and then grows by one a second. BATTLESHIP
  (1.25 GB) from archive.org completes in 99 s at 64 connections and 111 s at 16 (both failed
  before; 8 fixed took 246 s). Each failed range logs its status, headers and final URL.
- Remote images load lazily: an element's image reaches the network after 120 ms mounted, and no
  request starts while a ScrollView moves or for 150 ms after (new internal `image.defer`). Holding
  Down through Overdrive's grid for 3 s fetched 45 covers instead of 140 and decoded 69 instead of 167;
  cached art still draws at once.
- Image requests retry connection failures, timeouts and 429/502/503/504 four times, 0.5 to 4 s apart
  (was twice, 0.5 and 1 s), use at most 8 keep-alive connections per origin, and cache hits no longer
  wait for a free connection.
- The decoded image cache holds 64 MiB and 256 images (was 24 MiB, 128); the PS5 host keeps 64 MiB
  with a 256 MiB heap, 40 MiB from 192 MiB and 24 MiB below.
- The PS5 memory log adds `[PS5-REACT] images:` counters (cache, disk and network loads, decode and
  time-to-pixels averages, cancellations, retries, failures, busiest origins); the desktop preview
  prints it too.
- Download checkpoints and completion receipts no longer include URLs: a signed link that expired
  can be resolved again and the partial resumes, as long as the size, hash and validator match.
  Servers without a strong ETag download in parallel ranges and resume too: `Last-Modified` guards
  the ranges, and before a resume without a strong ETag the last 64 KiB kept is re-read from the
  server and compared. HTTP 401/403 on a range now reports "provider denied the file" instead of a
  changed resource.
- `recoverCompleted` no longer reads the whole file to hash it when the request has no `sha256`,
  neither after the download nor when recovering it: the receipt's root, inode, size and request
  identity name the file. A requested hash is still verified both times.
- Add `Archives.inspect(sources)`: the kind of file the leading bytes show (RAR, 7z, ZIP, TAR and
  compressed TAR, PKG, exFAT/UFS2/PFS images) and, for RAR and xz/zstd, a decoder-memory refusal
  from the headers read so far, also on a partial download. `DownloadFormats.detected` routes a
  file by that kind; `tar.bz2`, `tar.xz` and `tar.zst` are archive formats.
- Add `FileSystem.removeTree(path)`: removes a directory with its contents without following
  symbolic links, so an app can delete a finished download's whole folder.
- Up to 128 `<Svg>` nodes can be mounted at once, from 64 (288 KB more .bss). Overdrive with two dozen
  favorites mounted more than 64 icons and its legend glyphs drew nothing.
- The idle collector keeps QuickJS's GC threshold at most 28 MiB, an eighth below the 32 MiB JS heap
  limit. QuickJS sets the threshold to 1.5 times what survived a collection and fails an allocation
  past the limit without collecting, so an app with over 21 MiB live (Overdrive's catalog) threw
  "out of memory" during a burst of input and its React tree stopped responding.
- Remote images on screen load newest first, ahead of every prefetch. An image counted as on screen
  once stayed so while a prefetch held it, so a held key queued hundreds of covers ahead of those
  shown; after 150 rows scrolled, on-screen covers waited 24 s (now 0.15 s on an M4). Images take
  32 connections instead of 12. `image.release(id, prefetch)` names the reference it drops.
- Add `Image.warm(uris)`: fills the disk cache in the background on up to four connections while
  no image waits, skipping cached URLs and files over 512 KiB, without decoding. The disk cache
  grows from 64 to 256 MiB.

- `Downloads.enqueue` takes `mirrors`: other URLs serving the same file. Verified ones share the
  ranges with the primary, and one that fails is dropped; servers that limit each host serve more
  together.

- Add `Image.getColor(uri)`: the art's most prominent vivid colour, computed on the
  decode worker, for accents or the controller light bar.

- Fix a PS5 crash when a download finished: titles have no `link()`, whose import
  bound to null. PS5 publication now always reserves the final name and renames.

- Allow up to 64 download connections (was 16) and a 16 MiB transfer buffer of 128 KiB blocks (was 8 MiB),
  written by two writers that join contiguous blocks into writes of up to 2 MiB:
  origins that throttle each connection, such as archive.org at about 1.4 MB/s,
  scale with connection count.

- PS5 notifications use libkernel's `sceKernelSendNotificationRequest` instead of a
  dlopen'd `sceNotificationSend`.

- Download ranges reuse the probe's final URL instead of repeating the redirect
  for every range, and fall back to the original URL if that target returns a
  client error. Adaptive concurrency starts at up to 8 connections and grows by
  2 per step. Resume checkpoints, which fsync the partial file, run on their own
  thread so a slow sync no longer stalls block writes and pauses every transfer.

- Verify PS5 data and temporary roots with exclusive write/read/remove probes
  after filesystem elevation. Readable but unwritable sandbox mounts now fall
  back to the title-owned `/data/ps5-react/<TITLE_ID>` directory, with explicit
  diagnostics if directory creation or the fallback proof fails.

- Expose effective HTTP URLs and allowlisted lowercase transfer headers; add
  `followRedirects: false` and opt-in `rejectHtml` download protection on both
  hosts. Cookies/authentication response headers stay private. Local transport
  tests cover redirect isolation and HTML rejection; PS5 validation is pending.
- Package explicit `resources` from app.json for on-demand data loading without
  embedding large catalogs in the JavaScript heap. Resource paths reject
  traversal, symlinks and collisions with package infrastructure.

- Refresh the README with an original project logo, complete first-app example,
  application configuration, Tailwind themes, focus/list navigation, animation,
  native API examples and troubleshooting. Document external-app editor setup
  and the font-size configuration needed for automatic baking.

- Add the `borderGradient` View style (`{type: 'conic', width, angle, stops}`)
  and the animatable `borderGradientAngle`: a conic gradient seen only through
  the rounded border ring, the classic rotating-gradient border. Turning it
  runs on the native driver and repaints only the border bands. Engine patch.
  See docs/ANIMATION.md.

- Add the `borderSweepColor`, `borderSweepWidth`, `borderSweepLength` and
  `borderSweepPhase` View styles: a light running around the rounded border
  like the PS5 focus ring, bright at its head and fading behind it. The phase
  animates on the native driver and repaints only the border bands. Engine
  patch. See docs/ANIMATION.md.

- Stop a growing list from repainting the whole screen while it scrolls: a
  container that paints nothing and only moved or resized (a `VirtualList`
  filling rows below the screen) damaged its whole box, the full viewport, on
  every frame, so the scroll copy saved nothing. Engine patch.

- Let focus scrolling catch up with a held key: once the target is more than a
  third of the viewport ahead, the speed cap rises with the distance, so tall
  rows no longer leave the screen a page behind focus (and a `VirtualList`
  mounting every row in between).

- Fix black rows in a `VirtualList` while a held key scrolls it: rows still on
  screen behind the scroll target were unmounted when tall rows let the target
  run ahead of the scroll, and a filling row could stop at its first card. The
  window now keeps every row between the scroll position and its target.

- Wrap bold text that is slightly wider than its box: lines broke at the
  regular glyph width, so a bold title a few pixels too wide drew as one line
  cut at the edge instead of continuing on its second line. Engine patch.

- Clip an `Image` to its `borderRadius`: covers drew square corners whatever
  `rounded-*` said. The bitmap now follows the same anti-aliased rounded shape
  as a background; square images draw as before. Fixed by an engine patch.

- Make a remote `<Image>` lighter: one component with one state object, one
  hook to re-render with and one effect, stable layout and load callbacks, and
  the host element rendered directly unless the image is focusable. Mounting
  and loading one takes about a quarter less JavaScript heap.

- Collect JavaScript garbage in idle frames: hosts count the QuickJS heap and
  run its collector half a second after the last input once a third of the
  room before its threshold is garbage, so a collection (40–70 ms on the PS5)
  lands in a pause rather than mid-scroll; the threshold is never raised. Each
  collection is logged as `gc: idle` or `gc: automatic`. `VirtualList` fill
  steps re-render the filling row alone and keep its existing cards, cutting
  the garbage a scroll through a grid leaves by about a third, and focusable elements
  use one effect fewer per render.

- Size a `Text` by the lines it actually wraps into: an auto-height text was one
  line tall (cutting wrapped text to its first line) or exactly `numberOfLines`
  lines whether or not it needed them. It now wraps at the width it gets, at
  most `numberOfLines`, also as a `flex-1` child of a row, which grows to hold
  it. Layouts that relied on `line-clamp-N` reserving N lines need a height.
  Fixed by an engine patch.

- Fix pieces of a sliding element left on screen, such as a header's section
  pill sliding while the screen under it changes: when an opaque element
  covered a repaint elsewhere, a translated element inside a clipping
  container recorded its untranslated position, so its next move erased the
  wrong area. Fixed by an engine patch.

- Add `Sound` (native ABI v5): import a 16-bit PCM WAV and the build bakes it
  into the app; `Sound.play(name, {volume, pan})` posts it to the
  ps5-homebrew-ui mixer, which renders on an audio thread (PS5: sceAudioOut;
  desktop: SDL), one voice per sound so a held D-pad does not stack ticks.
  `Sound.setVolume` sets the master volume. Add `useNavigationEvents`, which
  reports each focus move, blocked direction, press, back and button action
  with whether something handled it; `FocusManager.move` and `press` now
  return those outcomes. The starter and `npm run create` apps play a set
  derived from Google's Material Design sound resources (CC BY 4.0, prepared
  by `tools/ui_sounds.mjs`; attribution in `licenses/material-sounds-NOTICE.txt`)
  through `sounds.js`. Not yet validated on hardware. See docs/NATIVE-API.md.

- Add `Power.keepAwake(enabled)` (native API ABI v4) to keep the console out
  of rest mode during long downloads: the PS5 host ticks the system power
  timer every 30 s while it is on, the desktop preview toggles the screen
  saver. Not yet validated on hardware. See docs/NATIVE-API.md.

- Fix a translated element leaving its children behind: a `y` or `x`
  translate without scale or rotation moved only the element's own paint, so a
  header slid past the top edge stayed frozen on screen as its items, and a
  partial lift left a ghost strip. An engine patch moves the subtree and
  repaints the area it leaves. Sliding a bar off screen no longer needs a fade.

- Entering a `ScrollView` from outside it with the D-pad reaches only elements
  it shows at least in part: Right from the last header item no longer jumps
  to a card scrolled out of a rail. Moves inside a scroll view are unchanged.

- Add `scrollAnchor` on `View` and `Pressable`: a vertical `ScrollView` aligns
  the top of the focused element's nearest anchor (a section with its title,
  the hero) past the margin instead of revealing only the element, falling back
  to minimal movement when that would hide it. Add `ScrollView`
  `onScrollTarget({x, y})`, called with each new focus-scroll target. See
  docs/NAVIGATION.md.

- Deliver L1, R1, L2, R2, Triangle and Square as the `l1`, `r1`, `l2`, `r2`,
  `triangle` and `square` actions (host input protocol v3, versioned apart from the native API ABI): to `useController`, to
  the new `FocusScope.onAction` handler (innermost first, until one returns
  `true`), and to input scripts. Desktop: Q, E, Z, C, T, F and the
  controller's shoulders, triggers, Y and X. See docs/NAVIGATION.md.

- Add `VirtualList` for long lists and grids inside a `ScrollView`: it mounts
  the rows on screen, around focus and a little ahead of the scroll, filling
  rows ahead an item per frame, with spacers for the rest, `onEndReached` for
  incremental loading and optional row recycling. Lists taller than the engine's
  16-bit layout range re-centre the rows the content represents without moving
  anything on screen. `ScrollView` frames gain change listeners and `shift`.
  See [Long lists](docs/LISTS.md).

- Add the `shot:NAME` script step: test deploys save the frame on screen as
  `dev/NAME.bmp` (preview: the sandbox's `temp0/`), and `tools/ps5_shots.py`
  fetches them through PS5Upload as PNG. See docs/ANIMATION.md.

- Load `<Image source={{uri}}>` from http(s) URLs: native fetch and stb_image
  decode on two workers, resampled to the drawn size (cover/contain/stretch,
  never enlarged) as premultiplied ARGB, a 32 MiB LRU decoded cache, an 8 MiB
  encoded cache shared across sizes, cancellation on unmount and
  `Image.prefetch`. Engine patches add image unloading and size a flow child's
  main axis from a definite cross size and `aspectRatio`. See docs/IMAGES.md.

- Add opt-in receipt-backed recovery of published downloads after app interruption.
  Verify the full SHA-256 and original request/storage/file identity without
  contacting the provider; preserve unowned or damaged existing destinations.
  Expose filesystem device/inode IDs as lossless strings for app storage guards.

- Add split-manifest downloads with source-relative HTTP ranges and direct
  output-offset writes, SHA-1 piece and SHA-256 file verification in one read,
  exact expected sizes, storage-root identity guards, and exclusive publication.
  Export `DownloadFormats` for image, package, archive and binary destinations.
  Package installation and archive extraction remain external operations.

- Add native `Http.request` and `Downloads.enqueue` with validated parallel
  ranges, bounded 8 MiB file buffers, an independent disk writer, cancellation,
  durable range checkpoints and optional SHA-256 verification. PS5 networking
  is opt-in with pinned PacBrew ports and native-title compatibility; hardware
  operation and throughput remain unverified. Add localhost native and JS
  lifecycle coverage to `npm test`.

- Focus scrolling steps once per presented frame, through a new host frame
  callback (`globalThis.__ps5ReactFrame`), in whole pixels: it speeds up over
  four frames, cruises at 40 logical px per frame and brakes to the target.
  It used to step from a 16 ms timer with an exponential ease: on the PS5,
  frames with no timer tick presented no motion (about 45 per 330 scrolling
  frames in five Overdrive runs) and every scroll ended in a crawl of 1-3 px
  steps (about 110 frames). Now there are none of either, and a held key
  scrolls at a constant 60 px per frame.
- The PS5 frame log's engine split (`ERUI_PERF_STATS`) reads the time-stamp
  counter (`sceKernelReadTsc`, about 11 ns) instead of `clock_gettime` (about
  0.88 µs). The engine reads that clock around every blit and bridge call, so a
  full-screen frame paid 10-15 ms for its own statistics: opening an Overdrive
  game page went from a 51 ms to a 36 ms frame and going back from 39 to 20 ms.
  Raster figures logged before this change include that overhead.
- On AVX2 targets (the PS5) the software backend blends eight pixels per step,
  bit-identical to the scalar loops.
- When the surface matches the render size, the presenter keeps the frame in
  two buffer textures (`texelFetch`) and uploads changed rows with
  `glBufferSubData`. On the PS5 that costs about 0.46 ms for 1920×540 rows
  against 14.9 ms through `glTexSubImage2D`; opening an Overdrive game page went
  from an 80 ms to a 53 ms frame, and the gallery's 28 ms image-change frame
  fits in 16.7 ms. Scroll moves need no GPU copy there. Other sizes keep the
  scaled texture.
- A horizontal ScrollView beside a transparent container, such as a section
  header whose box overlaps the rail through a negative margin, scrolls by
  copy again instead of repainting its whole viewport each frame. On the PS5
  the Overdrive genre rail went from 23 ms frames (about 43 fps) for the whole
  scroll to 60 fps.
- The PS5 host writes klog lines from a writer thread. A synchronous
  `sceKernelDebugOutText` on the render thread took 0.1-1 ms per line and
  stalled a frame by about 9 ms one to two times a minute (once by 1.45 s).

- `--app-dir <path>` previews, watches, and builds an app outside `apps/`;
  `create --dir <parent>` scaffolds one. Build receipts record app sources as
  `app/<path>` instead of `apps/<name>/<path>`.

- Build the optional filesystem helper with the app payload SDK v0.42 instead
  of the upstream builder's v0.40, which lacks firmware 13.60 initialization.
  Preserve the full 32-byte credential attributes required by the new SDK API.
  The previous helper SIGILL/EOF is documented; the user confirmed the replacement
  filesystem integration on firmware 13.60 with kstuff and ShadowMount.

- Initialize libSceNet and allocate a network pool before the optional Lapy
  helper request. Added stage-specific native transport errors after hardware
  logs showed the previous request failed with status 9 before elevation.
- Optional `filesystemAccess: "console"` packages the pinned upstream Lapy
  exact-title helper and requests filesystem access once before starting React.
  System Explorer enables it. Root aliases are preserved after successful
  elevation. A resident Lapy service or local ELF loader on port 9021 is required;
  the exact tested application/helper hashes are recorded in hardware evidence.
- PS5 storage queries use the native-title `_fstatfs` export, following the
  ProsperoStore reference, with bounded discovery of accessible mount records.
  Removed direct syscalls after hardware logs confirmed a fatal
  `SYSTEM_ILLEGAL_FUNCTION_CALL`. The replacement was user-confirmed on firmware 13.60.
- PS5 directory listing validates record lengths and filename boundaries before
  invoking callbacks; malformed buffers return an I/O error.
- System Explorer queries storage on directory navigation or explicit Refresh,
  rather than on every React render. Desktop tests cover native storage bindings
  and error propagation.

- Build-time `className` styling: a subset of Tailwind CSS v3 utilities compiles
  to literal style objects on any JSX element, scaled to the render width.
- State variants (`focused:`, `selected:`, `disabled:`, `active:`, `checked:`,
  `pressed:`) driven by props of the same name; `hover:`, `focus:`, and
  `focus-visible:` are aliases of `focused:`.
- Pinned dependencies can carry reviewed patches from `patches/`. Embedded React
  is patched so auto-height `flex-wrap` rows grow to hold every wrapped line.
- `tw` tagged templates exported from `@ps5-react/core`.
- Optional per-app `tailwind.config.js` for `baseWidth` and theme overrides,
  including font files that are baked automatically.
- Unsupported classes and runtime-computed class names fail the build with a
  source location.
- The starter uses `className`; its snapshots match the explicit-style version.
- React Native-style native modules in `@ps5-react/core`: `Platform`,
  `DeviceInfo`, `FileSystem`, `Notifications`, `Users`, `Controller` with the
  `useGamepad` hook, `Linking`, and `BackHandler`, implemented by both hosts through the
  `__ps5ReactNative` contract. The desktop preview uses a per-app sandbox. The
  PS5 implementation is not yet hardware-validated. See `docs/NATIVE-API.md`.
- `apps/system-explorer` (`PPSA99056`) demonstrates every native module.
- Motion-style animation in `@ps5-react/core`: `motion.*` components,
  `AnimatePresence`, variants with stagger, and `transitions` presets, driven by
  the engine without per-frame JavaScript. `Animated`, `useAnimatedValue`,
  `Easing`, `LayoutAnimation`, and `Pressable` are re-exported. See
  `docs/ANIMATION.md` for the API, performance rules, and design guidelines.
- Tailwind animation classes (`animate-in`, `fade-in`, `slide-in-from-*`,
  `zoom-in`, `animate-out`, `duration-*`, `delay-*`, `ease-*`, `transition`,
  `animate-spin`/`pulse`/`bounce`/`ping`) compile to motion props at build time.
- Both hosts log a frame-time summary every two seconds (`[PS5-REACT] frame:
  fps=… total avg=… p95=… max=…` with input, update, present, and swap phases);
  on the PS5 it goes to the kernel log.
- `apps/motion-lab` (`PPSA99057`) demonstrates staggered entrances, focus lift
  with a gliding highlight, page transitions, Tailwind animation classes, a
  toast, and idle motion.
- Spatial D-pad navigation (`docs/NAVIGATION.md`): `View`, `Image`, and
  `Pressable` take `focusable`, `onPress`, `onFocus`/`onBlur`, `autoFocus`,
  `focusKey`, and `nextFocus*`; `FocusScope` (with `trap`, `wrap`,
  `restoreFocus`, `onBack`), `useFocusable`, `useFocus`, `useIsFocused`,
  `BackHandler.addEventListener`, and a `ScrollView` that follows focus. Hosts
  send `up`/`down`/`left`/`right`; `useController` still receives
  `previous`/`next` after them.
- The starter, the `npm run create` template, `apps/tailwind-gallery`,
  `apps/system-explorer`, and `apps/motion-lab` navigate with focusable elements
  and scopes instead of manual focus indices. The starter's snapshots are
  unchanged.
- `Svg`, `Path`, `Circle`, `Rect`, `Line`, and `G` are re-exported from
  `@ps5-react/core`.
- The engine profile scales images bilinearly, across the full 2560-pixel
  render width, registers up to 256 images, and holds 64 `<Svg>` nodes with 32
  cached (about 2.9 MB more static memory). The starter's snapshots are
  unchanged.
- `ScrollView` scrolls its focused descendant into view with the engine's
  native scroll offset (Embedded React is patched with
  `NativeUI.scrollTo`) instead of translating a content wrapper, so layout
  props stay on the ScrollView and nested rails scroll innermost first.
- `FocusScope` takes `inert`: its subtree leaves D-pad navigation, autoFocus,
  and focus restoration, and focus leaves it when it becomes inert. Use it for
  mounted but hidden screens. When no scope has a candidate, focus stays put.
- The engine profile raises the node pool and bridge handles to 2048, so two
  full screens fit during a transition; the bridge warns once when node
  creation fails instead of dropping nodes silently.
- Views take a `backgroundGradient` style (CSS linear and radial gradients,
  up to four stops), and Tailwind compiles `bg-gradient-to-*`, `from-*`,
  `via-*`, and `to-*` with stop positions to it. The engine profile enables
  `ERUI_GRADIENT` (about 23 KB more static memory). The starter's snapshots are
  unchanged.
- The frame-time summary adds the engine's own split (`js` with dispatch,
  React render, and marshal; `layout`; `raster` with pre-pass, render, and
  blit) and the repainted and written pixels per frame. Frames over 33 ms print
  a `slow frame:` line with that split and the repaint bounds. The engine
  profile enables `ERUI_PERF_STATS` for this; no overlay is drawn.
- The desktop preview replays `PS5_REACT_INPUT_SCRIPT` (for example
  `wait:3000,right*3,confirm,wait:2000,back,quit`) through the normal input
  path for reproducible profiling; `PS5_REACT_SLOW_FRAME_MS` sets the
  slow-frame threshold. See `docs/ANIMATION.md`. The PS5 host reads the same
  script from `/app0/dev/input-script.txt` when a test deploy adds that file,
  and live commands from `/app0/dev/commands.txt` while it runs.
- Embedded React is patched so a repaint over an image converts and scales only
  the repainted part instead of the whole image, bilinear scaling uses integer
  weights, and a scale animation resting at 1 no longer renders its subtree
  through the transform buffer. The starter's snapshots are unchanged.
- Controller actions reach JavaScript inside React's batch, from the frame's
  microtask drain: a handler that sets several pieces of state renders and
  commits once, and its render counts as `react` in the frame log.
- Scrolling moves the pixels already painted: Embedded React is patched so a
  ScrollView whose offset changes moves its viewport through a new backend
  `move_rect` and repaints only the exposed strip, falling back to a full
  viewport repaint when anything but a solid background shares those pixels.
  Both hosts replay the move on the GPU texture instead of uploading the
  viewport again.

## 0.1.0 — 2026-10-05

Initial experimental source release.

- React/JSX runtime backed by QuickJS and Embedded React software rendering.
- Shared OpenGL framebuffer presenter and independent PS5 application host.
- Native macOS preview with rebuild/restart on save.
- Controller hook, counter starter, app manifests, and app scaffolding.
- Pinned dependency bootstrap, folder/ZIP builds, integrity checks, and receipts.

The baseline proof of concept was user-tested on PS5 firmware 13.60. The
reorganized framework starter is not yet independently hardware-tested.
