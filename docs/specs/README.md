# Feature specs

One file per feature, written before its code and kept true afterwards. A behavior change updates the
spec in the same commit, with a line under Changes.

- One observable behavior per requirement: `WHEN` / `WHILE` / `IF … THEN` … `THE queue SHALL` …
- Each has a short id that is never reused. A removed requirement stays, struck through, with the date
  and the reason.
- `Tests:` under a requirement names the tests that cover it, as `file › title`, or says why none does.
- The spec names its tests. Code, tests and commits do not mention the ids.
