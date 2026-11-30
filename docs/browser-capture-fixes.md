# Browser capture fixes

## Provider follow-up (2026-11-30; source changes only)

The official Orbit Store 1.9.7 source bundle was downloaded and its published
SHA256 verified. AkiraBox's ready-link handling in `backend/browser_match.c`
is adapted into the native matcher and JavaScript validation: only the query's
HTML separators are decoded once, signed path/percent escapes remain exact,
double escapes are rejected, and expired links are ignored. The upstream
eight-second retry cooldown is bounded to two retries for transient gateway
responses in Overdrive's queue. Existing read budgets and process restrictions
remain unchanged. Provenance is in the payload's README.

FileKeeper and DataNodes now try HTTP resolution before browser capture.
The resolver reads the public page first, submits its published download form
with hidden fields and a file-code cookie, and respects the countdown. Both
providers redirect `/<code>` to `/download`; the public `file_code` selector
must accompany that redirected GET as well as the POST. FileKeeper's real
JavaScript button reads `data-code`, `data-rand`, `data-referer`, `data-method`,
`data-has-password` and `data-has-captcha` from `#download-countdown`; those
attributes are parsed without executing scripts. Placeholder `href="#"` links
are ignored, and script templates mentioning a CAPTCHA are not mistaken for
an actual challenge. The POST uses the displayed page as Referer. It accepts
published redirects, named download anchors and JSON URLs. FileKeeper retains its
query-parameter/POST fallback when JavaScript assembles the button. Each form is
submitted once, with at most four page stages and five file redirects. Tokens
are not sent to another form origin. The resulting file must have a positive
binary Content-Length, or prove an exact one-byte Content-Range if HEAD fails.
The original page Referer is preserved in the subsequent download.

Challenge pages, unavailable files, unsupported flows and failed file probes are
not treated as downloads. A human check falls back to system-browser capture;
404/410 reports an unavailable source. There is no guarantee that either host
will always be free of browser checks. Public API documentation alone does not
establish that a particular free-download route is accessible without one.

The initial HTTP probes returned 404 after following redirects without keeping
the public file-code selector. This did not establish that the files were
removed. Subsequent tests in the user's Opera confirmed that both supplied
log URLs open successfully and reach `/download`.

Live HTTP validation of the application resolver on FileKeeper's
`p31ctom5t2sj` succeeds: GET 302, redirected GET 200, five-second wait, POST 302
to `edge01.fetchio.cc`, HEAD 200, then a separate one-byte GET returning 206 with
`Content-Range: bytes 0-0/109639038719` and exactly one byte of binary data.
No full archive was downloaded. No browser cookies or profile data were read.

DataNodes' `o3x2bk3sppht` opens successfully in Opera. After Continue, its free
download page mounts an actual `.cf-turnstile` widget and loads
`https://challenges.cloudflare.com/turnstile/v0/api.js`. Its free flow therefore
does require Cloudflare verification. A browser-free download for this file has
not been established; the existing manual check and capture remain necessary.

Automated fixtures cover
forms, countdowns, nonces, JSON/redirect responses, HEAD refusal, invalid ranges,
expiry, cooldown and cancellation. No application build or PS5 execution was
performed for this follow-up.

Validation: 35 provider/queue regression tests and the native matcher/scanner
fixtures pass. The broader state/runtime run passed 248 tests and skipped one;
its catalog facet file initially needed a PNG asset loader under plain Node.
Rerunning that file with a temporary asset stand-in passed all eight checks.
The stand-in is test-only and is not part of application source.

The shared native API now accepts the same maximum of nine rejected links as
the queue and payload. Previously its six-link limit could terminate a resumed
capture after several refused candidates. A DataNodes queue regression checks
that another provider's link and an HTML response are scanned past, and only
the validated file is downloaded with its source Referer. No PS5 capture success
is claimed without execution of the exact rebuilt artifact.
The actual shared QuickJS API is covered by `test_browser_capture_api.py` in the
framework test command: zero, six, seven and nine rejected links are accepted;
ten links, non-HTTPS URLs and newline injection are rejected. The exact staged
JavaScript source also passes 47 provider, queue and native-wrapper checks.

Sources:
- https://github.com/saawant12/orbit-store-ps5/releases/tag/v1.9.7
- https://filekeeper.net/pages/docs

## Earlier capture investigation

The supplied app.log (sessions through 2026-11-29) contains AkiraBox landing-page
matches ending in `/file` that exceed the 8 KiB probe limit. Named archive links
are also captured: some validate, while others are refused without response
details in that build. DataNodes attempts are logged as cancelled; separate
captures fail to read the browser memory map. The cancellation message alone
does not establish a payload crash.

- Keep AkiraBox landing pages out of native and JavaScript file matching, and
  route them directly to browser verification rather than a binary range probe.
- Preserve the source page Referer during validation and the subsequent download.
- Accept chunked 206 replies without Content-Length only when Content-Range is
  exactly `bytes 0-0/<positive total>` and the body contains exactly one byte.
  Invalid ranges and text responses remain refused. Probe rejection logs include
  status, content type, sizes and a reason, without signed URLs.
- Treat fetchio as a shared gateway rather than assigning it only to FileKeeper;
  keep rejecting links belonging to other known providers. Recognize DataNodes'
  `.co` domain and numeric single-digit fetchio edge servers as well.
- Retry metadata sizing/copy races at most four times within the same 4 MiB
  ceiling. Retain process identity checks and existing memory/read restrictions.
- User cancellation logs no longer claim that the payload stopped answering.

Live page checks on 2026-11-29 confirm that AkiraBox's current frontend requires
browser verification. The DataNodes 404 observations from those earlier probes
were not conclusive: see the redirect/file-code correction above. No catalog
URLs or passwords were changed.

Regression tests cover JavaScript routing/probes and the native matcher, scanner
and bounded metadata retry logic. These checks do not establish PS5 execution or
prove that every captured AkiraBox link now validates; retest the affected source
on the rebuilt artifact and inspect the new probe diagnostics if it is refused.
