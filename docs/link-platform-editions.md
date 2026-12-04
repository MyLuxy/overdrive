# Link platform editions

Link displays the combined platform badge for games with PS4 and PS5 editions.
For these games, users must explicitly choose a version before choosing a source.
Sources retain the real edition ID; overlapping release IDs cannot select another
platform. Changing versions clears the previous source immediately, and late
responses cannot replace the selected version's sources.

New console services expose edition descriptors and source ownership. Enqueue
checks the selected platform, source metadata, and the original listing family.
These service checks require the next console build.

For existing console builds, the website uses a small index generated from the
catalogue's curated work groups. It loads the chosen edition through the existing
catalog.game command and verifies its returned ID and platform before enabling
download. Unavailable or mismatched editions show an error instead of falling
back to another version. No source URLs are included in this index.

Regenerate the website index after catalogue updates with:
`node scripts/update-game-editions.mjs /path/to/Overdrive/repo`

Validation: full app/runtime/remote suite 423 passed, two optional integrations
skipped; website suite 47 passed; VPS focused suite 36 passed. The version picker
was checked at desktop and mobile widths in Chromium and WebKit. A real console
download of each edition remains on the next-build manual checklist.
