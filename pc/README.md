# Overdrive PC

Search for games, download them to shared storage, and send completed downloads to the games console through the upload service. Only download games you are authorized to use.

## Run with Docker

From the repository root, copy `.env.example` to `.env`, optionally fill in the TorBox key and games console address, and ensure `/workspace` is writable with enough space for the downloads. Run `docker compose up --build -d`, then open `http://localhost:8080` (or the port you configured). Keep these services on a trusted network: the web interface does not require authentication. Settings and job history persist in a Docker volume. Saved settings override environment defaults.

## Download routes

The app downloads recognized game files and archives directly, including Archive.org downloads and GitHub release assets. Other catalog links use TorBox only when a key is configured, the host is supported, and the known file size is within the host limit. Magnet downloads require a TorBox key. TorBox fetches the largest file in the result. Finished downloads are grouped by game ID or torrent title in `/workspace/Overdrive`.

If a source returns a web page instead of a file, open **Verify in browser**, complete verification, and click **Continue — start download**. If the page blocks embedding, use **Open source page**. The app checks the URL again from the server; browser cookies are not forwarded, so sources that require those cookies may remain blocked.

## Send to the games console

Enter the games console address in Settings, or use Discover and save the result. On a completed download, click **Send to games console**. The app waits for the upload service to copy the file, then queues installation and follows its status. The browser can be closed while the job runs.

## Run locally

Use Node 24. Run `node --test pc/test/*.test.mjs` from the repository root. To start without Docker, run `PORT=8080 DATA_DIR=./local-data DOWNLOAD_DIR=./downloads node pc/server.mjs`. The catalog is read from `app/data` unless `CATALOG_DIR` is set. For transfers, the upload service must be reachable and able to read downloads at the same paths used by this app.
