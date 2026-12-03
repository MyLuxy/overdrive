# Native PS5 package downloads

Overdrive can hand a direct PS4/PS5 PKG or FPKG to AppInst, letting the system
download and install it. RAR/7z/ZIP sources must first be extracted; folder and
FFPFSC/exFAT images use their existing paths.

For public links, the queue probes the package header and resolves redirects
before submission. Signed S3/R2 GET links prefer the independent package helper:
it answers the system downloader's HEAD itself, then fetches the signed GET.
Cookie/header-protected links always use a proxy. Archive.org cookies are obtained
from the account session before probing and forwarded to Archive.org nodes.
Other credentials are stripped on cross-origin redirects. Custom origin headers
disable automatic redirects in the proxy, avoiding credential forwarding to an
unexpected host.

The independent helper keeps its origin headers in memory and can serve the
system downloader after Overdrive closes. If it cannot start, the app proxy is
used and the existing stay-open message applies. Reopening Overdrive obtains
current account headers again; changed origin credentials replace the fetcher
while retaining the served token. An older helper rejects the header-aware
`add2` command, and an older app host rejects header forwarding rather than
silently sending an unauthenticated request.

Both shared read-ahead and pass-through check the origin's exact Content-Range,
total size, response length and encoding. Repeated reads count toward transport
throughput but not toward unique coverage; they cannot falsely complete the
transfer. AppInst handoff requires transferred bytes, successful native completion
or an explicit native registration, rather than an unconfirmed installing state.
Registration is acceptance by the system, not proof of completed installation.

These are independent HTTP/proxy corrections. Symbol names in a locally extracted
Pegasus DL+ 2.0.5 image confirmed its AppInst helper, package proxy, shared range
cache and cookie replacement paths; no decompiled implementation was copied.

## Validation

- `node --test app/state/download-queue-streaming.test.mjs app/state/pkg-helper.test.mjs`
- `node --test ps5-react/runtime/js/native-pkg-proxy.test.mjs`
- `python3 ps5-react/tools/test_pkg_proxy.py` (C++20, libcurl, OpenSSL and pkg-config)

The native HTTP test uses controlled local origins and checks authenticated
requests, synthetic HEAD, read-ahead, wide pass-through ranges, incorrect ranges,
duplicate reads, refreshed cookies and header/redirect rejection. It does not
demonstrate installation or background lifetime on a PS5.

Expired provider URLs still require a fresh resolution or browser capture; the
helper cannot perform a CAPTCHA. Host range support, package validity, free space,
the payload loader and the console's install service remain prerequisites.
