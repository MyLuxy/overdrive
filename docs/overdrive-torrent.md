# Overdrive Torrent lab

This development branch builds Overdrive Torrent v1.1.1 (`PPSA99070`) without
replacing the original Torrent (`PPSA99069`), Overdrive, or Overdrive FK.
Use `build_ps5.py --app-dir ../app` from `ps5-react/`
with the normal LLVM 18 setup. Do not use `--with-service`: the title already
links its own BitTorrent library. The title receipt identifies the packaged
libraries and remains `hardware_tested: false` until this exact build is run.

## What to test on PS5

1. Install the new image alongside the other variants using the existing
   homebrew image workflow. Check the tile name and title ID first.
2. Open **Torrents**. Enter a plain game name with no platform suffix. Apibay
   coverage is limited; an empty result is not a download failure. Unlabeled,
   legacy PlayStation and explicit PC results are not shown.
3. Select a search result, or use **Enter magnet** with a controlled,
   authorized BitTorrent v1 fixture. Check the file paths and sizes.
   **Close** discards the preview without starting a transfer. **Download**
   explicitly confirms the entire torrent and then opens the queue.
   If no peer supplies the metadata, the preview times out without downloading.
4. Pause partway through. Close Overdrive, open it again, and find the same
   paused job. Resume it and compare the downloaded file's checksum to the
   original fixture.

Transfers stay inside `/data/ps5-react/PPSA99070/torrents/files/<info-hash>`.
The lab does not install or unpack completed files, control console power, or
offer background downloads after the title has closed. The queue holds up to
16 jobs and runs one download at a time. Previewing a torrent does not put it
in the download queue. This shows file names and sizes, not the contents or
validity of individual archives or packages.
Standard BitTorrent data connections can upload verified pieces to peers while
a torrent runs. No web management port or external engine is needed.

## Host verification

`ps5-react/tools/tests/torrent_engine_client.cpp` drives the production worker
without QuickJS. Link it against the same pinned libtransmission build for the
host. Run `tools/tests/torrent_transfer.py <driver> <transmission-daemon>`
inside an isolated Linux network namespace with the loopback interface up
and the seeder at `192.0.2.1/32`. Add `192.0.2.2/32` to loopback and set
`ip route replace local 192.0.2.1 dev lo src 192.0.2.2 table local` inside that
namespace so the peers use distinct addresses. The seeder is for the test only.
The test checks preview cancellation, file names and sizes, zero payload
before approval, duplicate add, the single download slot, persisted pause,
TCP fallback with a TCP-only seeder, peer transfer, and the final SHA-256.
Host tests cannot establish PS5 runtime or firmware support.
