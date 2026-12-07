# Move PS4 packages to a USB root (#99)

In Files, focus a PS4 PKG and press Triangle, select a connected USB drive,
then choose Move. The file appears directly under `/mnt/usbN/`, where PS4Mount
can find it. This action does not mount, install or uninstall a game.

The picker accepts unknown-platform PKG filenames, but the service checks the
actual PS4 package header before moving anything. Known PS5 files are not offered.
Root-level USB packages are now visible in Files with a USB-root label.

Same-volume moves rename the file. Cross-volume moves use the existing native
file proxy and asynchronous downloader, with one connection and a private staging
file. They require room for the package plus 1 MiB. The existing download speed
limit also applies to this local copy. The service keeps running if the user
leaves Files; progress is restored when Files is reopened.

Before publishing, the service checks the completed file size, source identity,
USB identity, queue ownership and destination name again. An existing destination
is refused. The original is removed only after publishing the completed copy.
If removing it fails, both files are kept and the UI says that the file was copied.
Completed queue history is removed when the original has successfully moved.

Cancel stops the native transfer before removing its staging files. After an
interrupted copy, a journal binds cleanup to a marker on the original USB drive;
cleanup never deletes the original package or the published destination. Reconnect
that USB before trying another move if recovery cannot find it. A console shutdown
during the final rename/removal can leave both copies; inspect both drives.

Commands are restricted to the local TV/service mailbox and are not exposed to
paired web clients. No additional native filesystem API is introduced.

## Archived console reference scenarios

The 1.1.5 testing reminders are closed following the user's overall positive
feedback on build `48b0a432518f+af542275d497`. These scenarios remain as reference,
not outstanding tests.

- Download a PS4 PKG to internal storage, move it to USB, and verify its name,
  byte count and hash on a PC. Verify that PS4Mount detects the package.
- Move a PKG from that USB's downloads folder to its root with insufficient space
  for a second copy: the same-volume rename should still work.
- Repeat with an extracted PS4 PKG and with two connected USB drives.
- Reject a PS5 package and an unrelated renamed `.pkg` without changing either.
- Test an existing destination, insufficient space, read-only media and unplugged
  storage. The original must remain intact on a failed or cancelled copy.
- Cancel a large copy. Reopen Files while copying and after completion. Confirm
  progress, final root listing and completed queue history on the console and Link.
- Restart the service during a staged copy, reconnect the original USB, and retry.
  Confirm that recovery removes only the recorded staging files.
- Navigate the dialog with the controller, use Back/Cancel, and verify focus
  restoration, Triangle hints, multiple-drive selection and long filenames.
- Check compact labels in German and an RTL language. Recheck ordinary file
  installation/deletion, normal downloads, Link and idle power handling.

Automated tests use injected filesystem/transport fixtures. They do not replace
testing real USB I/O, PS4Mount compatibility or controller rendering on a PS5.
