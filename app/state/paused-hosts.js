// Shared provider availability for release lists, recommendations and Browse filters.
// Source records, resolver code and capture support remain intact when a provider is paused.

import { sourceKind, webURL } from './download-sources.js';
import { vikingLinkPage } from './viking-capture.js';

  // Set either value to true and rebuild to restore that provider.
  // These switches apply even when the general browser-host pause is disabled.
  const PROVIDER_ENABLED = { filekeeper: true, datanodes: true };
  function providerKey(value) {
    const name = String(value || "").trim().toLowerCase().replace(/^www\./, "");
    if (/^(?:filekeeper(?:\.net)?|filek)$/.test(name) || name.endsWith(".filekeeper.net")) return "filekeeper";
    if (/^datanodes(?:\.(?:to|co))?$/.test(name) || /\.datanodes\.(?:to|co)$/.test(name)) return "datanodes";
    return name;
  }
  function providerPaused(release) {
    const names = [release.provider, release.flow];
    for (const url of [release.browserUrl, release.url, release.manifestUrl]) {
      if (!url) continue;
      try {
        const host = webURL(url).host;
        names.push(host);
        if (host.replace(/^www\./, "") === "link-vault.org")
          names.push(url.split("#")[1] || (release.label || "").split(" - ").pop());
      } catch {}
    }
    return names.some(name => String(name || "").split('+').some(value => PROVIDER_ENABLED[providerKey(value)] === false));
  }

  var PAUSE_BROWSER_HOSTS = true;
  // Taken out of the pause one at a time, as each is tested (2026-10-16: DataNodes and FileKeeper,
  // then Buzzheavier and AkiraBox). FileKeeper's own pages need no browser since: download-sources.js resolves
  // them. DataVaults went back: its file is the answer to the captcha form's own post, with no
  // link of its own to capture, and its ads keep the console's browser from the captcha. Buzzheavier
  // went back too: its capture works, but its ads made it too much on the console (2026-10-17).
  // Buzzheavier is back since 1.2.1: the built-in browser keeps its page on the site (browser-popups.js,
  // stayOn). DataVaults was tried again then too: its server answers "Wrong IP" to the captured link.
  // Rootz gives its link to the app, with no page at all.
  var TESTING = ["datanodes.to", "datanodes.co", "akirabox.com", "akirabox.to", "buzzheavier.com", "rootz.so"];
  // The same hosts behind a LinkVault vault, named by the mirror the link picks (#DataNodes), or by
  // the label's suffix when the link names none ("Fpkg - DataNodes"; FileKeeper's reads "Filek").
  var TESTING_MIRRORS = ["DataNodes", "FileKeeper", "Filek", "AkiraBox"];
  function testing(release) {
    try {
      const url = release.browserUrl || release.url;
      const host = webURL(url).host.replace(/^www\./, "");
      if (host === "link-vault.org") return TESTING_MIRRORS.includes(url.split("#")[1] || (release.label || "").split(" - ").pop());
      return TESTING.some((domain) => host === domain || host.endsWith(`.${domain}`));
    } catch {
      return false;
    }
  }
  // Off for good, not a test: MediaFire removed most of the catalog's files in October 2026 (22 of 25 PS4
  // links checked answered 404, whole PS5 sets went with them) and answers a busy address with HTTP 429.
  // Its sources leave every game as a paused host's do, and a game with no other host leaves the catalog.
  // Archive.org followed on 2026-12-31: of the 383 links not marked dead yet, 344 answered 403 or 404.
  // Both are the catalog's alone: a link the user adds in Downloads never passes here.
  var DISABLED_FILTERS = /* @__PURE__ */ new Set(["mediafire", "archive.org"]);
  function disabled(release) {
    try {
      return /(?:^|\.)(?:mediafire\.com|archive\.org)$/i.test(webURL(release.browserUrl || release.url).host);
    } catch {
      return /^(?:mediafire|archive\.org)$/i.test(release.provider || "");
    }
  }
  // The catalog's own host keys (game.providers) whose every source needs the browser.
  var PAUSED_FILTERS = /* @__PURE__ */ new Set([
    "1fichier", "datavaults", "gofile", "rapidgator", "filecrypt",
    "ranoz", "transfer", "mega", "urlvanish", "fileditchfiles", "tinyurl", "fuckingfast",
    "1024terabox"
  ]);
  function pausedSource(release) {
    if (providerPaused(release)) return true;
    if (disabled(release)) return true;
    if (!PAUSE_BROWSER_HOSTS) return false;
    let kind;
    try {
      kind = sourceKind(release);
    } catch {
      return false;
    }
    if (kind === "vikingfile" || vikingLinkPage(release) || /archive\.org$/i.test(release.provider || "") || testing(release)) return false;
    return kind === "browser" || kind === "datanodes" || kind === "buzzheavier";
  }
  var pausedFilter = (host) => PROVIDER_ENABLED[providerKey(host)] === false || DISABLED_FILTERS.has(host) || PAUSE_BROWSER_HOSTS && PAUSED_FILTERS.has(host);

export { PROVIDER_ENABLED, pausedFilter, pausedSource };
