Faster background downloads and improved PKG installation.

- Restored: **download parallelism**, including background transfers
- Fixed: cancelling downloads during extraction and PKG installs from extended storage
- Improved: TorBox downloads, service updates and installed-game detection

### Added

- Move downloaded PS4 PKGs to the root of a selected USB drive directly from **Files**, with progress, cancellation and storage checks. Resolves [#99](https://github.com/MyLuxy/overdrive/issues/99).
- Installed-game indicators on cover cards and Discover lists, with the installed version shown on the game page.
- Version checks prevent downloading the same or an older installed release, allow newer updates and ask for confirmation on the console when the version is unknown.

### Fixed

- Cancelling during extraction now removes the downloaded archive and incomplete output, then clears the queue entry instead of failing with “A final file exists.” Pausing still preserves files, and failed cleanup can be retried. Resolves [#139](https://github.com/MyLuxy/overdrive/issues/139).
- Fixed the parallel-connection regression affecting background download speeds: removed the blanket four-connection ceiling and restored the native maximum of 64, while retaining provider-specific limits.
- Fixed PKG installation from extended storage through local file serving, avoiding the previous `0x80B2150F` refusal.
- Download refusals now display their actual reason instead of a generic service error.
- Existing completed files are detected before downloading to avoid duplicate jobs and overwriting files.
- The game-page “Download complete” toast no longer repeats when reopening an already completed download.
- Corrected back-link labels for games opened from Favorites, Files and Settings.

### Improvements

- Improved TorBox transfers with larger download ranges, resume handling and clearer fallback notices when a host or file cannot be handled through TorBox.
- Older background services can be replaced without rebooting the console. Active downloads are paused safely and retain their progress; installations in progress are protected.
- Improved service responsiveness during disk checkpoints and added periodic transfer diagnostics.
- Improved installed-game detection across internal and extended storage.
- Improved macOS development and EXFAT packaging tools.

Thanks to **@kaiserbh** for the community contributions included in this release.

**New to Overdrive?** Download `Overdrive.exfat` below and follow the [install guide](https://overdriveps5.dev/guide).
