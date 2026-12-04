# Reopening a browser verification

Closing the PS5 browser page does not necessarily terminate its network process
or the queue's armed browser capture. Previously, `openBrowser` returned for any
existing capture, so another explicit verification click did nothing until the
capture ended or the queue entry was removed.

An explicit click while `captureState` is `capturing` now opens the source page
again through the existing Linking API. It preserves the queue entry, capture
task, fingerprint baseline and single-capture limit. It does not launch another
payload or restart a transfer. Browser-launch failures are reported without
discarding the session, allowing another attempt.

Clicks during preparation wait for the existing armed-before-open path. Validation
and user file confirmation continue undisturbed. The same queue implementation
handles local app actions and browser companion commands through the service.

Regression coverage includes VikingFile and AkiraBox reopening, continuation to
download, repeated preparation clicks, reopen failures, validation/confirmation
and exclusion of concurrent captures for another game. These are host tests;
console validation requires a new application/service build containing the fix.
