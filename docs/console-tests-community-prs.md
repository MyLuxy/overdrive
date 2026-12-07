# Console checks after integrating KaiserBh's PRs

Status: pending real-console validation of the integrated build. PRs #123,
#127 and #131 are excluded. The existing private 1.1.5 throughput build does
not contain these merged PRs; use a later build made from this integration.

The user reports that downloads in the existing 1.1.5 build without the reduced
background budgets appear to work correctly. This is preliminary feedback, not
a measured benchmark or confirmation that the old console-wide outage is fixed.

## Throughput and TorBox (#158)

The integration retains the tested 1.1.5 budget: a 64-handle native pool,
requested 2 MiB receive windows, the existing provider-specific connection caps,
32 proxy clients and eight PKG read-ahead workers. It does not restore the PR's
four/eight-connection background restriction or its 1 MiB receive window.

- [ ] Compare the same game, provider, destination and connection with the current
  1.1.5 test. Check both direct hosts and debrid routes when accounts are available.
- [ ] Download several GiB through TorBox. Confirm that new transfers use larger
  ranges and do not enter repeated five-minute HTTP 429 stalls.
- [ ] Pause/resume a new TorBox download and resume an older partial download.
  Progress must persist without checkpoint mismatch, truncation or a restart.
- [ ] Repeat with a multipart source and with a non-TorBox source.
- [ ] Close the TV app, play a game and control the queue through Link. Check
  throughput, progress and console networking over a sustained transfer.
- [ ] Check service.log for speed, connection and retry samples about every
  30 seconds. Save service.log and pkg-helper.log if a transfer stalls.

## Replace an older service without rebooting (#170)

Use the older service left running by the existing build before opening the
updated app. No manual payload kill is required for this test.

- [ ] With an idle older service, open the updated app. It must replace the
  service without asking for a console restart. Reopen Link and check pairing.
- [ ] Repeat with a downloading job and queued jobs. The jobs must be paused
  safely, a single resume notification shown, and their progress retained.
- [ ] Resume after replacement and verify the download continues correctly.
- [ ] If an installation is actually in progress, replacement must wait/refuse
  safely; the installed game and installer must not be interrupted.
- [ ] Exercise an awaiting-browser job and, when practical, an extraction. Check
  that no job disappears and no repeated service launches or notifications occur.

## Extended-storage PKG installation (#160)

- [ ] Install a downloaded PKG from /mnt/ext* through the loopback link. Test PS4
  and PS5 packages when available; the old 0x80B2150F refusal must not recur.
- [ ] Confirm the installed game is available and the source PKG stays available
  until the system has fetched all of it. With automatic cleanup off, keep the PKG.
- [ ] With automatic package cleanup on, verify cleanup occurs only after the
  complete file has been fetched, without breaking the installation.
- [ ] Pause/cancel while the system is fetching the package. The source PKG must
  remain recoverable and the queue must allow an appropriate retry/install action.
- [ ] If a transfer is left paused in the system queue past the serving timeout,
  confirm the source PKG is retained rather than falsely considered transferred.
- [ ] Install a package from /data and /mnt/usb too; their existing path must work.

## Service responsiveness during disk checkpoints (#163)

- [ ] During a large extended-storage download, keep Link open and navigate the
  TV app. A slow checkpoint must not freeze service heartbeats or trigger
  "The service did not become ready" / repeated owner.already_running launches.
- [ ] Let the transfer finish, then inspect/extract/install it normally. Header
  checks must still identify the real format correctly.

## Completion notification (#164)

- [ ] Open a game with an already completed download, leave and reopen it, and
  switch to another completed source. No new completion toast should appear.
- [ ] Finish a download while its game page is open. Show the completion toast
  and button pulse once, without affecting the normal download notification.

## Refusals and existing files (#165, #166)

- [ ] With the service enabled, enter an invalid manual file URL. The console
  must show the deliberate refusal rather than a generic service failure.
- [ ] Try a release whose completed PKG/image already exists on the target drive,
  including a source originally identified as binary. Refuse before downloading
  and name the existing file. Preserve the file and leave no duplicate queue job.
- [ ] Verify ordinary partial-file resume still works and another version or
  source with a different destination is not rejected incorrectly.
- [ ] Where naturally available, check insufficient space, a filename collision
  and an already-open browser verification. Avoid filling a drive for this test.

## TorBox host limits and fallback notices (#167)

- [ ] With TorBox configured, try a link below its host limit and one above it.
  Only the oversized/unsupported route should fall back to the original host.
- [ ] The fallback notice must appear once for the job, including when the host
  immediately asks for browser verification. Complete the capture and download.
- [ ] Test an unavailable/failing TorBox route when practical; the original host
  must remain usable. Other locales currently fall back to English for new notices.

## Back-link labels (#168)

- [ ] Open a game from Favorites, Files and Settings/notifications where possible.
  The back label must name the correct section and the controller must return there.
- [ ] Check Italian, German and an RTL locale: no raw game.back.* keys or new
  navigation/focus regressions.

## Installed games, versions and Discover lists (#169, #171)

- [ ] Check installed badges on cover cards and the Installed suffix in Popular,
  New releases and Top rated. Check internal and extended storage.
- [ ] Check PS4/PS5 editions and alternate title IDs/regions where available;
  installing one must not falsely identify another title ID as installed.
- [ ] Open an installed game. The installed version must be shown. As designed
  by these PRs, the same/older release is refused even for a download-only copy;
  check that this product behavior is acceptable before release.
- [ ] Choose a newer version: allow it to queue as an update.
- [ ] Choose a missing/ambiguous version: Cancel must do nothing; Download anyway
  on the console must require the confirmation and then start the intended source.
- [ ] Check the same situations from Link. Its current UI has no installed-version
  confirmation dialog: an unknown-version release may be refused there. Record
  whether a follow-up Link confirmation flow is needed before public release.
- [ ] Install another game and revisit Discover/Files. Installed markers and file
  counts should refresh; existing completed jobs must not produce repeated toasts.
- [ ] Homebrew downloads must keep working, without catalog version refusals.
- [ ] Check the installed-version dialog's controller focus, Back/Cancel and text
  fit in Italian, German and an RTL language.

## Existing regression checks to retain

- [ ] Open VikingFile/AkiraBox verification, exit without capturing, then reopen
  verification for that same queued job without removing and adding it again.
- [ ] Remove a completed entry in Link. It must disappear on the console and other
  paired browsers too, preserve files, and allow re-queueing unless a new installed
  version/file-exists refusal intentionally applies.
- [ ] Check edition selection, manual file links, changing source before capture,
  pairing/reconnection and the Discover Link banner's controller navigation.

## Development-only Mac checks (#154, #159)

These are not PS5 tests and do not require a Mac from a console tester.

- [ ] On Apple Silicon, run doctor and build/start the native preview using the
  intended Homebrew/MacPorts installation and a consistent SDK.
- [ ] Build an EXFAT on macOS, with and without the service flag. Check source
  files, image capacity and removal of AppleDouble ._* files; launch on PS5.
- [ ] If available, repeat the tool-path check on Intel/MacPorts to exclude a
  regression in the previously supported development configuration.

For reports, include the exact build identity, firmware, loader, provider, format,
destination, whether a game was running, and relevant app/service/helper logs.
