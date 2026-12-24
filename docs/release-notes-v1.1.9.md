Download fixes and a bigger catalog.

- Attempted fix: downloads stopping (error 416)
- New: 180 more games in the catalog
- Attempted fix: "Permission denied" errors

## Downloads

- **Error 416:** a download no longer stops when a server wrongly refuses one part of the file. It retries that part and keeps going.
- **"Permission denied":** the downloads and homebrew folders are now opened to both the app and the background service.

Neither fix is confirmed yet on the consoles and hosts where the error was seen. Please report whether it works for you.

## Catalog

- 180 more games, and new sources for games already listed.

## Other

- The log now says why a VikingFile link is rejected, which helps with bug reports.

**New to Overdrive?** Download `Overdrive.exfat` below and follow the [install guide](https://overdriveps5.dev/guide).
