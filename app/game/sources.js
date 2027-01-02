// ../pub-game-store/native/game/sources.js
// reconstructed from the esbuild bundle in eboot.bin

import { t } from '../i18n/core.js';
import { archiveAccount } from '../state/archive-account.js';
import { sourceKind } from '../state/download-sources.js';
import { pausedSource } from '../state/paused-hosts.js';
import { isPackage } from '../state/firmware.js';
import { isDlc, isPatchOnly } from '../state/release-sets.js';
import { formatBytes } from '../state/size.js';

  var KIND = {
    ffpfsc: "sources.kind.image",
    ffpfs: "sources.kind.image",
    ffpkg: "sources.kind.image",
    exfat: "sources.kind.image",
    pkg: "sources.kind.package",
    fpkg: "sources.kind.package",
    "archive-set": "sources.kind.archive"
  };
  function edition({ label, provider }) {
    const text = (label || "").replace(/\s*·\s*\d+ parts$/, "").trim();
    const split = text.lastIndexOf(" - ");
    const host2 = provider.toLowerCase().replace(/^www\./, "").slice(0, 4);
    const edition2 = split >= 0 && text.slice(split + 3).toLowerCase().startsWith(host2) ? text.slice(0, split) : text;
    return provider.toLowerCase().startsWith(edition2.toLowerCase()) ? "" : edition2;
  }
  var GATED = /* @__PURE__ */ new Set(["vikingfile", "buzzheavier"]);
  function access(release) {
    const first = release.parts?.[0]?.sources[0] ?? release;
    let kind;
    try {
      kind = sourceKind(first);
    } catch {
      return "browser";
    }
    if (kind === "direct" || kind === "manifest") return "direct";
    return kind === "browser" || kind === "akirabox" || kind === "datanodes" || kind === "unavailable" || GATED.has(kind) ? "browser" : "page";
  }
  // The firmware a source needs, from its label ("USA 10.xx Base", "10.xx BackPort 4.xx"): a backport
  // runs from the lowest firmware it names, anything else needs the highest. Null when it names none.
  function requiredFirmware(release) {
    const named = [...(release.label || "").matchAll(/\b(\d{1,2})\.xx\b/gi)].map((match) => Number(match[1]));
    if (!named.length) return null;
    return isBackport(release) ? Math.min(...named) : Math.max(...named);
  }
  // A line under the source for what it is beyond a game image (issue #13). Nothing reads the
  // console's firmware here: the jailbreak can raise what the title is told (13.59 on a 13.20
  // console), so a "works on your firmware" verdict could be wrong either way. The firmware a source
  // needs is shown where the player checks it themselves (game details, the download tips).
  function compatibility(release) {
    if (isPatchOnly(release)) return { tone: "warn", text: t("sources.status.patch") };
    if (isDlc(release)) return { tone: "info", text: t("sources.status.dlc") };
    return null;
  }
  var SPEED = { "archive.org": "sources.speed.archive", mediafire: "sources.speed.mediafire", "overdrive cdn": "sources.cdnFastest" };
  var isOverdriveCdn = (provider) => /^overdrive\s*cdn$/i.test(provider ?? "");
  // An Archive.org source once refused with HTTP 401 is not dead: the collection opens with the
  // account's sign-in (state/archive-account.js). With its credentials set the stored reason is
  // stale, so the source is listed and can be downloaded as any other.
  var blocked = (release) => Boolean(release.unavailableReason) && !(archiveAccount.enabled() && archiveAccount.isArchive(release.browserUrl || release.url || ""));
  function describeSource(release) {
    const parts = release.parts?.length;
    const detail2 = [
      edition(release),
      release.version ? `v${release.version.replace(/^v/i, "")}` : null,
      isPatchOnly(release) ? t("sources.kind.patch") : KIND[release.format] && t(KIND[release.format]),
      parts ? t("sources.parts", { count: parts }) : null
    ].filter(Boolean).join(" \xB7 ");
    const reach = access(release);
    const speed = SPEED[release.provider.toLowerCase()];
    const refused = blocked(release);
    return {
      name: release.provider.replace(/^www\./, ""),
      detail: speed ? [detail2, t(speed)].filter(Boolean).join(" \xB7 ") : detail2,
      size: release.sizeBytes ? formatBytes(release.sizeBytes) : null,
      group: refused ? "unavailable" : reach,
      reason: refused ? release.unavailableReason : null,
      status: refused ? null : compatibility(release)
    };
  }
  var GROUP_RANK = { direct: 0, page: 1, browser: 2, unavailable: 3 };
  var HEALTH_RANK = { ok: 0, flaky: 2 };
  var isBackport = ({ label }) => /\bback\s*port\b/i.test(label || "");
  // The user's order since 2027-01-02: Rootz, VikingFile, AkiraBox, DataNodes, Buzzheavier, FileKeeper.
  // VikingFile's check passes in the built-in browser since 1.2.2; FileKeeper often has no file to give.
  var isViking = ({ provider }) => /^vik[i1]ngfile/i.test(provider || "");
  var isFileKeeper = ({ provider }) => /^(?:www\.)?filek/i.test(provider || "");
  var hostRank = (release) => {
    const host = (release.provider || "").toLowerCase();
    if (isOverdriveCdn(release.provider)) return 0;
    if (host === "archive.org") return 1;
    if (/^(?:www\.)?rootz/.test(host)) return 2;
    if (isViking(release)) return 3;
    if (host === "akirabox") return 4;
    if (host.startsWith("datanodes")) return 5;
    if (host.startsWith("buzzheavier")) return 6;
    return isFileKeeper(release) ? 8 : 7;
  };
  // An update alone, or a backport that may be only the files to copy over the game ("Game DUMP ·
  // Backport 4.xx" is the whole game): FileKeeper's whole game is still proposed before one of these.
  var maybeNotWhole = (release) => {
    const label = release.label || "";
    if (isPackage(release) && !/\bupdate\b/i.test(label)) return false;
    return !/\b(?:base|game)\b/i.test(label) && (/\bupdate\b/i.test(label) || isBackport(release));
  };
  // Rootz, then VikingFile, wherever they have the whole game, in whatever format. An update alone, or a
  // backport that may be only the files to copy over the game, is not the game: those keep hostRank's order.
  var defaultRank = (release) => {
    const rootz = /^(?:www\.)?rootz/i.test(release.provider || "");
    if (!rootz && !isViking(release)) return 2;
    const label = release.label || "";
    const whole = /\bbase\b/i.test(label) || !/\bupdate\b/i.test(label) && (!maybeNotWhole(release) || isPackage(release));
    if (!whole) return 2;
    return rootz ? 0 : 1;
  };
  // Whether the player is asked where a PKG downloads, in Overdrive or in the PS5's own Downloads.
  // Many sources are only "binary" in the catalog, and the queue hands a PKG found in one to the console
  // at once: the question comes first when the label says PKG, and for any PS4 game, whose files are
  // PKGs unless the source names an archive or an image. Either answer is harmless to another file.
  var asksWhere = (release) => {
    if (!release || release.parts) return false;
    const format = String(release.format || "").toLowerCase();
    if (["pkg", "fpkg"].includes(format)) return true;
    if (format !== "binary") return false;
    if (isPackage(release)) return true;
    const named = `${release.label || ""} ${release.url || release.browserUrl || ""}`;
    return (release.platform === "ps4" || /^CUSA/i.test(release.titleId || release.filename || "")) && !/exfat|ffpfsc?|\b(?:rar|7z|zip)\b/i.test(named);
  };
  var ranked = (release, index) => ({ release, index, rank: [
    isDlc(release) ? 1 : 0,
    blocked(release) ? 1 : 0,
    isPatchOnly(release) ? 1 : 0,
    defaultRank(release),
    maybeNotWhole(release) ? 2 : isFileKeeper(release) ? 1 : 0,
    // Prefer installable PKG/FPKG sources before host and backport preferences.
    // Availability and full-game checks above still exclude unsuitable defaults.
    isPackage(release) ? 0 : 1,
    // A backport is the game fixed for older firmware, or only the files to copy over it (a 40 MB
    // download, issue #47): the full game comes first whatever its host.
    isBackport(release) ? 1 : 0,
    hostRank(release),
    GROUP_RANK[describeSource(release).group],
    HEALTH_RANK[release.health] ?? 1,
    release.source === "orbit" ? 0 : 1,
    release.requiresBrowser ? 1 : 0
  ] });
  var compare = (a, b) => a.rank.reduce((order, value, i) => order || value - b.rank[i], 0) || a.index - b.index;
  function preferredRelease(releases) {
    return releases.map((release, index) => ({release, index}))
      .filter(({release}) => !pausedSource(release))
      .map(({release, index}) => ranked(release, index)).sort(compare)[0]?.index ?? -1;
  }
  // The sources in the recommendation's order, for Overdrive Link's single list.
  var orderedReleases = (releases) => releases.map(ranked).sort(compare).map(({ release }) => release);
  function sourceSections(releases) {
    const sections = ["direct", "page", "browser", "dlc", "unavailable"].map((group) => ({ group, items: [] }));
    releases.forEach((release, index) => {
      if (pausedSource(release)) return;
      const { group } = describeSource(release);
      const into = group !== "unavailable" && isDlc(release) ? "dlc" : group;
      sections.find((section) => section.group === into).items.push({ release, index });
    });
    // Each group reads in the order the recommendation follows, and sets of many links come last.
    const links = ({ release }) => release.parts?.length ?? 1;
    for (const section of sections) section.items = section.items
      .map(({ release, index }) => ranked(release, index))
      .sort((a, b) => links(a) - links(b) || compare(a, b))
      .map(({ release, index }) => ({ release, index }));
    return sections.filter((section) => section.items.length);
  }

export { asksWhere, describeSource, isDlc, isOverdriveCdn, orderedReleases, preferredRelease, requiredFirmware, sourceSections };
