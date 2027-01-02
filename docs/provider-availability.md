# Provider availability

`app/state/paused-hosts.js` is the central availability setting. DataNodes is
temporarily disabled; FileKeeper is back on since 2026-12-25:

```js
const PROVIDER_ENABLED = { filekeeper: true, datanodes: false };
```

Set either value to `true` and rebuild to restore that provider. Source records,
URLs, archive passwords, direct resolvers and browser capture implementations
remain in the repository. These switches override the general browser-host
testing setting; they cover provider names, domains, subdomains and LinkVault
mirror labels.

The existing release cache excludes paused providers before a game exposes its
sources, including files received through catalog updates. Browse excludes their
provider filters. Recommendations and source pickers also apply the same policy
when handed an unfiltered release list. Recommendations return no selection if
every source is paused. AkiraBox joins VikingFile in the verified-host tier;
other existing priorities (full games, availability, CDN and Archive.org) stay.

Archive.org is off since 2026-12-31 (`DISABLED_FILTERS`, with MediaFire): 344 of the 383 links not marked
dead yet answered 403 or 404. Its records stay in `app/data`; games with no other host leave the lists.
Links a user adds in Downloads, Archive.org's included, never pass through this setting.

FileKeeper never opens a browser: when its form gives no file the download fails with a message to choose
another source (`neverBrowser` in `app/state/download-sources.js`).

No catalog records are deleted or replaced with invented mirror URLs. An edition
without another enabled source has none to recommend; existing catalog rules
hide editions/titles without enabled hosts where appropriate.

Catalog audit on 2026-11-30: 4,437 game/edition records checked, with 3,592 raw
FileKeeper/DataNodes source records preserved. Of the previous recommendations,
1,082 change: 638 to VikingFile, 434 to AkiraBox, and 10 to Archive.org. Those ten
Archive.org records have a stored HTTP 401 refusal and require the user's
Archive.org account before they become available. Another 33 editions have no
enabled alternative. These are registered-source checks, not fresh link probes.

Validation covers source/filter exclusion, original release indices, fallback
recommendations, and re-enabling both providers with their passwords intact.
No application build was performed for this change.
