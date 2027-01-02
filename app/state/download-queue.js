// ../pub-game-store/native/state/download-queue.js
// reconstructed from the esbuild bundle in eboot.bin
// MODIFIED: an Archive.org refusal fails over or fails as a dead link instead of asking for the browser.
// MODIFIED: an archive the catalog's password doesn't open is tried with the known release passwords.
// MODIFIED: any provider that needs the console browser (Akirabox, Datanodes)
// has its file link captured from the browser, like Vikingfile's.
// MODIFIED: an Archive.org download carries the signed-in account's cookies, and signs in again once
// when the session is refused (archive-account.js).

import { INCOMPLETE_PART, STALE_PARTIAL, cause } from '../downloads/errors.js';
import { t } from '../i18n/core.js';
import { archivePassword } from './archive-password.js';
import { backgroundConnections, countsRequests, downloadConnections, freshRangeBytes } from './download-connections.js';
import { BrowserRequired, FILEKEEPER_FAILED, archiveRefusal, cancellation, createSourceResolver, neverBrowser, sourceKind, webURL } from './download-sources.js';
import { LINK_PREFIX, captureAnchor, linkForLog, otherSourceLink, validateCapturedLink } from './browser-links.js';
import { cloudFile } from './torbox-cloud.js';
import { createPageCapture } from './page-capture.js';
import { readJSON } from './read-json.js';
import { finishedHeaders, inspectHeaders, optionalHeaders } from './archive-headers.js';
import { mountedImages, shadowRequest, within2 } from './shadowmount.js';
import { LONGEST_WAIT, MARGIN, SHORT_WAIT, SourceCooldown, decideRetry, policyFor } from './retry-policy.js';
import { MARGIN2, spaceShortfall, stillNeeded } from './space.js';
import { deletesPackages } from './package-cleanup.js';
import { formatBytes } from './size.js';
import { installCheck, installedAppsOn, versionLabel } from './installed-games.js';
import { VIKING_PAGE_PREFIX, VIKING_PREFIX, describeVikingCapture, linkPageMetadata, requirePart, validateVikingCapture, vikingLinkPage } from './viking-capture.js';

  var ACTIVE = ["resolving", "connecting", "downloading", "verifying", "extracting", "installing", "pausing"];
  var BUSY = ["queued", ...ACTIVE];
  var COMPLETE = ["downloaded", "file-downloaded", "installer-required", "installed", "extraction-required", "extracted"];
  /** The service log gets one speed line per download this often, so a slow transfer can be diagnosed from a submitted log. */
  var THROUGHPUT_LOG_MS = 30e3;
  function throughputLine(job, progress) {
    const percent = job.total ? ` ${Math.floor(job.written / job.total * 100)}%` : "";
    return `[download-queue] ${job.id}: ${(job.bytesPerSecond / 1048576).toFixed(1)} MiB/s on ${job.connections} connections, ${progress.retries || 0} retries${percent}`;
  }
  var ADOPTED = "A partial download from another source holds this name. Retry starts over and replaces it, or resume it from its original source.";
  var DELETED = "Its partial files were deleted. Restart to download it again, or remove it.";
  var REMOVAL_CUT = "The app closed while deleting its files. Delete it again.";
  /** A refusal the player should read: the background service passes on only an error's publicMessage. */
  function refusal(message) {
    return Object.assign(new Error(message), { publicMessage: message });
  }
  // The passwords the catalog's archives are published with. Some entries name none or the wrong one,
  // so after the catalog's own (or none) these are tried in turn. A wrong or missing password is caught
  // on the archive's headers before anything is written ("RAR archive password is missing.",
  // "Incorrect RAR archive password.", "Incorrect RAR5 archive password."), and a failed attempt leaves
  // no staging behind, so each one costs a moment. They are checked on the console: nothing counts them.
  // DLPS author confirmation (including parentheses):
  // https://dlpsgame.com/the-knight-witch-ps5/#comment-298266
  // pspkg.com: archive password declared in Pegasus's zer0 feed for PPSA04404.
  // Published password audit and provenance: docs/archive-passwords.md.
  var KNOWN_PASSWORDS = [
    "DLPSGAME.COM",
    "[DLPSGAME.COM]",
    "www.DLPSGAME.COM",
    "SuperPSX",
    "downloadgameps3.com",
    "hako",
    "(DLPSGAME.COM)",
    "pspkg.com",
    "1f-alvro",
    "jackstore",
    "todoinmega",
    "UpByHK31",
    "POTATO",
    "camrenisreal",
    "Th3B4tm4nWhoL4ugh$",
    "mogi_codemasterv",
    "ByAlvRo",
    "darksoftware",
    "luis alberto",
    "Lutzz",
    "RAP7HOR",
    "SuperPSXD",
    "TheBatmanWhoLaugh$",
    "llepo",
    "00100",
    "Andrelo",
    "DLPGAME.COM",
    "DLPSGAME",
    "DLPSGAME.COM_13212",
    "DLPSGAME.COM_20226",
    "DLPSGAME.COM_22123",
    "DLPSGAME.COM_22226",
    "DLPSGAME.COM_2226",
    "DLPSGAME.COM_22326",
    "DLPSGAME.COM_31232",
    "DLPSGAME.COM_31234",
    "DLPSGAME.COM_31286",
    "DLPSGAME.COM_32222",
    "DLPSGAME.COM_37",
    "DLPSGAME.COM_37629",
    "DLPSGAME.COM_37643",
    "DLPSGAME.COM_76465",
    "DLPSGAME.com",
    "DLPSGAMe.COM",
    "DLSPGAME.COM",
    "DarkJediRey",
    "Darksoftware",
    "HARRY MASON MAESTRO DELTERROR",
    "Hansika Motwani",
    "JgDuff",
    "KAZUMA",
    "Karoosh",
    "Kupo! Kupo! Kupo!",
    "PSX",
    "RIG79",
    "Rudyard_Kipling",
    "Superpsx",
    "SupersPSX",
    "[[DLPSGAME.COM]]",
    "abodora",
    "biibop",
    "by_javi1784",
    "codemasterv",
    "dorukhan@mcpsp",
    "leeful",
    "nanuchito",
    "neoslyde@psxhax",
    "puppeteer",
    "vnsharing",
    "www.[DLPSGAME.COM]",
    "21218",
    "34086",
    "31885",
    "28617",
    "20662",
    "26698",
    "18622",
    "22053",
    "28465",
    "06981",
    "20246",
    "34577",
    "21006",
    "abdo",
    "05925",
    "09599",
    "14346",
    "17062",
    "17175",
    "17882",
    "18126",
    "19594",
    "21004",
    "21111",
    "25287",
    "26175",
    "27099",
    "27182",
    "27681",
    "29413",
    "35381",
    "36222",
    "36628",
    "37566",
    "37954",
    "PPSA18176",
  ];
  var PASSWORD_FAILURE = /archive password|RAR5 password|passphrase/i;
  // Browser captures get a longer window for providers with extra verification steps.
  var LINK_CAPTURE_SECONDS = 300;
  // A page inside Overdrive is on screen the whole time, with nothing else to come back from.
  var PAGE_CAPTURE_SECONDS = 900;
  // Datanodes' dlproxy.uk gateway (FileKeeper's files too) can answer every range HTTP 503 with
  // Retry-After: 60 for a while. The engine honours it, with its connections down to a few, and the
  // download sits at 0 MB/s for minutes; a new transfer of the same link, which Pause and Resume
  // start, goes on at full speed at once (issue #77). So a download from it that gets nothing for
  // STALL_MS starts over by itself, from what it has written. A third start in a row with nothing
  // received asks the source for a new link; past STALL_RESTARTS the engine's own retries decide.
  var STALL_MS = 9e4;
  var STALL_RESTARTS = 10;
  // The folder an extraction is written to, and its game's under homebrew: the source's file name
  // without the ".binary" a source of unknown format downloads under. Jobs extracted before used it
  // with that suffix, so ownedPaths claims both.
  var legacyFolderName = (release) => release.filename.replace(/[^a-z0-9_.-]/gi, "_");
  var folderName = (release) => legacyFolderName({ filename: release.filename.replace(/[.](?:binary|bin)$/i, "") });
  // The payload's first pass, before the page opens, fingerprints the links the browser already
  // holds; the task turns "capturing" when it ends (or settles if it fails), and only then may the
  // page open, so no link the page makes is counted as old.
  function armedCapture(task) {
    return new Promise((resolve) => {
      let off = null, settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        off?.();
        resolve();
      };
      off = task.subscribe((snapshot) => {
        if (snapshot.state !== "queued") finish();
      });
      if (settled) off();
      task.done.then(finish, finish);
    });
  }
  // Which source opened the browser, for the log.
  function sourceForLog(source2, browserUrl) {
    let host = "?";
    try {
      host = webURL(browserUrl).host;
    } catch {
    }
    return `${source2.provider || sourceKind(source2) || "?"} at ${host}`;
  }
  // A host's web page is kilobytes; a file this big with no known headers is the game itself.
  var WEB_PAGE_BYTES = 4 * 1024 ** 2;
  function durable(fs, stateDir2) {
    try {
      fs.mkdir(stateDir2, { recursive: true });
      // A folder that exists but takes no files (issue #9: every download failed with "Permission
      // denied" before it started) leaves the queue in the app data instead.
      const probe = `${stateDir2}/downloads.probe`;
      fs.writeFile(probe, "", { sync: false });
      fs.remove(probe);
      return true;
    } catch (error2) {
      console.log(`[download-queue] ${stateDir2} unavailable, queue kept in the app data: ${error2.message}`);
      return false;
    }
  }
  function restore(saved) {
    return saved.jobs.slice(0, 32).filter((job2) => {
      const valid = job2?.release?.id && job2.root && job2.artifact?.destination;
      if (!valid) console.log(`[download-queue] dropped an invalid queue entry ${job2?.id ?? ""}`);
      return valid;
    }).map((job2) => {
      delete job2.captureState;
      delete job2.captureError;
      delete job2.captureBuiltIn;
      delete job2.captureFile;
      delete job2.reconnecting;
      delete job2.fallbacks;
      // A new launch may sign in again once, whatever the last one left behind (archive-account.js).
      delete job2.reauthTried;
      // Closed while the console was being handed its link: resumed, it downloads here.
      if (job2.state === "installing" && !job2.streaming) return { ...job2, state: "installer-required" };
      delete job2.streaming;
      if (job2.state === "extracting") job2.written = job2.total ?? job2.written;
      if (job2.state === "removing") {
        job2.state = job2.removingFrom ?? "failed";
        job2.error = REMOVAL_CUT;
      }
      delete job2.phase;
      delete job2.removingFrom;
      // A version before 1.2.2 left FileKeeper's refused files waiting for the browser, which it no longer
      // opens. A package that only waited for a new link is still the console's (keepExpired).
      if (job2.state === "awaiting-browser" && neverBrowser(job2.release)) return job2.proxy?.expired
        ? { ...job2, state: "installed", error: "" }
        : { ...job2, state: "failed", error: FILEKEEPER_FAILED };
      const interrupted = BUSY.includes(job2.state);
      return {
        ...job2,
        state: interrupted ? "paused" : job2.state,
        error: interrupted ? "Interrupted. Resume to continue." : job2.error,
        ...interrupted && job2.state !== "pausing" && { restore: job2.state === "queued" ? "queued" : "running" }
      };
    });
  }
  function createDownloadQueue({
    fs,
    downloads,
    http,
    formats,
    dataDir,
    stateDir: stateDir2 = `${dataDir}/overdrive`,
    platform,
    background = false,
    notifications,
    power,
    linking,
    sources,
    archives,
    packages,
    releasesOf,
    browserCapture,
    archiveAuth,
    vikingAuth,
    // The player's own ceiling (connection-limit.js), over what each source allows.
    maxConnections = () => 64,
    stallMs = STALL_MS,
    // The package helper (pkg-helper.js), whose links keep working once the app has closed; without
    // one, a package the console takes from the app is served by the app itself.
    helper = null,
    streamWatchMs = 30000,
    wait = (ms) => new Promise((resolve2) => setTimeout(resolve2, ms))
  }) {
    const legacy = `${dataDir}/overdrive/downloads.json`;
    const installedApps = installedAppsOn(platform, fs);
    const directory = stateDir2 === `${dataDir}/overdrive` || durable(fs, stateDir2) ? stateDir2 : `${dataDir}/overdrive`;
    const file = `${directory}/downloads.json`;
    const backup = `${file}.bak`;
    const listeners4 = /* @__PURE__ */ new Set();
    sources ?? (sources = createSourceResolver({ http }));
    const captures = /* @__PURE__ */ new Map();
    // The packages this session serves to the console's own download: rest mode would suspend the app
    // and cut them, so the console stays awake while the app runs with one.
    const serving = /* @__PURE__ */ new Set();
    // Preserve the tested 1.1.5 throughput policy for both single and multipart downloads.
    const connectionsFor = (options, viaTorbox) =>
      Math.min(maxConnections(), background ? backgroundConnections(options, viaTorbox) : downloadConnections(options, viaTorbox));
    // A PKG served to the console's own downloads: what the same download would open inside Overdrive.
    const servedConnections = (job2, url) => countsRequests({ url }, job2.viaTorbox) ? 1 : job2.options?.archive ? Math.min(maxConnections(), 4) : connectionsFor({ url }, job2.viaTorbox);
    const torboxSkipNoticed = /* @__PURE__ */ new Set();
    /** Tells the user once per download why TorBox was passed over, since the host's own speed is far slower. */
    function announceTorboxSkip(job2, skip) {
      if (!skip?.host || torboxSkipNoticed.has(job2.id)) return;
      torboxSkipNoticed.add(job2.id);
      const values = { host: skip.host, limit: skip.limitBytes ? formatBytes(skip.limitBytes) : "" };
      const key = skip.reason === "size" ? skip.limitBytes ? "downloads.notice.torboxLimit" : "downloads.notice.torboxTooBig"
        : skip.reason === "offline" ? "downloads.notice.torboxOffline" : "downloads.notice.torboxFailed";
      notifications.show(t(key, values), job2.title);
    }
    let jobs = [];
    let active2 = null;
    let ticks = 0;
    let awake2 = false;
    // Source kind -> when it may be asked again (see coolDown).
    const cooldowns = /* @__PURE__ */ new Map();
    let cooldownTimer = null;
    const modified = (path) => {
      try {
        return fs.stat(path)?.modified ?? 0;
      } catch {
        return 0;
      }
    };
    const candidates = [.../* @__PURE__ */ new Set([file, `${file}.tmp`, backup, legacy])].filter((path) => {
      try {
        return fs.exists(path);
      } catch {
        return false;
      }
    }).sort((a, b) => modified(b) - modified(a));
    let stored = null;
    for (const path of candidates) {
      const saved = readJSON(
        fs,
        path,
        null,
        (value) => value?.version === 1 && Array.isArray(value.jobs),
        (message) => console.log(`[download-queue] ${message}`)
      );
      if (saved) {
        jobs = restore(saved);
        stored = path;
        break;
      }
    }
    const snapshot = () => jobs.map((job2) => ({ ...job2 }));
    const emit2 = () => {
      const busy = captures.size > 0 || serving.size > 0 || jobs.some((job2) => BUSY.includes(job2.state));
      if (busy !== awake2) {
        awake2 = busy;
        power.keepAwake(busy);
      }
      const value = snapshot();
      for (const listener of listeners4) listener(value);
    };
    const save = ({ sync = true } = {}) => {
      fs.mkdir(directory, { recursive: true });
      fs.writeFile(`${file}.tmp`, JSON.stringify({ version: 1, jobs }), { sync });
      // Progress snapshots are intentionally not fsynced on every write. Keep the last complete
      // queue before replacing it, so a console power loss during that faster write still restores
      // the job instead of treating a truncated downloads.json as an empty queue.
      if (fs.exists(file)) fs.rename(file, backup);
      fs.rename(`${file}.tmp`, file);
    };
    const change = () => {
      save();
      emit2();
    };
    // The packages served to the console's own download (see streamed). Each job keeps its link's token
    // and port, so a later session serves the same URL again and the console's queue, which retries
    // it, reconnects without a second install. What the console has fetched shows on the row; once it
    // has every byte, or after a week, nothing more is served for it.
    const SERVE_FOR_MS = 7 * 24 * 3600e3;
    // id -> "helper" (the payload, which outlives the app) or "app" (the server in this process, which
    // rest mode would cut: the console stays awake for it, see emit2).
    const watched = /* @__PURE__ */ new Map();
    const sentBefore = /* @__PURE__ */ new Map();
    let serveTimer = null, looks = 0;
    const watch = (id, where) => {
      watched.set(id, where);
      if (where === "app") serving.add(id);
    };
    const unwatch = (id) => {
      watched.delete(id);
      serving.delete(id);
      sentBefore.delete(id);
    };
    // The links' progress by token, from each server that serves one; a server that did not answer is
    // left out, and its jobs wait for the next look instead of being dropped.
    const readStats = async () => {
      const byToken = /* @__PURE__ */ new Map(), answered = /* @__PURE__ */ new Set();
      const wanted = new Set(watched.values());
      if (wanted.has("app")) {
        try {
          for (const item of packages.proxyStats()) byToken.set(item.token, item);
          answered.add("app");
        } catch {
        }
      }
      if (wanted.has("helper") && helper) {
        try {
          for (const item of await helper.stats()) byToken.set(item.token, item);
          answered.add("helper");
        } catch (error2) {
          if (looks % 20 === 0) console.log(`[download-queue] the package helper did not answer: ${error2.message}`);
        }
      }
      return { byToken, answered };
    };
    // A link that expires stops the console's download half way. The job says so and offers Reconnect;
    // after it, the row keeps saying what to do in the PS5's Downloads until bytes move again. True when
    // the row is not to show progress, "changed" when that has just begun.
    const linkState = (job2, entry, where) => {
      const proxy = job2.proxy;
      const mark = proxy.halted;
      if (mark) {
        // A new helper counts from zero.
        if (entry.delivered < mark.delivered || entry.requests < mark.requests) proxy.halted = { delivered: entry.delivered, requests: entry.requests };
        else if (entry.delivered > mark.delivered && !entry.refused) {
          delete proxy.halted;
          delete proxy.expired;
          return false;
        }
      }
      if (proxy.expired || job2.reconnecting) return true;
      if (!entry.refused || mark && entry.requests <= proxy.halted.requests) return Boolean(mark);
      proxy.expired = true;
      proxy.halted = { delivered: entry.delivered, requests: entry.requests };
      job2.message = t("downloads.linkExpired");
      console.log(`[download-queue] ${job2.id}: the host answers ${entry.refused} to the link the console was downloading from; it needs a new one`);
      // The helper says it by itself, with Overdrive closed too.
      if (where === "app") notifications.show(t("downloads.notice.linkExpired"), job2.title);
      return "changed";
    };
    const tellExpiry = (job2, token) => void helper?.notice?.(token, `${t("downloads.notice.linkExpired")}\n${job2.title}`);
    const look = async () => {
      const { byToken, answered } = await readStats();
      looks++;
      let shown = false, settled = false;
      for (const [id, where] of [...watched]) {
        if (!answered.has(where)) continue;
        const job2 = jobs.find((item) => item.id === id);
        const entry = job2?.proxy && byToken.get(job2.proxy.token);
        if (!entry) {
          unwatch(id);
          settled = true;
          continue;
        }
        const fetched = Math.min(entry.unique ?? entry.delivered, entry.total);
        // Every 30 s, how fast the console takes it: the one number that compares this with a
        // download in Overdrive.
        if (looks % 10 === 0) {
          const before = sentBefore.get(id) ?? { delivered: 0, gets: 0, asked: 0 };
          sentBefore.set(id, { delivered: entry.delivered, gets: entry.gets || 0, asked: entry.asked || 0 });
          // The size of the console's ranges says whether reading ahead of it would help.
          const ranges = (entry.gets || 0) - before.gets;
          const size = ranges > 0 ? `, ${ranges} ranges of ${Math.round(((entry.asked || 0) - before.asked) / ranges / 1024)} KiB on average` : "";
          if (entry.delivered > before.delivered) console.log(`[download-queue] ${id}: the console fetched ${formatBytes(entry.delivered - before.delivered)} in 30 s (${((entry.delivered - before.delivered) / 30 / 1048576).toFixed(1)} MB/s) from the ${where === "helper" ? "helper" : "app"}, ${Math.floor(fetched / entry.total * 100)}%${size}`);
        }
        if (fetched >= entry.total) {
          job2.proxy.done = true;
          unwatch(id);
          job2.message = t("downloads.proxyDone");
          console.log(`[download-queue] ${id}: the console has fetched every byte (${entry.requests} requests); it installs the rest by itself`);
          settled = true;
          continue;
        }
        const held = linkState(job2, entry, where);
        if (held) {
          if (held === "changed") settled = true;
          continue;
        }
        const values = { done: formatBytes(fetched), total: formatBytes(entry.total), percent: String(Math.floor(fetched / entry.total * 100)) };
        const message = t(where === "helper" ? "downloads.helperProgress" : "downloads.proxyProgress", values);
        if (message !== job2.message) {
          job2.message = message;
          shown = true;
        }
      }
      if (!watched.size) {
        clearInterval(serveTimer);
        serveTimer = null;
      }
      // Progress is only shown; what changes the job for good is saved.
      if (settled) change();
      else if (shown) emit2();
    };
    const watchServing = () => {
      if (serveTimer || !watched.size) return;
      let busy = false;
      serveTimer = setInterval(() => {
        if (busy) return;
        busy = true;
        look().catch((error2) => console.log(`[download-queue] serving watch: ${error2.message}`)).finally(() => {
          busy = false;
        });
      }, 3e3);
      serveTimer.unref?.();
    };
    // After a restart: every link still being fetched is served again, on its own token and port, by
    // the helper that may still be running, or by a new one, or by the app for a link it served itself.
    const resumeServing = async () => {
      if (platform !== "ps5") return;
      for (const job2 of jobs) {
        const proxy = job2.proxy;
        if (!proxy || proxy.done) continue;
        if (Date.now() - (proxy.since || 0) > SERVE_FOR_MS) {
          proxy.done = true;
          continue;
        }
        try {
          const headers = await packageHeaders(job2, proxy.origin);
          const originHeaders = Object.keys(headers).length ? {headers} : {};
          if (proxy.background && helper) {
            const running = await helper.alive();
            const again = await helper.add({ url: proxy.origin, total: proxy.total, file: proxy.file, token: proxy.token, connections: servedConnections(job2, proxy.origin), ...originHeaders });
            if (again.port !== proxy.port) console.log(`[download-queue] ${job2.id}: served again on port ${again.port}, not ${proxy.port}: the console's download cannot reconnect, so Retry it in the PS5's Downloads or download it again`);
            else console.log(`[download-queue] ${job2.id}: ${running ? "the helper is still serving it to the console" : "the helper serves it to the console again after a restart"} (${formatBytes(proxy.total)})`);
            tellExpiry(job2, again.token);
            watch(job2.id, "helper");
            if (!proxy.halted) job2.message = t("downloads.streamedBackground");
          } else if (!proxy.background && typeof packages?.proxy === "function") {
            const again = packages.proxy({ url: proxy.origin, total: proxy.total, file: proxy.file, token: proxy.token, port: proxy.port, connections: servedConnections(job2, proxy.origin), ...originHeaders });
            if (again.port !== proxy.port) console.log(`[download-queue] ${job2.id}: served again on port ${again.port}, not ${proxy.port}: the console's download cannot reconnect, so Retry it in the PS5's Downloads or download it again`);
            else console.log(`[download-queue] ${job2.id}: served to the console again after a restart (${formatBytes(proxy.total)})`);
            watch(job2.id, "app");
            if (!proxy.halted) job2.message = t("downloads.streamedProxy");
          }
        } catch (error2) {
          console.log(`[download-queue] ${job2.id}: not served again: ${error2.message}`);
        }
      }
      emit2();
      watchServing();
    };
    if (legacy !== file && fs.exists(legacy)) {
      try {
        if (stored === legacy) save();
        fs.rename(legacy, `${legacy}.moved`);
      } catch (error2) {
        console.log(`[download-queue] queue not moved to ${file}: ${error2.message}`);
      }
    }
    if (stored === `${file}.tmp`) {
      try {
        save();
      } catch (error2) {
        console.log(`[download-queue] queue not saved to ${file}: ${error2.message}`);
      }
    }
    void resumeServing();
    // A finished download that stayed a ".binary" before its header check knew PS5 packages and its
    // name was read (issues #24, #42) is routed now, once at launch, as a new one would be: a game
    // image to the homebrew folder for ShadowMount+, a PKG to the packages folder to install. One
    // still unknown, or one an archive after all, is left where it is.
    for (const job2 of jobs) {
      if (job2.state !== "file-downloaded" || job2.artifact?.nextAction !== "downloaded" || !/[.](?:binary|bin)$/i.test(job2.downloadDestination || "")) continue;
      const before = job2.artifact;
      try {
        if (!fs.exists(job2.downloadDestination)) continue;
        // At launch nothing is downloading yet, so the synchronous read does not wait on the drive.
        route(job2, archives?.inspect?.([job2.downloadDestination]));
        if (!["shadowmount", "installer-required"].includes(job2.artifact.nextAction)) {
          job2.artifact = before;
          continue;
        }
        job2.state = job2.artifact.nextAction === "shadowmount" ? "downloaded" : "installer-required";
        console.log(`[download-queue] ${job2.id}: a finished ".binary" is now ${job2.downloadDestination}`);
        change();
      } catch (error2) {
        if (!job2.routing) job2.artifact = before;
        console.log(`[download-queue] ${job2.id}: a finished ".binary" stays as it is: ${error2.message}`);
      }
    }
    // An archive's image published before 1.0.7 stayed inside "<homebrew>/<name>-extracted/", where
    // ShadowMount+ never looks (issue #42): it moves to the homebrew folder itself, once at launch.
    for (const job2 of jobs) {
      const folder = job2.publishTo;
      const image = job2.artifact?.destination;
      if (job2.state !== "downloaded" || job2.artifact?.nextAction !== "shadowmount" || job2.published || !folder?.endsWith("-extracted") || !image?.startsWith(`${folder}/`)) continue;
      try {
        if (!fs.exists(image)) continue;
        const [target] = publishedImages(job2, [image]);
        if (fs.exists(target)) throw new Error(`${target} already exists`);
        storageIdentity(job2);
        fs.rename(image, target);
        job2.published = [target];
        job2.artifact.destination = target;
        console.log(`[download-queue] ${job2.id}: the image moved out of its extraction folder to ${target}`);
        change();
      } catch (error2) {
        console.log(`[download-queue] ${job2.id}: an extracted image stays where it is: ${error2.message}`);
      }
    }
    const find = (id) => {
      const job2 = jobs.find((item) => item.id === id);
      if (!job2) throw refusal("Download is no longer in the queue.");
      return job2;
    };
    const artifactFor = (release, root2) => release.parts ? {
      directory: `${root2}/downloads/sets/${release.filename}`,
      destination: `${root2}/downloads/extracted/${release.filename}`,
      nextAction: "extracted"
    } : formats.artifact(release, root2);
    /** A release listed without a format takes its package or image name only once its headers are read, so those names are checked before it downloads. */
    function existingCopy(release, root2, artifact2) {
      const paths = [artifact2.destination];
      if (!release.parts && artifact2.nextAction === "downloaded" && typeof formats.detected === "function")
        for (const kind of ["pkg", ...formats.images || []]) paths.push(formats.detected(release, root2, kind).destination);
      return paths.find((path) => fs.exists(path));
    }
    function sourceOptions(job2, signal) {
      const previous = job2.message;
      const source = job2.currentSource || job2.release;
      const authenticatedArchive = archiveAuth?.enabled?.() && archiveAuth.isArchive(source.browserUrl || source.url || "");
      return {
        signal, directURL: job2.directURL,
        catalog: job2.gameId !== "link" && !job2.release.link && !authenticatedArchive,
        debrid: job2.debrid,
        onTorboxSkip: (skip) => announceTorboxSkip(job2, skip),
        onProgress(report) {
          const percent = report && Number.isFinite(report.progress)
            ? ` ${Math.round(Math.max(0, Math.min(1, report.progress)) * 100)}%` : "";
          job2.message = report ? t("add.waitTitle", { service: report.service }) + percent : previous;
          // The service is still fetching the file on its own servers: the screens say so instead of
          // "Connecting", which looked like a stuck download.
          if (report) job2.preparing = { service: report.service, progress: Math.max(0, Math.min(1, Number(report.progress) || 0)) };
          else delete job2.preparing;
          emit2();
        }
      };
    }
    // The source a job is on, or will start with: a set's is its current part's. A file TorBox serves
    // does not ask the source it was offered as, whose policy then does not apply.
    function policyKind(job2) {
      const index = job2.partIndex || 0;
      const part = job2.parts?.[index];
      if ((job2.release.parts ? part : job2)?.viaTorbox) return "";
      try {
        return sourceKind(job2.release.parts ? job2.release.parts[index].sources[part?.sourceIndex || 0] : job2.release);
      } catch {
        return "";
      }
    }
    const heldUntil = (job2) => {
      const kind = policyKind(job2);
      return policyFor(kind) && cooldowns.get(kind) || 0;
    };
    function clearCooldown(job2) {
      if (job2.retryAt) job2.message = "";
      delete job2.retryAt;
      delete job2.retryStatus;
    }
    // The player asked for this download now: its source is tried at once, whatever wait was left.
    function askNow(job2) {
      const kind = policyKind(job2);
      const held = cooldowns.delete(kind);
      if (held) for (const other of jobs) if (other.retryAt && policyKind(other) === kind) clearCooldown(other);
      clearCooldown(job2);
      delete job2.sourceWaits;
      delete job2.waitedFrom;
      return held;
    }
    // Puts the active download back in the queue until its source may be asked again. False when it has
    // waited too often in a row for nothing, which fails it.
    function coolDown(job2, { status, seconds }) {
      const kind = policyKind(job2);
      const policy = policyFor(kind);
      if (!policy) return false;
      const written = job2.written || 0;
      if (written - (job2.waitedFrom || 0) >= policy.progressBytes) delete job2.sourceWaits;
      const waits = job2.sourceWaits || 0;
      const given = waits >= policy.maxWaits;
      console.log(`[download-queue] ${job2.id}: ${kind} answered HTTP ${status}; ${given ? `giving up after ${waits} waits that brought nothing` : `waiting ${seconds} s before asking it again (wait ${waits + 1} of ${policy.maxWaits} without progress)`}`);
      // The next try asks for a new link; one captured from the browser has no form to ask again.
      if (!job2.capturedLink) {
        delete job2.options;
        if (job2.parts) delete job2.parts[job2.partIndex].options;
      }
      delete job2.quickRelink;
      delete job2.quickRelinkAt;
      // Even a download that gives up leaves its source blocked for the others.
      const until = Date.now() + seconds * 1e3;
      cooldowns.set(kind, Math.max(until, cooldowns.get(kind) || 0));
      if (given) return false;
      job2.sourceWaits = waits + 1;
      job2.waitedFrom = written;
      job2.retryAt = until;
      job2.retryStatus = status;
      job2.bytesPerSecond = 0;
      job2.connections = 0;
      job2.error = "";
      job2.state = "queued";
      return true;
    }
    // Drops the waits that are over, updates the minutes left on the others, and comes back when either
    // changes. Every tick is under a minute, so one that rest mode held up is soon made good.
    function tendCooldowns() {
      clearTimeout(cooldownTimer);
      cooldownTimer = null;
      const now = Date.now();
      let ended = false, told = false, next = Infinity;
      for (const [kind, until] of cooldowns) if (until <= now) cooldowns.delete(kind);
      for (const job2 of jobs) {
        if (job2.state !== "queued") continue;
        if (job2.retryAt && job2.retryAt <= now) {
          clearCooldown(job2);
          ended = true;
        }
        const held = heldUntil(job2);
        // Another download of the same source met the refusal: this one waits too, and says so.
        if (held && !job2.retryAt) job2.retryAt = held;
        if (job2.retryAt) {
          const left = job2.retryAt - now;
          const message = t("downloads.sourceWait", { count: Math.ceil(left / 6e4) });
          if (job2.message !== message) told = true;
          job2.message = message;
          next = Math.min(next, (left - 1) % 6e4 + 1);
        }
        if (held) next = Math.min(next, held - now, 6e4);
      }
      if (next < Infinity) cooldownTimer = setTimeout(() => pump(), next);
      if (ended) change();
      else if (told) emit2();
    }
    // Watches a transfer whose source has a policy. True while the source's own wait is what holds it, so
    // no new link is asked for; a wait too long to sit out here stops it, and execute puts it back.
    function throttleWatch(job2, task) {
      const policy = policyFor(policyKind(job2));
      const quickMs = stallMs * 2 / 15;
      let best = -1, moved = Date.now();
      return (progress) => {
        active2.throttle = { status: progress.throttleStatus || 0, retryAfter: progress.retryAfter || 0 };
        if (!policy) return false;
        const bytes = (progress.received || 0) + (progress.completedBytes ?? progress.written ?? 0);
        if (bytes > best) {
          best = bytes;
          moved = Date.now();
        }
        if (active2.cooldown) return true;
        // Other connections may still be receiving: one refused range is not the end of the transfer.
        if (active2.restarting || Date.now() - moved < quickMs || !["connecting", "downloading"].includes(progress.state)) return false;
        const decision = decideRetry(policy, active2.throttle);
        if (decision?.action !== "wait") return false;
        if (decision.seconds > SHORT_WAIT) {
          active2.cooldown = { status: active2.throttle.status, seconds: decision.seconds };
          task.cancel();
        }
        return true;
      };
    }
    // The wait behind a transfer that stopped, or null: named by the resolver, by throttleWatch, or by the
    // engine giving up on the source's refusals.
    function cooldownBehind(job2, error2) {
      if (active2.cooldown) return active2.cooldown;
      if (error2 instanceof SourceCooldown) return error2;
      const status = active2.transferring && Number(/\bHTTP (\d{3})\b/.exec(cause(error2.message))?.[1]);
      if (!status) return null;
      const throttle = active2.throttle?.status === status ? active2.throttle : { status };
      const decision = decideRetry(policyFor(policyKind(job2)), throttle);
      return decision?.action === "wait" ? { status, seconds: decision.seconds } : null;
    }
    function restartsAfterStall(job2) {
      // The hosts whose gateway answers every range HTTP 503 for a while: DataNodes and FileKeeper
      // both. Named by kind too, since the resolved URL of a captured link need not be the gateway.
      const source2 = job2.parts ? job2.currentSource : job2.release;
      if (source2 && ["filekeeper", "datanodes"].includes(sourceKind(source2))) return true;
      try {
        return /(?:^|\.)dlproxy\.uk$/.test(webURL(job2.options?.url).host);
      } catch {
        return false;
      }
    }
    function stallWatch(job2, task) {
      const began = Date.now();
      let moved = began, first = -1, best = -1, gaps = [];
      // A gateway that sends a few seconds and then asks a minute's wait, over and over, never stays
      // quiet for the stall time: FileKeeper's edge01.fetchio.cc sent 6-8 s at 30 MB/s, then HTTP 503
      // with Retry-After 60, and averaged 2.7 MB/s for 106 minutes (issue #77, Elefantex's log). A
      // transfer idle for three quarters of the last 300 s (with the stall time at 90 s) is restarted too.
      const idleWindow = stallMs * 10 / 3, idleGap = stallMs * 2 / 9;
      // FileKeeper's gateway still answered 503 with Retry-After 60 after 96 s at 11 MB/s on sixteen
      // connections, and the download sat out 52 s of it (2026-10-25). Its form gives a new link after a
      // five-second countdown, so 12 s of nothing asks for one instead of waiting the minute; when the
      // first new link brings nothing back either, this download waits the gateway out as before.
      const quickMs = stallMs * 2 / 15;
      // The gateway refuses again every few hundred MB, so a large game needs far more than 30 links:
      // the limit is on links that bring little, and one that brought this much starts the count over.
      const worthBytes = 32 * 1024 * 1024;
      // A link captured from the browser has no form to ask again: a new one would send the player back
      // there, so its download waits the gateway out and keeps the link.
      const relinks = sourceKind(job2.release) === "filekeeper" && !job2.capturedLink;
      const filekeeper = relinks && !job2.parts;
      const restart = (relink, line) => {
        console.log(`[download-queue] ${job2.id}: ${line}${relink ? ", with a new link from the source" : ""}`);
        if (relink) delete job2.options;
        active2.restarting = true;
        task.cancel();
      };
      return (progress) => {
        const bytes = (progress.received || 0) + (progress.completedBytes ?? progress.written ?? 0);
        if (first < 0) first = bytes;
        // Only a new high counts: a range the engine retries drops `received` back to what the file
        // already holds, and with a plain "changed" test every one of those reset the wait, so a
        // download 503-ing range after range never reached it (issue #77, Narci115's 4.7 MB log).
        if (bytes > best) {
          if (best >= 0 && job2.stalls) {
            console.log(`[download-queue] ${job2.id}: receiving again after ${job2.stalls} restart(s)`);
            delete job2.stalls;
          }
          if (best >= 0 && job2.quickRelinkAt) {
            console.log(`[download-queue] ${job2.id}: the new link brought it back ${Math.round((Date.now() - job2.quickRelinkAt) / 1e3)} s after it was asked for`);
            delete job2.quickRelinkAt;
          }
          const now = Date.now();
          if (best >= 0 && now - moved >= idleGap) gaps.push({ at: now, gap: now - moved });
          gaps = gaps.filter((item) => now - item.at < idleWindow);
          best = bytes;
          moved = now;
          if (filekeeper && best - first >= worthBytes) {
            job2.quickRelinks = 0;
            delete job2.quickRelink;
          }
          const idle = gaps.reduce((sum, item) => sum + item.gap, 0);
          if (active2?.restarting || now - began < idleWindow || idle < idleWindow * 0.75 || !restartsAfterStall(job2)) return;
          if ((job2.idleRestarts || 0) >= STALL_RESTARTS) return;
          job2.idleRestarts = (job2.idleRestarts || 0) + 1;
          // Every second one asks FileKeeper's form for a new link: whether a fresh link or a fresh
          // transfer is what the gateway wants is not known yet, and app.log shows which one helped.
          const relink = job2.idleRestarts % 2 === 0 && relinks;
          restart(relink, `idle ${Math.round(idle / 1e3)} s of the last ${Math.round(idleWindow / 1e3)} s in bursts and waits (${gaps.length} waits); restart ${job2.idleRestarts} of ${STALL_RESTARTS}`);
          return;
        }
        const quiet = Date.now() - moved;
        if (filekeeper && !active2?.restarting && progress.state === "downloading" && quiet >= quickMs && job2.quickRelink !== false) {
          // A new link that went quiet as well: the gateway is not refusing the link, so another one
          // will not help either, and this download waits it out with the rules below.
          if (job2.quickRelinkAt) {
            if (Date.now() - job2.quickRelinkAt >= quickMs * 4) {
              console.log(`[download-queue] ${job2.id}: a new link did not bring it back; waiting FileKeeper's gateway out instead`);
              job2.quickRelink = false;
              delete job2.quickRelinkAt;
            }
          } else if ((job2.quickRelinks || 0) < 30) {
            job2.quickRelinks = (job2.quickRelinks || 0) + 1;
            job2.quickRelinkAt = Date.now();
            restart(true, `nothing received for ${Math.round(quiet / 1e3)} s on FileKeeper's gateway; a new link instead of waiting its minute out (${job2.quickRelinks} of 30)`);
            return;
          }
        }
        if (active2?.restarting || quiet < stallMs || !["connecting", "downloading"].includes(progress.state) || !restartsAfterStall(job2)) return;
        if ((job2.stalls || 0) >= STALL_RESTARTS) return;
        job2.stalls = (job2.stalls || 0) + 1;
        // Only FileKeeper's link comes from a form the app posts again; DataNodes' needs the browser.
        const relink = job2.stalls % 3 === 0 && relinks;
        restart(relink, `nothing received for ${Math.round((Date.now() - moved) / 1e3)} s (connections ${progress.connections || 0}, retries ${progress.retries || 0}); restart ${job2.stalls} of ${STALL_RESTARTS}`);
      };
    }
    function reresolve(job2) {
      const source2 = job2.parts ? job2.currentSource : job2.release;
      const sourceJob = job2.parts ? job2.parts[job2.partIndex] : job2;
      const converted = sourceJob?.viaTorbox;
      if ((job2.reresolved || 0) >= 2 || !converted && ["direct", "browser", "datanodes", "buzzheavier", "manifest", "unavailable"].includes(sourceKind(source2))) return false;
      job2.reresolved = (job2.reresolved || 0) + 1;
      delete job2.options;
      if (job2.parts) delete job2.parts[job2.partIndex].options;
      job2.error = "";
      job2.state = "queued";
      return true;
    }
    // Deletes the PKGs the console installed, when settings ask it (on by default): the ones it refused
    // stay to be installed by hand. An archive's extraction folder goes whole once every package in it
    // is installed, its other files with it. Returns the bytes freed; a file that won't go stays.
    async function deleteInstalled(job2, paths, installed) {
      if (!deletesPackages() || !installed.length) return 0;
      const size = (path) => fs.stat(path)?.size || 0;
      const freed = installed.reduce((sum, path) => sum + size(path), 0);
      const folder = job2.packages && installed.length === paths.length && job2.output?.startsWith(`${job2.root}/downloads/extracted/`) ? job2.output : null;
      try {
        if (folder) await fs.removeAsync(folder);
        else for (const path of installed) await Promise.all([path, `${path}.complete`].map((item) => fs.removeAsync(item)));
        console.log(`[download-queue] ${job2.id}: installed, so ${folder || installed.join(", ")} deleted (${freed} bytes)`);
        return freed;
      } catch (error2) {
        console.log(`[download-queue] ${job2.id}: installed, but the PKG was not deleted: ${error2.message}`);
        return 0;
      }
    }
    /**
     * The console's install service refuses a path on extended storage (0x80B2150F, PlayGo "invalid
     * content_uri"), so such a package is served from the app on 127.0.0.1 and installed by that
     * link, as PS5 PKG Manager does. Null when the package installs by its path as before.
     */
    async function serveFile(job2, path) {
      if (!path.startsWith("/mnt/ext") || typeof packages.proxy !== "function" || packages.proxyFiles !== true) return null;
      let served = null;
      try {
        const total = fs.stat(path)?.size;
        if (!total) return null;
        served = packages.proxy({ path, total, file: path.slice(path.lastIndexOf("/") + 1) });
        const response = await http.request(served.localUrl, { headers: { Range: `bytes=0-${PKG_PROBE_BYTES - 1}` }, followRedirects: false, maxBytes: 64 * 1024 });
        const head = response.status === 206 ? await response.text() : "";
        const identity = packageIdentity(head);
        if (!identity || identity.contentId === void 0) throw new Error(`the served link did not show a PKG header with its content ID (HTTP ${response.status})`);
        const probed = packages.proxyStats().find((item) => item.token === served.token)?.requests || 0;
        console.log(`[download-queue] ${job2.id}: installing ${path} through 127.0.0.1:${served.port}, link ${served.token.slice(0, 8)}`);
        return { ...served, contentId: identity.contentId, probed };
      } catch (error2) {
        console.log(`[download-queue] ${job2.id}: ${path} installs by its path, it could not be served: ${error2.message}`);
        if (served) packages.proxyRemove(served.token);
        return null;
      }
    }
    var SERVED_POLL_MS = 2e3;
    /** How long the console may take to start fetching a served package: its own queue may hold it behind others. */
    var SERVED_START_MS = 30 * 60e3;
    /** How long a console that has started may stop asking before the link is given up, as a download paused in its queue. */
    var SERVED_IDLE_MS = 10 * 60e3;
    /**
     * Waits until the console has fetched the whole served package, has stopped asking for it, or the
     * link is gone. True only when every byte was fetched, so the package may be deleted; false when it
     * was given up, which keeps the package. The app's own header probe is not the console starting.
     * A pause or cancel during the wait fails the install as it would while installing.
     */
    async function fetchedWhole(served) {
      let stopped = false;
      active2.task = { cancel: () => { stopped = true; } };
      while (!stopped) {
        let entry;
        try {
          entry = packages.proxyStats().find((item) => item.token === served.token);
        } catch {
          return false;
        }
        if (!entry) return false;
        if ((entry.unique ?? entry.delivered) >= entry.total) return true;
        if (entry.idleMs >= ((entry.requests || 0) > (served.probed || 0) ? SERVED_IDLE_MS : SERVED_START_MS)) {
          console.log(`[download-queue] the console stopped fetching link ${served.token.slice(0, 8)}; its package is kept`);
          return false;
        }
        await wait(SERVED_POLL_MS);
      }
      throw new Error("cancelled");
    }
    async function install(job2) {
      const paths = job2.packages ?? [job2.downloadDestination || job2.artifact.destination];
      const backport = (path) => /backport/i.test(path);
      const installed = [];
      let accepted = false;
      try {
        for (const path of [...paths.filter((path2) => !backport(path2)), ...paths.filter(backport)]) {
          job2.state = "installing";
          job2.written = 0;
          job2.total = null;
          job2.error = "";
          job2.message = "";
          change();
          const served = await serveFile(job2, path);
          const task = packages.install(served ? { url: served.localUrl, name: job2.title, contentId: served.contentId } : { path, name: job2.title });
          active2.task = task;
          const off = task.subscribe((progress) => {
            job2.written = progress.written || 0;
            job2.total = progress.total ?? null;
            emit2();
          });
          try {
            const end = await task.done;
            // The console took it and won't say when it is done with it, as with a PS4 update over its base
            // game: its file is still being read, so it stays. A served one tells by what was fetched.
            if (!served && end?.status === "accepted") {
              accepted = true;
              console.log(`[download-queue] ${job2.id}: ${path} was handed to the console, which does not say when it ends; the PKG is kept`);
            } else if (!served || await fetchedWhole(served)) installed.push(path);
          } catch (error2) {
            console.log(`[download-queue] install refused ${path}: ${consoleFailure(error2.message)}`);
            if (!backport(path) || paths.every(backport)) throw error2;
          } finally {
            off();
            if (served) packages.proxyRemove(served.token);
          }
        }
        job2.state = "installed";
        const freed = await deleteInstalled(job2, paths, installed);
        if (freed) job2.packagesDeleted = true;
        job2.message = accepted ? t("downloads.installAccepted") : freed ? t("downloads.installedFreed", { size: formatBytes(freed) }) : t("downloads.installed");
        notifications.show(t("downloads.notice.installed"), job2.title);
      } catch (error2) {
        job2.state = "installer-required";
        // Preserve the installer's actual error (issue #44), including a missing
        // payload loader on port 9021, rather than blaming the firmware version.
        job2.error = error2.message;
        job2.message = t("downloads.installFailed");
      }
      job2.bytesPerSecond = 0;
      delete job2.install;
      change();
    }
    const canInstall = () => Boolean(packages) && platform === "ps5";
    function refuseInstalled(game, release, reinstall) {
      const { state, installed } = installCheck(installedApps, game, release);
      if (state !== "same" && (state !== "unknown" || reinstall)) return;
      const label = versionLabel(installed.version);
      const already = label ? `Already installed (${label}).` : "Already installed.";
      if (state === "same") throw refusal(`${already} Uninstall it on the PS5 to download it again.`);
      throw refusal(`${already} This release does not name its version, so it may be the same game.`);
    }
    // PKG streaming (issue #50): a plain PKG goes by its link to the console's own download queue, which
    // installs it in the background, with Overdrive closed too, and with no copy on the drive first.
    // Archives and game images stay here, as does anything the console refuses: that downloads as before.
    // The format is read from the file's first bytes, since most sources name none ("binary").
    var STREAMABLE = ["pkg", "fpkg", "binary"];
    var PKG_PROBE_BYTES = 4096;
    var PS4_CONTENT_ID = /[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_\d{2}-[A-Z0-9]{16}/;
    /** What a package's first bytes say: null for anything but a PKG, and no `contentId` for a PS4 header that names none. */
    var packageIdentity = (head) => {
      const ps4 = head.startsWith("\x7FCNT");
      if (!ps4 && !head.startsWith("\x7FFIH")) return null;
      return { ps4, contentId: ps4 ? head.slice(0, 256).match(PS4_CONTENT_ID)?.[0] : "" };
    };
    // How long the console has to start fetching the link before the app leaves it to the console.
    var STREAM_WATCH_MS = streamWatchMs;
    // ... and for how many such waits in all, while it keeps asking for more of it.
    var STREAM_ROUNDS = 6;
    var STREAM_TAKEN_BYTES = 64 * 1024 * 1024;
    // How big the package is, from the range the host answered with: next to the internal drive's free
    // space, it is the one line that says whether the console had room to take the link at all.
    var packageSize = (headers) => Number(String(headers?.["content-range"] || "").split("/")[1]) || 0;
    async function packageHeaders(job2, url) {
      const original = job2.options?.url || url;
      const sameOrigin = webURL(original).origin.toLowerCase() === webURL(url).origin.toLowerCase();
      const headers = {...job2.options?.headers};
      if (!sameOrigin) for (const key of Object.keys(headers))
        if (/^(authorization|cookie|proxy-authorization)$/i.test(key)) delete headers[key];
      if (job2.options?.archive && archiveAuth)
        Object.assign(headers, await archiveAuth.headersFor(url));
      if (job2.options?.vikingSession && vikingAuth) Object.assign(headers, vikingAuth.headersFor(url));
      return headers;
    }
    // Tells one package from another by its first bytes (FNV-1a).
    var fingerprint = (text) => {
      let hash = 2166136261;
      for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
      return (hash >>> 0).toString(16);
    };
    async function pkgLink(job2, signal) {
      let url = job2.options.url;
      for (let hop = 0; hop < 5; hop++) {
        const requestHeaders = await packageHeaders(job2, url);
        const response = await http.request(url, { headers: { ...requestHeaders, Range: `bytes=0-${PKG_PROBE_BYTES - 1}` }, followRedirects: false, maxBytes: 64 * 1024, signal });
        const location = response.headers.location;
        if (response.status >= 300 && response.status < 400 && location) {
          const current = webURL(url);
          const next = location.startsWith('//') ? `${url.split(':')[0]}:${location}`
            : /^https?:\/\//i.test(location) ? location
            : location.startsWith('?') ? current.origin + current.path.split(/[?#]/)[0] + location
            : current.origin + (location.startsWith('/') ? location : current.path.split('?')[0].replace(/[^/]*$/, '') + location);
          webURL(next);
          if (url.startsWith('https:') && !next.startsWith('https:')) throw new Error('Package redirect downgraded HTTPS');
          url = next;
          continue;
        }
        // A host that ignores the range sends the whole file: the console's downloader needs ranges too.
        if (response.status !== 206) {
          console.log(`[download-queue] ${job2.id}: not streamed, the host answered ${response.status} instead of a range`);
          return null;
        }
        const head = await response.text();
        const identity = packageIdentity(head);
        // Said out loud: a silent decline leaves "downloading it here instead" with no reason next to it.
        if (!identity) {
          console.log(`[download-queue] ${job2.id}: not streamed, its first bytes are not a PKG`);
          return null;
        }
        if (identity.contentId === void 0) {
          console.log(`[download-queue] ${job2.id}: not streamed, its PS4 header names no content ID`);
          return null;
        }
        return { url, contentId: identity.contentId, head: fingerprint(head), kind: identity.ps4 ? "PS4" : "PS5", total: packageSize(response.headers), headers: response.headers,
          ...(Object.keys(requestHeaders).length ? {requestHeaders} : {}) };
      }
      return null;
    }
    // Why the console said no: its code is the only thing that names the cause, and its error arrives as
    // "Packages.install <url>: <reason> (0x<code>)". app.log cuts a line at 382 characters, so a signed
    // CDN link filled the line and both the reason and the code went missing exactly when they were
    // wanted (a Wolverine fPKG, 2026-10-25). The link is logged already, masked, on the line before.
    var consoleFailure = (message) => {
      const text = String(message || "");
      const code = text.match(/\(0x([0-9a-zA-Z]+)\)/)?.[1];
      // The frame says it as "Packages.install: <url>: <reason> (0x<code>)": the last piece before the
      // code is the reason, and reading it from there keeps a signed CDN link out of app.log's 382
      // characters, which are not enough for both.
      const parts = text.replace(/\(0x[0-9a-zA-Z]+\)\s*$/, "").split(": ");
      const reason = parts[parts.length - 1].replace(/https?:\/\/\S+/g, "").trim();
      return `code=0x${code || "none"}${reason ? ` ${reason}` : ""}`;
    };
    // What the console's own install has to work with: it installs to the internal drive, not to this
    // job's, and a full one is refused before anything is fetched.
    var internalFree = () => {
      try {
        return formatBytes(fs.diskUsage("/data").free);
      } catch {
        return "unknown";
      }
    };
    // Every link goes through the helper first when it runs (`helped`): it fetches on as many
    // connections as Overdrive, where the console opens one. Without it, ordinary public links are
    // offered directly, since the app's own server needs Overdrive open. Authenticated and
    // signed GET links always prefer the proxy, which can keep their origin request separate from AppInst:
    // the console asks a HEAD before it fetches, and a pre-signed link (Vikingfile's S3 storage) signs
    // only the GET it was made for, so the HEAD got 403 and the console refused it with 0x80B22403
    // whatever shape the link had (".pkg" on the end and a sorted query were tried and refused alike,
    // 2026-10-25). The app's link names the console's LAN address, which its queue treats as any other
    // origin (Pegasus DL+ serves its packages the same way), and 127.0.0.1 after it. The first shape the
    // console takes is the one it installs.
    var linkShapes = (link, helped = false, counted = false) => {
      // The PS5 cannot send custom headers. Signed GET-only URLs also need the
      // proxy to answer HEAD, so avoid an installation request known to fail.
      const authenticated = Object.keys(link.requestHeaders || {}).length > 0;
      const servable = (helper || typeof packages?.proxy === "function") && link.total;
      // A host that counts requests (TorBox) would refuse the console's own small ranges half way.
      const shapes = authenticated || counted && servable ? [] : [{ name: "as it came", url: link.url }];
      if (servable)
        shapes.push({ name: "through Overdrive", proxied: "url" }, { name: "through Overdrive on 127.0.0.1", proxied: "localUrl" });
      if (!authenticated && (helped || /[?&](?:X-Amz-Signature|X-Goog-Signature)=/i.test(link.url))) shapes.sort((a, b) => Number(!a.proxied) - Number(!b.proxied));
      return shapes;
    };
    // Overdrive's own link to the package, or null when it cannot serve one. The helper first: its link
    // keeps working once the app closes, which is the point of handing the package to the console. The
    // app's own server is the fallback (no loader on 9021, a helper that did not start), and then
    // Overdrive has to stay open until the console has it.
    var proxyLink = async (job2, link) => {
      const file = job2.release.filename || job2.title;
      // As many connections as the same download would open inside Overdrive.
      const connections = servedConnections(job2, link.url);
      if (helper) {
        try {
          return await helper.add({ url: link.url, total: link.total, file, connections, ...(link.requestHeaders ? {headers: link.requestHeaders} : {}) });
        } catch (error2) {
          console.log(`[download-queue] ${job2.id}: the package helper did not start (${error2.message}); serving it from the app, which has to stay open`);
        }
      }
      if (typeof packages?.proxy !== "function") return null;
      try {
        return { ...packages.proxy({ url: link.url, total: link.total, file, connections, ...(link.requestHeaders ? {headers: link.requestHeaders} : {}) }), background: false };
      } catch (error2) {
        console.log(`[download-queue] ${job2.id}: the app could not serve it to the console: ${error2.message}`);
        return null;
      }
    };
    // Stops serving a link. Not "forget": that one deletes a job's files and drops it from the queue, and
    // a second function of that name replaced it, so Delete removed nothing (2026-10-25).
    var unserve = (served) => served.background ? helper?.remove(served.token) : packages?.proxyRemove?.(served.token);
    // What the host answers: the console's refusal names no cause, and this is the response it would have
    // had in front of it. A one-byte range, because a host that serves 85 GB will not answer a plain
    // request at all ("response exceeds maxBytes", 2026-10-25).
    var describeHost = async (job2, url) => {
      const header = (response, key) => String(response?.headers?.[key] ?? "-").slice(0, 70);
      try {
        const response = await http.request(url, { headers: { Range: "bytes=0-0" }, maxBytes: 8 * 1024 });
        console.log(`[download-queue] ${job2.id}: the host answers ${response.status} to a one-byte range, ${header(response, "content-type")}, ${header(response, "content-range") || header(response, "content-length")} bytes, ${header(response, "content-disposition")}`);
        // A HEAD is what a downloader may ask before it fetches, and a pre-signed URL signs the method
        // it was made for: a 403 here would be a refusal no shape of the link can cure (2026-10-25).
        try {
          const head = await http.request(url, { method: "HEAD", maxBytes: 8 * 1024 });
          console.log(`[download-queue] ${job2.id}: the host answers ${head.status} to a HEAD, ${header(head, "content-length") || header(head, "content-range")} bytes, ${header(head, "etag")}`);
        } catch (error2) {
          console.log(`[download-queue] ${job2.id}: the HEAD failed: ${error2.message}`);
        }
        // Names only: a signed CDN's values alone are longer than the line app.log keeps.
        const mark = url.indexOf("?");
        if (mark > 0) console.log(`[download-queue] ${job2.id}: its query names ${url.slice(mark + 1).split("&").map(part => part.split("=")[0]).join(", ")}`);
      } catch (error2) {
        console.log(`[download-queue] ${job2.id}: a one-byte range of the host failed: ${error2.message}`);
      }
    };
    // One ask of the console: it either takes the link or says no.
    // `served` is Overdrive's own link when that is what is offered: its counters say whether the console
    // is still reading the package, which for a large one can outlast the watch.
    var handOver = async (job2, url, link, served = null) => {
      let task;
      const asks = async () => {
        if (!served) return { requests: 0, delivered: 0 };
        try {
          const items = served.background ? await helper.stats() : packages.proxyStats();
          const item = items.find((entry) => entry.token === served.token);
          return { requests: item?.requests || 0, delivered: item?.delivered || 0 };
        } catch {
          return served.asks || { requests: 0, delivered: 0 };
        }
      };
      // A link may be offered twice (LAN address, then 127.0.0.1): only this offer's reading counts.
      const start = await asks();
      if (served) served.asks = start;
      // How long the console took to say no: an immediate no never tried to fetch, a late one did.
      const asked = Date.now();
      const accepted = await new Promise((resolve) => {
        let settled = false, off = null, timer = null;
        const settle = (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          off?.();
          resolve(value);
        };
        try {
          task = packages.install({ url, name: job2.title, contentId: link.contentId });
        } catch (error2) {
          console.log(`[download-queue] ${job2.id}: the console was not asked: ${error2.message}`);
          settle(false);
          return;
        }
        active2.task = task;
        // Bytes confirm transfer. A native content ID confirms AppInst accepted
        // the request even if it is waiting in the system queue; silence does not.
        off = task.subscribe((progress) => {
          if (progress.written > 0) settle(true);
        });
        if (settled) off();
        task.done.then(() => settle(true), (error2) => {
          const text = String(error2?.message || "");
          const why = consoleFailure(text);
          // The app stops the task itself once the console has taken the link: that is not a failure,
          // and neither is a task closed without a code of its own ("the installer stopped answering",
          // which is the app letting go of it, logged after every accepted link, 2026-10-25).
          if (!/cancel/i.test(text) && !(settled && why.startsWith("code=0xnone"))) console.log(settled
            ? `[download-queue] ${job2.id}: the install failed after the console took the link: ${why}`
            : `[download-queue] ${job2.id}: the console refused the link after ${Date.now() - asked} ms: ${why}`);
          settle(false);
        });
        const watchOver = async () => {
          const confirmed = task.snapshot.state === "installing" && Boolean(task.snapshot.contentId);
          if (!confirmed) {
            const before = served?.asks, now = await asks();
            if (settled) return;
            if (served) served.asks = now;
            const waited = Date.now() - asked, read = now.delivered - start.delivered;
            // Far more than the headers and icons it checks first: the console is downloading the package,
            // whatever AppInst has answered. GTA VI was read at 9 MB/s in one long request while the app
            // gave up on it and took the link away (2026-12-28).
            if (served && read >= STREAM_TAKEN_BYTES && job2.state !== "pausing") {
              console.log(`[download-queue] ${job2.id}: no AppInst confirmation after ${waited} ms, but the console read ${formatBytes(read)}: it is downloading it`);
              settle(true);
              return;
            }
            // Stopping an install the console is still reading for makes it refuse the next offer too.
            if (served && (now.requests > before.requests || now.delivered > before.delivered) && waited < STREAM_WATCH_MS * STREAM_ROUNDS && job2.state !== "pausing") {
              console.log(`[download-queue] ${job2.id}: the console is still reading the package after ${waited} ms (${now.requests} requests, ${formatBytes(read)})`);
              timer = setTimeout(watchOver, STREAM_WATCH_MS);
              return;
            }
            console.log(`[download-queue] ${job2.id}: no AppInst confirmation within ${waited} ms${served ? `, ${now.requests} requests of the console so far, ${formatBytes(read)}` : ""}`);
          }
          settle(confirmed);
        };
        if (!settled) timer = setTimeout(watchOver, STREAM_WATCH_MS);
      });
      return { task, accepted };
    };
    async function streamed(job2, signal) {
      const options = job2.options;
      const format = String(job2.release.format || "binary").toLowerCase();
      if (!canInstall() || job2.streamTried || job2.written || job2.output || !STREAMABLE.includes(format) || !options?.url || options.pieces) return false;
      // A part file means this job already began downloading here: the console would start from zero.
      if (fs.exists(`${job2.downloadDestination}.part`)) {
        console.log(`[download-queue] ${job2.id}: not streamed, it already has a part file here`);
        return false;
      }
      // The player asked for it in Overdrive, with pause, resume and the install at the end.
      if (job2.streamMode === "here") {
        console.log(`[download-queue] ${job2.id}: downloading it in Overdrive, as asked`);
        return false;
      }
      let link;
      try {
        link = await pkgLink(job2, signal);
      } catch (error2) {
        if (!signal.aborted) console.log(`[download-queue] ${job2.id}: not streamed, its first bytes were not read: ${error2.message}`);
        return false;
      }
      if (!link) return false;
      job2.streamTried = true;
      job2.streaming = true;
      job2.state = "installing";
      job2.written = 0;
      job2.message = "";
      change();
      console.log(`[download-queue] ${job2.id}: a ${link.kind} PKG${link.total ? ` of ${formatBytes(link.total)}` : ""}, handed to the console's downloads${link.contentId ? ` as ${link.contentId}` : ""}: ${linkForLog(link.url)}`);
      // How the host served the bytes the console was offered: the same line for a link it takes and one
      // it refuses is the only way to see what the two hosts do differently (2026-10-25).
      console.log(`[download-queue] ${job2.id}: the host serves it as ${String(link.headers?.["content-type"] || "-").slice(0, 60)}, ${String(link.headers?.["content-disposition"] || "-").slice(0, 90)}`);
      // The install goes to the internal drive: a full one is a refusal that looks like any other.
      console.log(`[download-queue] ${job2.id}: internal drive free ${internalFree()}`);
      const counted = countsRequests({ url: link.url }, job2.viaTorbox);
      const readAhead = Boolean(helper && link.total);
      let task = null, accepted = false, taken = null, served;
      if (readAhead) served = await proxyLink(job2, link);
      const shapes = linkShapes(link, served?.background === true, counted);
      for (let attempt = 0; attempt < shapes.length && !accepted && job2.state !== "pausing"; attempt++) {
        const shape = shapes[attempt];
        // Served once, offered on each address: a console without a LAN address skips that one.
        if (shape.proxied && served === void 0) served = await proxyLink(job2, link);
        if (shape.proxied && !served) continue;
        const url = shape.proxied ? served[shape.proxied] : shape.url;
        if (!url) continue;
        // The app's own link names no secret: it goes to app.log whole.
        if (attempt) console.log(`[download-queue] ${job2.id}: offered it again ${shape.name} to the console: ${shape.proxied ? url : linkForLog(url)}`);
        const answer = await handOver(job2, url, link, shape.proxied ? served : null);
        task = answer.task;
        accepted = answer.accepted;
        if (accepted) taken = shape;
        else if (attempt === 0) await describeHost(job2, url);
        if (!accepted && task) {
          task.cancel();
          await task.done.catch(() => {});
          task = null;
        }
      }
      delete job2.streaming;
      // The console goes on by itself with what it took: the app stops listening, and waits until the
      // installer has let go, since it takes one package at a time (the next one, or this one's
      // download here, would be turned away).
      if (task) {
        task.cancel();
        await task.done.catch(() => {});
      }
      // A link the console never took is not served.
      if (served && !taken?.proxied) void unserve(served);
      if (job2.state === "pausing") return true;
      if (!accepted) {
        job2.state = "resolving";
        job2.written = 0;
        change();
        console.log(`[download-queue] ${job2.id}: downloading it here instead`);
        return false;
      }
      console.log(`[download-queue] ${job2.id}: the console took it ${taken.name}`);
      job2.state = "installed";
      job2.streamed = true;
      job2.written = job2.total || 0;
      job2.bytesPerSecond = 0;
      // Served by the app, the console's download lasts as long as the app does, or until a later
      // session serves it again from what is kept here.
      if (taken.proxied) {
        job2.proxied = true;
        job2.proxy = { token: served.token, port: served.port, origin: link.url, total: link.total, file: job2.release.filename || job2.title, since: Date.now(), background: Boolean(served.background), contentId: link.contentId, head: link.head };
        if (served.background) tellExpiry(job2, served.token);
        watch(job2.id, served.background ? "helper" : "app");
        watchServing();
      }
      job2.message = t(!taken.proxied ? "downloads.streamed" : served.background ? "downloads.streamedBackground" : "downloads.streamedProxy");
      notifications.show(t("downloads.notice.streamed"), job2.title);
      return true;
    }
    // The link behind a package the console is downloading has expired: a new one, from the source or from
    // the browser's check (`captured`), takes its place on the same address, once its first bytes and size
    // say it is the same file. Nothing is handed over again; the player resumes it in the PS5's Downloads.
    // It does not wait for the queue's turn: a captured link would expire behind a long download.
    async function reconnectLink(job2, captured) {
      const proxy = job2.proxy;
      const kept = () => jobs.includes(job2);
      const signal = cancellation().signal;
      job2.reconnecting = true;
      delete proxy.refusal;
      job2.state = "installed";
      job2.error = "";
      job2.message = t("downloads.reconnecting");
      change();
      let outcome = "downloads.reconnectFailed";
      try {
        if (captured) job2.options = captured;
        else {
          const { viaTorbox, ...resolved } = await sources.resolve(job2.release, sourceOptions(job2, signal));
          job2.viaTorbox = viaTorbox === true;
          job2.options = { ...resolved, rejectHtml: true };
        }
        delete job2.directURL;
        if (archiveAuth?.enabled?.() && archiveAuth.isArchive(job2.release.browserUrl || job2.release.url || "")) job2.options.archive = true;
        const link = await pkgLink(job2, signal);
        if (!kept()) return;
        if (link) {
          const same = link.total === proxy.total && (proxy.contentId === void 0 || proxy.contentId === link.contentId) && (!proxy.head || proxy.head === link.head);
          if (!same) {
            console.log(`[download-queue] ${job2.id}: the new link is another file (${link.total} bytes, not ${proxy.total}); the console's download keeps the old one`);
            outcome = "downloads.reconnectOther";
          } else {
            const request = { url: link.url, total: proxy.total, file: proxy.file, token: proxy.token, connections: servedConnections(job2, link.url), ...(link.requestHeaders ? {headers: link.requestHeaders} : {}) };
            const again = proxy.background ? await helper.add(request) : packages.proxy({ ...request, port: proxy.port });
            if (!kept()) return;
            if (again.port !== proxy.port) {
              console.log(`[download-queue] ${job2.id}: served on port ${again.port}, not ${proxy.port}: the console's download cannot reconnect`);
              outcome = "downloads.reconnectOther";
            } else {
              console.log(`[download-queue] ${job2.id}: the console's download has a new link: ${linkForLog(link.url)}`);
              delete proxy.expired;
              proxy.origin = link.url;
              proxy.since = Date.now();
              if (proxy.background) tellExpiry(job2, again.token);
              watch(job2.id, proxy.background ? "helper" : "app");
              outcome = "downloads.reconnected";
            }
          }
        }
      } catch (error2) {
        if (!kept()) return;
        const page = error2 instanceof BrowserRequired && (error2.url || job2.release.browserUrl || job2.release.url);
        if (page) {
          job2.state = "awaiting-browser";
          job2.browserUrl = page;
          outcome = "";
        } else console.log(`[download-queue] ${job2.id}: no new link: ${error2.message}`);
      } finally {
        delete job2.reconnecting;
        if (kept()) {
          job2.total = proxy.total;
          job2.message = outcome && t(outcome);
          // Overdrive Link says how it ended too.
          if (outcome === "downloads.reconnectFailed") proxy.refusal = "failed";
          else if (outcome === "downloads.reconnectOther") proxy.refusal = "other";
          change();
          watchServing();
        }
      }
    }
    // Leaves a reconnection that waits for the browser: the package is still the console's.
    function keepExpired(job2) {
      stopCapture(job2);
      job2.state = "installed";
      job2.error = "";
      job2.message = t("downloads.linkExpired");
      change();
    }
    const awaitsReconnect = (job2) => job2.state === "awaiting-browser" && Boolean(job2.proxy?.expired);
    async function execute(job2) {
      let task;
      let unsubscribe;
      if (job2.install) {
        try {
          await install(job2);
        } finally {
          active2 = null;
          pump();
        }
        return;
      }
      try {
        active2.cancel = cancellation();
        const signal = active2.cancel.signal;
        job2.state = "resolving";
        job2.error = "";
        change();
        if (job2.release.parts) {
          await executeSet(job2, signal);
          return;
        }
        job2.downloadDestination || (job2.downloadDestination = job2.artifact.destination);
        if (job2.routing) finishRouting(job2);
        if (!job2.options) {
          if (job2.release.manifestUrl) {
            const response = await http.request(job2.release.manifestUrl, { maxBytes: 4 * 1024 * 1024, signal });
            if (!response.ok) throw new Error(`Manifest HTTP ${response.status}. Choose another source or retry.`);
            job2.options = formats.manifest(await response.json());
          } else {
            if (!job2.release.url && !job2.release.browserUrl) throw new Error("This release has no download URL.");
            // A pasted link may come from a service of the user's own (a qBittorrent's WebUI), whose
            // file is behind its password: the release carries the headers for it (link-download.js).
            const { viaTorbox, ...resolved } = await sources.resolve(job2.release, sourceOptions(job2, signal));
            job2.viaTorbox = viaTorbox === true;
            job2.options = {
              ...resolved,
              rejectHtml: true,
              // A source that reads its file's real length (FileKeeper) outweighs the catalog's.
              expectedBytes: resolved.expectedBytes || job2.release.sizeBytes || void 0,
              sha256: job2.release.sha256 || void 0
            };
            delete job2.directURL;
          }
          job2.total = job2.options.expectedBytes || null;
          change();
        }
        // Archive.org's restricted items need the account's cookies (archive-account.js). The flag
        // stays on the job; the cookies themselves go on the transfer alone, never into the queue.
        if (job2.options) {
          if (archiveAuth?.enabled?.() && archiveAuth.isArchive(job2.release.browserUrl || job2.release.url || "")) job2.options.archive = true;
          else delete job2.options.archive;
        }
        if (job2.state === "pausing") return;
        if (await streamed(job2, signal) || job2.state === "pausing") return;
        const root2 = storageIdentity(job2);
        if (!job2.rootIdentity) {
          job2.rootIdentity = root2;
          change();
        }
        const held = Math.max(job2.written, fs.stat(`${job2.downloadDestination}.part`)?.size || 0);
        if (!fs.exists(job2.downloadDestination) && fs.diskUsage(job2.root).free < stillNeeded({ ...job2, written: held }) + MARGIN2)
          throw new Error("Not enough space on the selected drive. Free space and retry.");
        fs.mkdir(job2.artifact.directory, { recursive: true });
        active2.transferring = true;
        const rangeBytes = fs.exists(job2.downloadDestination + ".part")
          ? job2.checkpointRangeBytes || job2.options.rangeBytes || 16 * 1024 * 1024
          : freshRangeBytes(job2.options, job2.viaTorbox);
        if (job2.options.rangeBytes !== rangeBytes || job2.checkpointRangeBytes !== rangeBytes) {
          job2.options.rangeBytes = job2.checkpointRangeBytes = rangeBytes;
          change();
        }
        // The account's cookies and the node the archival link redirects to are added to this
        // transfer alone (archive-account.js): a custom header turns redirects off, so the node is
        // resolved here, and the job keeps the archival URL for the next launch.
        let transfer = job2.options;
        if (job2.options.archive) {
          const source = job2.options.url || job2.release.url;
          const headers = { ...job2.options.headers, ...await archiveAuth.headersFor(source) };
          const url = await archiveAuth.resolve(source, headers, signal);
          transfer = { ...job2.options, url, headers };
          if (url !== source) {
            let host = "its node";
            try {
              host = webURL(url).host;
            } catch {}
            console.log(`[download-queue] ${job2.id}: Archive.org serves it from ${host}`);
          }
        }
        // A VikingFile link that wants the account's session: added here, never saved (viking-account.js).
        if (job2.options.vikingSession && vikingAuth)
          transfer = { ...transfer, headers: { ...transfer.headers, ...vikingAuth.headersFor(transfer.url) } };
        // Archive.org's nodes shed parallel ranges when many arrive together (an HTTP 503 reads as
        // "Server is busy"): four connections there, the sixty-four the other hosts take.
        // 1.1.5 test: restore the pre-service host policy, including in the background.
        const connections = Math.min(maxConnections(), job2.options.archive ? 4 : downloadConnections(transfer, job2.viaTorbox));
        task = downloads.enqueue({ ...transfer, rejectHtml: true, mirrors: void 0, connections, adaptive: true, rangeBytes: job2.options.rangeBytes, destination: job2.downloadDestination, storageRoot: job2.root, recoverCompleted: true });
        active2.task = task;
        const stalled = stallWatch(job2, task);
        const throttled = throttleWatch(job2, task);
        let throughputLogged = Date.now();
        unsubscribe = task.subscribe((progress) => {
          if (job2.state === "pausing") return;
          if (ACTIVE.includes(progress.state)) job2.state = progress.state;
          if (!throttled(progress)) stalled(progress);
          const completedBytes = progress.completedBytes ?? progress.written ?? 0;
          if (completedBytes > 0 || !job2.written) job2.written = completedBytes;
          job2.total = progress.total ?? job2.total;
          job2.received = progress.received || 0;
          job2.connections = progress.connections || 0;
          job2.bytesPerSecond = progress.bytesPerSecond || 0;
          if (progress.state === "downloading" && Date.now() - throughputLogged >= THROUGHPUT_LOG_MS) {
            throughputLogged = Date.now();
            console.log(throughputLine(job2, progress));
          }
          if (job2.written > 0) {
            delete job2.adopted;
            // Receiving again: a later refusal may sign in again (archive-account.js).
            delete job2.reauthTried;
          }
          if (++ticks % 20 === 0) {
            delete job2.launches;
            try {
              save({ sync: false });
            } catch (error2) {
              job2.error = `Queue save failed: ${error2.message}`;
              task.cancel();
            }
            if (["extraction-required", "downloaded"].includes(job2.artifact.nextAction)) checkHeaders(job2, `${job2.downloadDestination}.part`, task);
          }
          emit2();
        });
        await task.done;
        // A "binary" source is what its headers say it is: those it must have (finishedHeaders).
        if (job2.artifact.nextAction === "downloaded") route(job2, archives?.inspect && await (job2.release.format === "binary" ? finishedHeaders : optionalHeaders)(archives, [job2.downloadDestination], "downloaded"));
        else await unmaskArchive(job2);
        job2.state = job2.artifact.nextAction === "shadowmount" ? "downloaded" : job2.artifact.nextAction === "downloaded" ? "file-downloaded" : job2.artifact.nextAction;
        job2.written = job2.total || job2.written;
        job2.bytesPerSecond = 0;
        if ((job2.artifact.nextAction === "extraction-required" || job2.output) && archives) await extract(job2, [job2.downloadDestination]);
        delete job2.reresolved;
        notifications.show(t("downloads.notice.complete"), job2.title);
        if (job2.state === "installer-required" && canInstall()) await install(job2);
      } catch (error2) {
        console.log("[download-queue] transfer stopped:", error2.message);
        // Stopped by stallWatch: it starts over at once, as Pause and Resume would.
        if (active2.restarting && job2.state !== "pausing" && !job2.cancelling) {
          job2.state = "queued";
          job2.error = "";
          return;
        }
        const cooldown = job2.state !== "pausing" && !job2.cancelling && cooldownBehind(job2, error2);
        if (cooldown) {
          if (coolDown(job2, cooldown)) return;
          error2 = new SourceCooldown(cooldown);
        }
        // The engine words every 401/403 as a possible browser check; from Archive.org it is a
        // restricted or removed item, so it reads as a dead link — unless the account's session
        // expired: that signs in again once, then retries from the archival URL (the node may have
        // changed). The cookies are not the file's problem, so a second refusal stays a dead link.
        const refused = archiveRefusal(job2.parts ? job2.currentSource : job2.release, cause(error2.message));
        if (refused && job2.options?.archive && archiveAuth && !job2.reauthTried) {
          job2.reauthTried = true;
          try {
            await archiveAuth.refresh();
            delete job2.options;
            job2.error = "";
            job2.state = "queued";
            active2.restarting = true;
            console.log(`[download-queue] ${job2.id}: Archive.org refused the session (HTTP ${refused}); signed in again, retrying`);
            return;
          } catch (failure) {
            console.log(`[download-queue] ${job2.id}: Archive.org sign-in failed: ${failure.message}`);
            error2 = new Error(`Archive.org sign-in failed: ${failure.message}`);
          }
        } else if (refused) error2 = new Error(`Source unavailable: HTTP ${refused}. Choose another source.`);
        // A link captured from the browser may wait in the queue past its life: refused before a byte
        // was written, it asks for the page's check again instead of reading as a dead source.
        const unwritten = !(job2.parts ? job2.parts[job2.partIndex]?.written : job2.written);
        const expired = !refused && job2.capturedLink && unwritten && /HTTP (?:401|403|404|410)/.test(cause(error2.message));
        if (expired) console.log("[download-queue] the captured link expired while queued; asking for the check again");
        const browser = !refused && (expired || error2 instanceof BrowserRequired || /browser verification required/i.test(cause(error2.message)));
        const retried = job2.state !== "pausing" && !job2.cancelling && browser && active2.transferring && reresolve(job2);
        // A source that fails stays failed: the player picks another (the automatic switch to an
        // "equivalent" source was removed on 2026-10-16 at the user's request).
        // A file of the player's TorBox account has no page to open: refused with fresh links too, it is gone.
        const cloudGone = !retried && browser && cloudFile(job2.release.url);
        if (cloudGone) job2.error = "HTTP 403 from TorBox.";
        // FileKeeper's gateway refuses the browser as it does the app: no page to open either. A link the
        // browser captured before goes with the refusal, so Retry asks the site's form for a new one.
        const pageless = !retried && browser && !cloudGone && neverBrowser(job2.parts ? job2.currentSource : job2.release);
        if (pageless) {
          job2.error = FILEKEEPER_FAILED;
          delete job2.capturedLink;
          delete job2.options;
          if (job2.parts) delete job2.parts[job2.partIndex].options;
        }
        if (!retried && job2.state !== "pausing") {
          job2.state = browser && !cloudGone && !pageless ? "awaiting-browser" : "failed";
          job2.error || (job2.error = job2.adopted && STALE_PARTIAL.test(cause(error2.message)) ? ADOPTED : error2.message);
          if (browser && !cloudGone && !pageless) {
            delete job2.capturedLink;
            if (expired) job2.error = "The captured link expired while it waited in the queue. Open the source and pass its check again.";
            job2.browserUrl = (expired ? null : error2.url) || job2.currentSource?.browserUrl || job2.currentSource?.url || job2.release.browserUrl || job2.release.url;
            delete job2.options;
            if (job2.parts) delete job2.parts[job2.partIndex].options;
          } else if (!job2.cancelling) notifications.show(t("downloads.notice.failed"), job2.title);
        }
      } finally {
        unsubscribe?.();
        if (job2.state === "pausing") job2.state = "paused";
        if (COMPLETE.includes(job2.state)) delete job2.launches;
        const restarted = active2.restarting && job2.state === "queued";
        active2 = null;
        // A cancelled download's files are deleted after the queue moves on: deleting tens of GB from a
        // USB drive can take long, and the next download sat "queued" at 0 MB the whole time.
        if (job2.cancelling) void forgetCancelled(job2);
        try {
          change();
        } catch (error2) {
          job2.error = `Queue save failed: ${error2.message}`;
          emit2();
        }
        pump(restarted ? job2 : void 0);
      }
    }
    // archive headers can take minutes with disk writes -- never synchronously inspect
    // them during download even if the native worker is failing, or if host doesn't support ABI v19
    const headers = (sources, why) => inspectHeaders(archives, sources, why);
    const inspections = /* @__PURE__ */ new WeakMap();
    const checking = /* @__PURE__ */ new WeakSet();
    // While the file downloads, so a refused archive stops early; the download goes on meanwhile. A
    // result that comes once the transfer has ended is left to the check after it.
    function checkHeaders(job2, path, task) {
      const tries = inspections.get(job2) || 0;
      if (job2.inspected || checking.has(job2) || tries >= 3 || !archives?.inspectAsync || archives.supportsAsyncInspection === false || !(job2.written > 0)) return;
      inspections.set(job2, tries + 1);
      checking.add(job2);
      headers([path], "while downloading").then(({ kind, refusal, title }) => {
        if (!kind || ["completed", "failed", "cancelled"].includes(task.snapshot.state)) return;
        job2.inspected = kind;
        noteTitle(job2, title);
        if (refusal) {
          job2.error = refusal;
          task.cancel();
        }
      }, (error2) => console.log(`[download-queue] header check failed: ${error2.message}`)).finally(() => checking.delete(job2));
    }
    // `found`: the finished file's headers, or nothing without the archives module.
    function route(job2, found) {
      if (!found) return;
      const { kind, refusal, title } = found;
      if (refusal) throw new Error(refusal);
      noteTitle(job2, title);
      // A source listed without a format is kept only for what its headers turn out to be: when they
      // are none Overdrive knows, the host sent something else, usually a web page. Leaving it as a
      // downloaded ".binary" (issue #8) told the user nothing. Only a small file reads as one, though:
      // gigabytes the headers don't name are still the game, in a format not checked (issue #24).
      // A pasted link is the user's own file, not a catalog entry: whatever it is, it is kept.
      if (!kind && !job2.release.link && job2.release.format === "binary" && (fs.stat(job2.downloadDestination)?.size || 0) < WEB_PAGE_BYTES) throw new Error("Not a game file: the host sent something else.");
      const named = kind ? null : namedKind(job2);
      if (!kind && !named) return;
      if (named) console.log(`[download-queue] headers name no format; the file's name says ${named}`);
      const artifact2 = formats.detected(job2.release, job2.root, kind || named);
      if (artifact2.nextAction === "extraction-required") {
        job2.artifact = { ...job2.artifact, format: kind, nextAction: artifact2.nextAction };
        return;
      }
      if (fs.exists(artifact2.destination)) throw new Error("Destination already exists. Choose another release or inspect the existing file.");
      fs.mkdir(artifact2.directory, { recursive: true });
      job2.routing = artifact2;
      change();
      finishRouting(job2);
    }
    // A source listed as a game image or a PKG can turn out to be an archive holding it (issue #232): left
    // under the listed name ShadowMount+ cannot mount it and the console refuses to install it. It moves
    // to the archives folder under what it really is, and is extracted like any other. Only an archive is
    // moved: a header check that fails, or names anything else, leaves the file as the catalog lists it.
    async function unmaskArchive(job2) {
      if (!["shadowmount", "installer-required"].includes(job2.artifact.nextAction) || !archives?.inspectAsync || !formats.archives) return;
      const found = await optionalHeaders(archives, [job2.downloadDestination], `listed as ${job2.artifact.format}`);
      if (!formats.archives.includes(found?.kind)) return;
      const filename = job2.downloadDestination.split("/").pop().replace(/\.(?:ffpkg|exfat|ffpfsc?|f?pkg)$/i, "");
      const artifact2 = formats.detected({ filename }, job2.root, found.kind);
      if (fs.exists(artifact2.destination)) throw new Error("Destination already exists. Choose another release or inspect the existing file.");
      console.log(`[download-queue] ${job2.id}: listed as ${job2.artifact.format}, but it is a ${found.kind} archive: extracting it`);
      fs.mkdir(artifact2.directory, { recursive: true });
      job2.routing = artifact2;
      change();
      finishRouting(job2);
      if (found.refusal) throw new Error(found.refusal);
    }
    // A game image or package whose first bytes the header check does not know (a .ffpfsc that does
    // not open on "PFSC", a PS5 package) would stay a ".binary" ShadowMount+ never sees (issues #24,
    // #42). Its name still tells: the one the host gave it, the link's own path, else the format the
    // same link has in another listing of this game. Archives are left to their headers, which name
    // every kind Overdrive extracts.
    function namedKind(job2) {
      const kinds = [...formats.images, "pkg", "fpkg"];
      const kindOf = (name) => {
        const lower = String(name || "").toLowerCase().replace(/[?#].*$/, "");
        const found = kinds.find((kind) => lower.endsWith(`.${kind}`));
        return found === "fpkg" ? "pkg" : found;
      };
      const segments = (url) => {
        try {
          return webURL(url).path.replace(/[?#].*$/, "").split("/").map((part) => {
            try {
              return decodeURIComponent(part);
            } catch {
              return part;
            }
          });
        } catch {
          return [];
        }
      };
      const fromName = kindOf(job2.fileName) || [job2.options?.url, job2.release.url].flatMap(segments).map(kindOf).find(Boolean);
      if (fromName) return fromName;
      if (!releasesOf) return null;
      const urls = new Set([job2.release.url, job2.release.browserUrl].filter(Boolean));
      const listed = releasesOf(job2.gameId).flatMap((release) => release.parts ? release.parts.flatMap((part) => part.sources) : [release]);
      return listed.filter((item) => urls.has(item.url) || urls.has(item.browserUrl)).map((item) => kindOf(`.${item.format}`) || kindOf(item.filename)).find(Boolean) || null;
    }
    function finishRouting(job2) {
      const from = job2.downloadDestination, to = job2.routing.destination;
      if (fs.exists(from)) fs.rename(from, to);
      if (fs.exists(`${from}.complete`)) fs.rename(`${from}.complete`, `${to}.complete`);
      job2.artifact = job2.routing;
      job2.downloadDestination = to;
      delete job2.routing;
      change();
    }
    // A dump can hold its game beside a patch, an update or an optional backport, each a folder with
    // its own eboot.bin (issue #76). gameFolder follows a lone folder down and takes it whatever its
    // name: a backported game's folder is often named so, and a merged dump "(Base + Update)". When
    // it gives up beside a second folder, every folder holding a game is listed. One is taken as it
    // was before (unless named a patch or an update); among several, patches, updates and backports
    // are left out by the names below the folder that holds them all (it may name a backport for
    // every one of them), then the chosen game's title id decides. Only one left is taken, else
    // nothing moves.
    var PATCH_FOLDER = /(?:^|[-_ .(\[])(?:patch|update|upd)(?:$|[-_ .)\]\d])/i;
    var BACKPORT_FOLDER = /(?:^|[-_ .(\[])backport(?:$|[-_ .)\]\d])/i;
    function gameFolders(output) {
      const found = [];
      const queue = [{ path: output, depth: 0 }];
      for (let visited = 0; queue.length && visited < 2e3 && found.length < 16; visited++) {
        const { path, depth } = queue.shift();
        if (fs.exists(`${path}/eboot.bin`) && fs.exists(`${path}/sce_sys/param.json`)) {
          found.push(path);
          continue;
        }
        if (depth >= 6) continue;
        let children;
        try {
          children = fs.readDir(path).filter((entry2) => entry2.isDirectory && !entry2.name.startsWith(".ps5-react"));
        } catch {
          continue;
        }
        for (const child of children) queue.push({ path: `${path}/${child.name}`, depth: depth + 1 });
      }
      return found;
    }
    function findGame(job2, output) {
      const lone = gameFolder(output);
      if (lone) return { folder: lone, beside: false };
      const found = gameFolders(output);
      const shown = (path) => path.slice(output.length) || "/";
      if (found.length) console.log(`[download-queue] game folders in ${output}: ${found.map(shown).join(", ")}`);
      const name = (path) => path.slice(path.lastIndexOf("/") + 1);
      let games;
      if (found.length > 1) {
        const parts = found.map((path) => path.split("/"));
        let shared = 0;
        while (parts.every((list) => shared < list.length - 1 && list[shared] === parts[0][shared])) shared++;
        const supplemental = (list) => list.slice(shared).some((segment) => PATCH_FOLDER.test(segment) || BACKPORT_FOLDER.test(segment));
        games = found.filter((path, index) => !supplemental(parts[index]));
      } else games = found.filter((path) => !PATCH_FOLDER.test(name(path)));
      const titled = games.filter((path) => String(titleIn(path) || "").toUpperCase() === String(job2.titleId || "").toUpperCase());
      if (titled.length) games = titled;
      if (games.length !== 1) {
        if (found.length) console.log(`[download-queue] none of them is plainly the game; left where they were extracted`);
        return { folder: null, beside: false };
      }
      console.log(`[download-queue] taking ${shown(games[0])} as the game`);
      return { folder: games[0], beside: true };
    }
    function gameFolder(output) {
      for (let depth = 0; depth <= 16; depth++) {
        if (fs.exists(`${output}/eboot.bin`) && fs.exists(`${output}/sce_sys/param.json`)) return output;
        let children;
        try {
          children = fs.readDir(output).filter((entry2) => entry2.isDirectory && !entry2.name.startsWith(".ps5-react"));
        } catch {
          return null;
        }
        if (children.length !== 1) return null;
        output = `${output}/${children[0].name}`;
      }
      return null;
    }
    // The extractor writes files 0666, without execute: ShadowMount mounts the folder, but its
    // eboot.bin won't launch (CE-107750-0, issue #11) until everything is opened up, as the updater
    // does for Overdrive's own folder. A frame every 256 entries keeps a large game from stalling the UI.
    async function openUp(path) {
      let count = 0;
      const visit = async (dir2) => {
        fs.chmod(dir2, 511);
        for (const entry2 of fs.readDir(dir2)) {
          if (++count % 256 === 0) await wait(0);
          if (entry2.isDirectory) await visit(`${dir2}/${entry2.name}`);
          else fs.chmod(`${dir2}/${entry2.name}`, 511);
        }
      };
      try {
        await visit(path);
      } catch (error2) {
        console.log("[download-queue] permissions not opened up:", error2.message);
      }
    }
    function extraction(job2, files) {
      if (!archives) throw new Error("Archive extraction requires the updated PS5 React runtime.");
      if (releasesOf) {
        const stored2 = job2.release.parts ? job2.release.parts.flatMap((part) => part.sources) : [job2.release];
        const current = releasesOf(job2.gameId).flatMap((release) => release.parts ? release.parts.flatMap((part) => part.sources) : [release]);
        for (const source2 of stored2) {
          const match = current.find((item) => item.url && item.url === source2.url && item.browserUrl === source2.browserUrl);
          if (source2.archivePassword == null && match?.archivePassword) source2.archivePassword = match.archivePassword;
        }
      }
      const password = archivePassword(job2.release);
      storageIdentity(job2);
      const directory2 = `${job2.root}/downloads/extracted`;
      fs.mkdir(directory2, { recursive: true });
      job2.output || (job2.output = `${directory2}/${folderName(job2.release)}`);
      if (job2.publishTo && fs.exists(job2.publishTo)) job2.output = job2.publishTo;
      return {
        sources: files,
        destination: job2.output,
        ...password !== void 0 ? { password } : {},
        maxBytes: fs.exists(job2.output) ? 1024 ** 4 : Math.min(1024 ** 4, Math.max(1, fs.diskUsage(job2.root).free - MARGIN2))
      };
    }
    const STREAM_FAILURE = /RAR worker|Only a RAR set|extraction thread|archive task is already running|^RAR extraction failed|^Extraction cancelled/;
    async function forgetPart(job2, error2) {
      const part = job2.parts?.[Number(INCOMPLETE_PART.exec(error2.message)?.[1]) - 1];
      if (!part) return false;
      try {
        await Promise.all(["", ".complete"].map((suffix) => fs.removeAsync(part.destination + suffix)));
      } catch (failure) {
        console.log("[download-queue] incomplete volume not deleted:", failure.message);
        return false;
      }
      part.completed = false;
      part.written = 0;
      delete part.options;
      return true;
    }
    async function extract(job2, files, streamed) {
      const options = extraction(job2, files);
      const downloaded = { written: job2.written, total: job2.total };
      let estimate = files.reduce((sum, path) => sum + (fs.stat(path)?.size || 0), 0) || null;
      // The archive's own size stands in for what it unpacks to until the engine reads that from its headers.
      // Games unpack to far more (issue #54: a 107.9 GB set to over 160 GB): past the guess the row counts
      // what is written, with no total, instead of holding at 99%.
      let guessed = true;
      job2.state = "extracting";
      job2.extractedFiles = 0;
      job2.written = 0;
      job2.total = estimate;
      job2.bytesPerSecond = 0;
      change();
      let sample = { at: Date.now(), bytes: 0 };
      const report = (bytes) => {
        const now = Date.now();
        if (guessed && estimate && bytes > estimate * 0.99) job2.total = estimate = null;
        job2.written = estimate ? Math.min(bytes, estimate * 0.99) : bytes;
        if (now - sample.at >= 1e3) {
          const speed = (bytes - sample.bytes) * 1e3 / (now - sample.at);
          job2.bytesPerSecond = job2.bytesPerSecond ? job2.bytesPerSecond * 0.7 + speed * 0.3 : speed;
          sample = { at: now, bytes };
        }
        emit2();
      };
      const follow = (progress) => {
        job2.extractedFiles = progress.entries || 0;
        // A total at the extraction's cap is the space free, not the files' size: they are bigger.
        if (progress.total && progress.total !== estimate && progress.total < options.maxBytes) {
          job2.total = estimate = progress.total;
          guessed = false;
        }
        if (progress.phase !== "finishing") {
          report(progress.written || 0);
          return;
        }
        if (job2.phase === "finishing") return;
        job2.phase = "finishing";
        job2.bytesPerSecond = 0;
        if (job2.total) job2.written = job2.total;
        emit2();
      };
      let result;
      try {
        if (streamed) {
          active2.task = streamed.task;
          sample = { at: Date.now(), bytes: streamed.written };
          report(streamed.written);
          const off = streamed.task.subscribe(follow);
          const outcome = await streamed.done;
          off();
          if (outcome.error && (job2.state === "pausing" || job2.cancelling)) throw outcome.error;
          // A password the stream couldn't use gets the known ones below, once every volume is here.
          if (outcome.error && !STREAM_FAILURE.test(cause(outcome.error.message)) && !PASSWORD_FAILURE.test(cause(outcome.error.message))) throw outcome.error;
          if (outcome.error) {
            console.log("[download-queue] extraction during download stopped, extracting again:", outcome.error.message);
            job2.written = 0;
            job2.extractedFiles = 0;
            delete job2.phase;
            sample = { at: Date.now(), bytes: 0 };
            emit2();
          }
          result = outcome.result;
        }
        if (!result) {
          if (!fs.exists(job2.output) && fs.diskUsage(job2.root).free < (estimate || 0) + MARGIN2)
            throw new Error("Not enough space to extract this download. Free space and retry.");
          const { password: listed, ...unlocked } = options;
          const passwords = [listed, ...KNOWN_PASSWORDS.filter((password) => password !== listed)];
          for (let index = 0; !result; index++) {
            const task = archives.extract(passwords[index] === void 0 ? unlocked : { ...unlocked, password: passwords[index] });
            active2.task = task;
            const off = task.subscribe(follow);
            try {
              result = await task.done;
            } catch (error2) {
              const last = index + 1 >= passwords.length;
              if (last || job2.state === "pausing" || job2.cancelling || !PASSWORD_FAILURE.test(cause(error2.message))) throw error2;
              console.log(`[download-queue] archive password ${index + 1} of ${passwords.length} did not open it, trying the next`);
              job2.written = 0;
              job2.extractedFiles = 0;
              sample = { at: Date.now(), bytes: 0 };
              emit2();
            } finally {
              off();
            }
          }
        }
      } catch (error2) {
        if (await forgetPart(job2, error2)) downloaded.written = job2.parts.reduce((sum, part) => sum + part.written, 0);
        throw error2;
      } finally {
        Object.assign(job2, downloaded, { bytesPerSecond: 0 });
        delete job2.extractedFiles;
        delete job2.phase;
      }
      const images = (result.artifacts || []).filter((path) => /\.(ffpfsc|ffpfs|ffpkg|exfat)$/i.test(path));
      if (images.length) {
        // ShadowMount+ finds an image only directly in the homebrew folder (issue #42: one left in a
        // "-extracted" folder there was never mounted), so the image file itself is published there,
        // named as a downloaded image would be; the archive's other files stay where it was extracted.
        const targets = publishedImages(job2, images);
        // A target already there while its image is still in the extraction is another file: kept.
        if (targets.some((target, index) => fs.exists(target) && fs.exists(`${job2.output}/${images[index]}`)))
          throw new Error("Extracted destination already exists; preserve it and inspect before retrying.");
        fs.mkdir(`${job2.root}/homebrew`, { recursive: true });
        storageIdentity(job2);
        images.forEach((image, index) => fs.exists(`${job2.output}/${image}`) && fs.rename(`${job2.output}/${image}`, targets[index]));
        job2.published = targets;
        job2.artifact.nextAction = "shadowmount";
        job2.artifact.destination = targets[0];
        job2.state = "downloaded";
        job2.message = t("downloads.extractedReady", { parts: job2.parts ? "all" : "one" });
      } else {
        job2.state = "extracted";
        job2.message = t("downloads.extractedTo", { path: job2.output });
        const packaged = (result.artifacts || []).filter((path) => /\.(pkg|fpkg)$/i.test(path));
        const { folder, beside } = packaged.length ? { folder: null, beside: false } : findGame(job2, job2.output);
        if (packaged.length) {
          job2.packages = packaged.map((path) => `${job2.output}/${path}`);
          job2.state = "installer-required";
          job2.message = t("downloads.packagesExtracted", { path: job2.output });
        } else if (folder) {
          noteTitle(job2, titleIn(folder));
          const destination = `${job2.root}/homebrew/${folderName(job2.release)}-app`;
          fs.mkdir(`${job2.root}/homebrew`, { recursive: true });
          if (fs.exists(destination)) throw new Error("Extracted destination already exists; preserve it and inspect before retrying.");
          storageIdentity(job2);
          const extracted = job2.output;
          fs.rename(folder, destination);
          // Whatever the wider search found the game beside (a patch, DLC, another game) stays where
          // it was extracted; a lone folder's leftovers are only the archive's loose files.
          if (folder !== extracted && !beside) await fs.removeAsync(extracted);
          await openUp(destination);
          job2.output = destination;
          job2.publishTo = destination;
          job2.artifact.nextAction = "shadowmount";
          job2.artifact.destination = destination;
          job2.state = "downloaded";
          job2.message = t("downloads.extractedReady", { parts: job2.parts ? "all" : "one" });
          if (beside) job2.message = `${job2.message} ${t("downloads.extractedLeft", { path: extracted })}`;
        } else {
          // No PKG and no game folder (a source holding something else): said, not left silent.
          job2.message = t("downloads.extractedNothing", { path: job2.output });
          console.log(`[download-queue] ${job2.id}: extracted to ${job2.output}, nothing in it to install`);
        }
      }
      change();
      try {
        await Promise.all(files.flatMap((path) => [path, `${path}.complete`]).map((path) => fs.removeAsync(path)));
        if (job2.release.parts) await fs.removeAsync(setDirectory(job2));
      } catch (error2) {
        console.log("[download-queue] archive not deleted:", error2.message);
        job2.message = `${job2.message} ${t("downloads.archiveNotDeleted", { error: error2.message })}`;
      }
    }
    async function streamSet(job2) {
      const first = job2.parts[0].destination;
      if (!archives?.streams || job2.parts.length < 2 || (await optionalHeaders(archives, [first], "streamed set"))?.kind !== "rar") return null;
      let task;
      try {
        const options = extraction(job2, job2.parts.map((part) => part.destination));
        if (fs.exists(options.destination)) return null;
        change();
        task = archives.extract({ ...options, stream: true });
      } catch (error2) {
        console.log("[download-queue] extraction during download not started:", error2.message);
        return null;
      }
      const streamed = { task, written: 0 };
      const off = task.subscribe((progress) => {
        streamed.written = progress.written || 0;
      });
      streamed.done = task.done.then((result) => ({ result }), (error2) => ({ error: error2 })).finally(off);
      return streamed;
    }
    const setDirectory = (job2) => `${job2.root}/downloads/sets/${job2.release.filename}`;
    function setNeed(job2, extracted = 0) {
      const sizes = job2.parts.map((item) => item.total ?? item.options?.expectedBytes ?? null);
      const largest = Math.max(0, ...sizes.filter(Boolean));
      const size = (index) => sizes[index] ?? largest;
      return Math.max(0, job2.parts.reduce((sum, item, index) => sum + size(index) + (item.completed ? 0 : Math.max(0, size(index) - item.written)), 0) - extracted);
    }
    // Where an archive's images are published: the homebrew folder itself, under the name a
    // downloaded image of this release takes (a second image gets "-2", and so on).
    function publishedImages(job2, images) {
      return images.map((image, index) => `${job2.root}/homebrew/${folderName(job2.release)}${index ? `-${index + 1}` : ""}.${image.split(".").pop().toLowerCase()}`);
    }
    function ownedPaths(job2) {
      const managed = (path) => {
        const parts = path.startsWith(`${job2.root}/`) ? path.slice(job2.root.length + 1).split("/") : [];
        return !parts.some((part) => ["", ".", ".."].includes(part)) && (parts[0] === "homebrew" && parts.length >= 2 || parts[0] === "downloads" && parts.length >= 3);
      };
      const extracted = job2.output && [folderName(job2.release), legacyFolderName(job2.release)].map((name) => `${job2.root}/downloads/extracted/${name}`);
      const paths = [
        job2.artifact.destination,
        job2.downloadDestination,
        job2.output,
        job2.publishTo,
        ...job2.published || [],
        ...extracted || [],
        job2.release.parts && setDirectory(job2)
      ].filter(Boolean).flatMap((path) => [path, ...[".complete", ".complete.tmp", ".part", ".resume", ".resume.tmp"].map((suffix) => path + suffix)]);
      return [...new Set(paths)].filter((path) => managed(path) && !jobs.some((other) => other !== job2 && [other.artifact.destination, other.downloadDestination, other.output, other.publishTo].some((owned2) => owned2 && (owned2 === path || owned2.startsWith(`${path}/`)))));
    }
    async function executeSet(job2, signal) {
      if (job2.release.unavailableReason) throw new Error(job2.release.unavailableReason);
      const root2 = storageIdentity(job2);
      if (!job2.rootIdentity) job2.rootIdentity = root2;
      fs.mkdir(job2.artifact.directory, { recursive: true });
      job2.parts || (job2.parts = job2.release.parts.map((part) => ({
        number: part.number,
        destination: `${job2.artifact.directory}/part-${part.number}.bin`,
        written: 0,
        completed: false
      })));
      let streamed = null;
      try {
        for (let index = 0; index < job2.parts.length; index++) {
          if (!streamed && index > 0 && job2.parts[0].completed && fs.exists(job2.parts[0].destination)) streamed = active2.streamed = await streamSet(job2);
          job2.partIndex = index;
          const part = job2.parts[index];
          if (job2.state === "pausing") return;
          if (part.completed && fs.exists(part.destination)) continue;
          if (part.completed) {
            part.completed = false;
            part.written = 0;
            delete part.options;
          }
          job2.state = "resolving";
          job2.message = t("downloads.part", { part: index + 1, parts: job2.parts.length });
          active2.transferring = false;
          change();
          const source2 = job2.release.parts[index].sources[part.sourceIndex || 0];
          job2.currentSource = source2;
          if (!part.options) {
            const { viaTorbox, ...resolved } = await sources.resolve(source2, sourceOptions(job2, signal));
            part.viaTorbox = viaTorbox === true;
            part.options = { ...resolved, expectedBytes: resolved.expectedBytes || source2.sizeBytes || void 0, sha256: source2.sha256 || void 0 };
            delete job2.directURL;
            change();
          }
          if (job2.state === "pausing") return;
          storageIdentity(job2);
          if (!fs.exists(part.destination) && fs.diskUsage(job2.root).free < setNeed(job2, streamed?.written) + MARGIN2)
            throw new Error("Not enough space for the remaining volumes and their extraction. Free space and resume.");
          active2.transferring = true;
          const rangeBytes = fs.exists(part.destination + ".part")
            ? part.checkpointRangeBytes || part.options.rangeBytes || 32 * 1024 * 1024
            : freshRangeBytes(part.options, part.viaTorbox);
          if (part.options.rangeBytes !== rangeBytes || part.checkpointRangeBytes !== rangeBytes) {
            part.options.rangeBytes = part.checkpointRangeBytes = rangeBytes;
            change();
          }
          const task = downloads.enqueue({
            ...part.options,
            ...part.options.vikingSession && vikingAuth ? { headers: { ...part.options.headers, ...vikingAuth.headersFor(part.options.url) } } : {},
            rejectHtml: true,
            connections: connectionsFor(part.options, part.viaTorbox),
            adaptive: true,
            destination: part.destination,
            storageRoot: job2.root,
            recoverCompleted: true
          });
          active2.task = task;
          active2.throttle = null;
          const throttled = throttleWatch(job2, task);
          let throughputLogged = Date.now();
          const off = task.subscribe((progress) => {
            if (job2.state === "pausing") return;
            if (ACTIVE.includes(progress.state)) job2.state = progress.state;
            throttled(progress);
            const completedBytes = progress.completedBytes ?? progress.written ?? 0;
            if (completedBytes > 0 || !part.written) part.written = completedBytes;
            part.total = progress.total;
            job2.written = job2.parts.reduce((sum, item) => sum + item.written, 0);
            job2.total = job2.parts.every((item) => item.total != null) ? job2.parts.reduce((sum, item) => sum + item.total, 0) : null;
            job2.received = progress.received || 0;
            job2.connections = progress.connections || 0;
            job2.bytesPerSecond = progress.bytesPerSecond || 0;
            if (progress.state === "downloading" && Date.now() - throughputLogged >= THROUGHPUT_LOG_MS) {
              throughputLogged = Date.now();
              console.log(throughputLine(job2, progress));
            }
            if (++ticks % 20 === 0) {
              delete job2.launches;
              try {
                save({ sync: false });
              } catch (error2) {
                job2.error = `Queue save failed: ${error2.message}`;
                task.cancel();
              }
              if (index === 0) checkHeaders(job2, `${part.destination}.part`, task);
            }
            emit2();
          });
          let result;
          try {
            result = await task.done;
          } finally {
            off();
          }
          part.written = result.written ?? part.total ?? part.written;
          job2.written = job2.parts.reduce((sum, item) => sum + item.written, 0);
          part.completed = true;
          change();
          const refusal = index === 0 && archives?.inspect && (await optionalHeaders(archives, [part.destination], "first part"))?.refusal;
          if (refusal) throw new Error(refusal);
        }
      } finally {
        delete active2.streamed;
        if (streamed && (job2.state === "pausing" || job2.parts.some((part) => !part.completed))) {
          streamed.task.cancel();
          await streamed.done;
          streamed = null;
        }
      }
      if (job2.state === "pausing") return;
      await extract(job2, job2.parts.map((part) => part.destination), streamed);
      notifications.show(t("downloads.notice.complete"), job2.title);
      if (job2.state === "installer-required" && canInstall()) await install(job2);
    }
    function lostPartial(job2) {
      const kept = (path) => fs.exists(path) || fs.exists(`${path}.part`);
      if (job2.parts) return job2.parts.some((part) => (part.written || part.completed) && !kept(part.destination));
      return job2.written > 0 && !kept(job2.downloadDestination || job2.artifact.destination);
    }
    function holding(root2) {
      const lost = jobs.filter((job2) => job2.root === root2 && ["paused", "failed"].includes(job2.state) && lostPartial(job2));
      const unmarked = lost.filter((job2) => job2.error !== DELETED);
      for (const job2 of unmarked) job2.error = DELETED;
      if (unmarked.length) change();
      return jobs.filter((job2) => job2.root === root2 && (BUSY.includes(job2.state) || job2.state === "paused") && !lost.includes(job2));
    }
    function pump(first) {
      // An open verification no longer holds the queue: what is queued downloads meanwhile.
      tendCooldowns();
      if (active2) return;
      // A source that asked to be left alone holds back its own downloads only.
      const ready = (item) => item.state === "queued" && !heldUntil(item);
      const job2 = first && ready(first) ? first : jobs.find(ready);
      if (!job2) return;
      active2 = { job: job2, task: null };
      void execute(job2);
    }
    // A drive is the id in its downloads/.drive-id, written the first time a download uses it: the
    // root's device:inode changes with every boot on a USB drive (issue #94), the file stays.
    function storageIdentity(job2) {
      const info = fs.stat(job2.root);
      if (!info?.isDirectory) throw new Error("Storage disconnected. Reconnect the selected drive.");
      const file = `${job2.root}/downloads/.drive-id`;
      let identity = fs.exists(file) ? String(fs.readFile(file)).trim() : "";
      const named = job2.rootIdentity?.startsWith("drive:");
      if (!identity) {
        if (named && job2.root !== "/data") throw new Error("Storage changed. Reconnect the original drive.");
        identity = `drive:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
        fs.mkdir(`${job2.root}/downloads`, { recursive: true });
        fs.writeFile(file, identity, { sync: true });
      }
      if (job2.rootIdentity && job2.rootIdentity !== identity) {
        // A task from before the id file holds device:inode instead; its partial files still on this drive vouch for it.
        if (job2.root !== "/data" && (named || lostPartial(job2))) throw new Error("Storage changed. Reconnect the original drive.");
        job2.rootIdentity = identity;
      }
      return identity;
    }
    function partialFiles(job2) {
      storageIdentity(job2);
      if (!job2.rootIdentity) throw new Error("This older task has no storage identity. Preserve and inspect its partial files.");
      if (fs.exists(job2.parts?.[job2.partIndex]?.destination || job2.downloadDestination || job2.artifact.destination)) throw new Error("A final file exists. Retry to verify and recover it.");
      const destination = job2.parts?.[job2.partIndex]?.destination || job2.downloadDestination || job2.artifact.destination;
      const paths = [".part", ".resume", ".resume.tmp", ".complete", ".complete.tmp"].map((suffix) => destination + suffix);
      for (const path of paths) {
        const info = fs.stat(path);
        if (info && !info.isFile) throw new Error(`Cannot discard a non-file: ${path}`);
      }
      return paths;
    }
    function setFiles(job2) {
      storageIdentity(job2);
      if (!job2.rootIdentity) throw new Error("This older task has no storage identity. Preserve and inspect its partial files.");
      const extracted = job2.output?.startsWith(`${job2.root}/downloads/extracted/`) && !job2.publishTo ? [job2.output] : [];
      return [setDirectory(job2), ...extracted].filter((path) => !jobs.some((other) => other !== job2 && [other.release.parts && setDirectory(other), other.output, other.publishTo, other.artifact.destination, other.downloadDestination].some((owned2) => owned2 && (owned2 === path || owned2.startsWith(`${path}/`)))));
    }
    function cancelledExtractionFiles(job2) {
      storageIdentity(job2);
      if (!job2.rootIdentity) throw new Error("This older task has no storage identity. Preserve and inspect its partial files.");
      const destination = job2.downloadDestination || job2.artifact.destination;
      const archive = ["", ".part", ".resume", ".resume.tmp", ".complete", ".complete.tmp"].map(suffix => destination + suffix);
      for (const path of archive) {
        const info = fs.stat(path);
        if (info && !info.isFile) throw new Error(`Cannot discard a non-file: ${path}`);
      }
      // Extraction starts after the single archive has finished downloading. An
      // explicit cancel owns that archive too, unlike Retry's partial cleanup.
      // Only remove recorded, managed paths; published games are left alone.
      const paths = new Set([job2.output, ...archive]);
      return ownedPaths(job2).filter(path => paths.has(path) && path.startsWith(`${job2.root}/downloads/`));
    }
    const removePath = (path) => fs.removeAsync(path).catch((error2) => {
      throw new Error(`Its files were not deleted: ${error2.message}`);
    });
    const removeAll = (paths) => Promise.all(paths.map(removePath));
    async function removing(job2, work) {
      const state = job2.state;
      job2.state = "removing";
      job2.removingFrom = state;
      try {
        change();
      } catch {
        emit2();
      }
      let result;
      try {
        result = await work();
      } catch (error2) {
        console.log(`[download-queue] ${job2.id} not deleted:`, error2.message);
        job2.state = state;
        delete job2.removingFrom;
        job2.error = error2.message;
        try {
          change();
        } catch {
          emit2();
        }
        throw error2;
      }
      job2.state = state;
      delete job2.removingFrom;
      return result;
    }
    const onOriginalStorage = (job2) => {
      try {
        storageIdentity(job2);
        return true;
      } catch {
        return false;
      }
    };
    async function forgetCancelled(job2) {
      const started = Date.now();
      console.log(`[download-queue] ${job2.id} cancelled; deleting its files`);
      try {
        await forget(job2);
        console.log(`[download-queue] ${job2.id} files deleted in ${Math.round((Date.now() - started) / 1e3)} s`);
      } catch (error2) {
        delete job2.cancelling;
        job2.error = error2.message;
        console.log(`[download-queue] ${job2.id} files not deleted:`, error2.message);
      }
      try {
        change();
      } catch {
        emit2();
      }
      pump();
    }
    async function forget(job2) {
      if ((job2.rootIdentity || job2.written) && !job2.adopted && onOriginalStorage(job2)) {
        const paths = job2.release.parts ? setFiles(job2)
          : job2.output && !job2.publishTo && !job2.published?.length ? cancelledExtractionFiles(job2) : partialFiles(job2);
        if (job2.state === "queued") job2.state = "paused";
        await removing(job2, () => removeAll(paths));
      }
      const previous = jobs;
      jobs = jobs.filter((item) => item !== job2);
      try {
        save();
      } catch (error2) {
        jobs = previous;
        throw error2;
      }
    }
    async function shadowRequest2(route2, body = {}) {
      if (platform !== "ps5") throw new Error("ShadowMount registration requires a PS5.");
      return shadowRequest(http, route2, body);
    }
    async function registered3(job2) {
      const paths = [job2.artifact.destination, job2.output, job2.publishTo, ...job2.published || []].filter(Boolean);
      const info = (title) => shadowRequest2("games/info", { title_id: title }).catch((error2) => {
        if (/HTTP 404/.test(error2.message)) return null;
        throw error2;
      });
      const listed2 = await info(job2.consoleTitleId ?? job2.titleId);
      if (within2(listed2?.path, paths, job2.root)) return listed2;
      for (const image of await mountedImages(shadowRequest2, paths, job2.root).catch(() => null) ?? []) {
        const title = mountedTitle(image);
        if (!title || title === listed2?.title_id) continue;
        const game = await info(title);
        if (within2(game?.path, paths, job2.root)) {
          job2.consoleTitleId = title;
          noteTitle(job2, title);
          return game;
        }
      }
      return !fs.exists(job2.artifact.destination) && listed2?.managed ? listed2 : null;
    }
    function titleIn(folder) {
      try {
        return JSON.parse(fs.readFile(`${folder}/sce_sys/param.json`)).titleId || null;
      } catch {
        return null;
      }
    }
    // The title id the files themselves carry (a PKG's header, an extracted or mounted game's
    // param.json) against the game the player chose. A link can bring another game's file past
    // every check before it downloads; this is the one that reads the game itself. Another region
    // of the same game has its own id too, so a difference is shown on the row, never acted on.
    function noteTitle(job2, title) {
      if (!title || !job2.titleId || job2.titleMismatch || String(title).toUpperCase() === String(job2.titleId).toUpperCase()) return;
      job2.titleMismatch = String(title).toUpperCase();
      console.log(`[download-queue] ${job2.id}: the files are ${job2.titleMismatch}, the game chosen is ${job2.titleId}`);
      change();
    }
    function mountedTitle(image) {
      let folders = [];
      try {
        folders = fs.readDir(image.mount_point).filter((entry2) => entry2.isDirectory).map((entry2) => `${image.mount_point}/${entry2.name}`);
      } catch {
      }
      for (const folder of [image.mount_point, ...folders]) {
        const title = titleIn(folder);
        if (title) return title;
      }
      return null;
    }
    async function logStorage(log2) {
      try {
        const { mounts = [] } = await shadowRequest2("storage");
        for (const mount of mounts) {
          log2(`statfs ${mount.mount_point} (${mount.source}, ${mount.filesystem}): total ${mount.total_bytes}, free ${mount.free_bytes}, available ${mount.available_bytes}, used ${mount.used_bytes}`);
        }
      } catch (error2) {
        log2(`storage not read: ${error2.message}`);
      }
    }
    const deletions = /* @__PURE__ */ new WeakMap();
    async function deleteJob(job2) {
      const log2 = (message) => console.log(`[download-queue] delete ${job2.id}: ${message}`);
      const paths = ownedPaths(job2);
      let uninstall = null;
      if (job2.artifact.nextAction === "shadowmount" && platform === "ps5") {
        const check = () => mountedImages(shadowRequest2, paths, job2.root).catch((error2) => {
          throw new Error(`ShadowMount could not say whether the image is mounted, so its files were kept: ${error2.message}`);
        });
        let mounted = await check();
        if (mounted === null) log2("ShadowMount is not running, so none of its files is mounted");
        else {
          let released = false;
          const game = await registered3(job2).catch((error2) => {
            log2(`game info failed: ${error2.message}`);
            return void 0;
          });
          log2(game ? `ShadowMount game ${game.title_id} at ${game.path}, runtime ${game.runtime_path || "none"}, installed ${game.installed}, managed ${game.managed}, mounted ${game.mounted}` : `ShadowMount ${game === null ? "has no game" : "was not asked about the game"} of ${job2.titleId}`);
          log2(mounted.length ? `mounted: ${mounted.map((image) => image.path).join(", ")}` : "none of its files is mounted");
          if (game !== null) {
            try {
              await shadowRequest2("games/uninstall", { title_id: game?.title_id ?? job2.installedTitleId ?? job2.titleId });
              log2("uninstalled");
              released = true;
            } catch (error2) {
              log2(`uninstall failed: ${error2.message}`);
              const unknown = /HTTP 404/.test(error2.message);
              if (game?.installed || game === void 0 && !unknown) throw new Error(`ShadowMount did not uninstall it, so its files were kept: ${error2.message}`);
              if (!unknown) uninstall = error2;
            }
          }
          const titles = new Set(mounted.map((image) => game && within2(game.path, [image.path], job2.root) ? game.title_id : mountedTitle(image)));
          if (game?.mounted) titles.add(game.title_id);
          titles.delete(null);
          for (const title of titles) {
            await shadowRequest2("games/unmount", { title_id: title }).then(() => {
              log2(`unmounted ${title}`);
              released = true;
            }, (error2) => log2(`unmount of ${title} failed: ${error2.message}`));
          }
          for (let attempt = 0; mounted.length && released && attempt < 5; attempt++) {
            if (attempt) await wait(1e3);
            mounted = await check() ?? [];
          }
          if (mounted.length) {
            log2(`still mounted: ${mounted.map((image) => image.path).join(", ")}`);
            throw new Error(`ShadowMount still has ${mounted[0].path} mounted, so its files were kept. Close any game and try again; if it stays mounted, delete the game from ShadowMount's web page (port 10101), which unmounts it first.`);
          }
        }
      }
      const before = fs.diskUsage(job2.root).free;
      for (const path of paths) {
        if (!fs.exists(path)) continue;
        const info = fs.stat(path);
        await removePath(path);
        log2(`deleted ${path}${info?.isDirectory ? " (folder)" : `, ${info?.size || 0} bytes`}`);
      }
      const after = fs.diskUsage(job2.root).free;
      log2(`${job2.root} free went from ${before} to ${after} bytes (${after - before} freed)`);
      if (platform === "ps5") void logStorage(log2);
      const previous = jobs;
      jobs = jobs.filter((item) => item !== job2);
      try {
        save();
      } catch (error2) {
        jobs = previous;
        throw error2;
      }
      emit2();
      return uninstall;
    }
    async function markInstalled(candidates2) {
      let found = false;
      let learned = false;
      for (const job2 of candidates2) {
        const known = job2.consoleTitleId;
        const game = await registered3(job2);
        learned || (learned = job2.consoleTitleId !== known);
        if (!game?.installed || !jobs.includes(job2) || job2.state !== "downloaded") continue;
        job2.state = "installed";
        job2.message = t("downloads.installed");
        job2.error = "";
        job2.installedTitleId = game.title_id;
        found = true;
      }
      if (found || learned) change();
      return found;
    }
    async function checkInstalls(id) {
      const candidates2 = jobs.filter((job2) => job2.state === "downloaded" && job2.artifact.nextAction === "shadowmount" && (id === void 0 || job2.id === id));
      if (platform !== "ps5" || !candidates2.length) return false;
      try {
        return await markInstalled(candidates2);
      } catch (error2) {
        console.log("[download-queue] ShadowMount install check failed:", error2.message);
        return false;
      }
    }
    let syncing = null;
    const syncInstalls = (id) => syncing ?? (syncing = checkInstalls(id).finally(() => {
      syncing = null;
    }));
    let running;
    for (const job2 of jobs.filter((item) => item.restore)) {
      const was = job2.restore;
      delete job2.restore;
      try {
        storageIdentity(job2);
        fs.diskUsage(job2.root);
      } catch {
        continue;
      }
      if (was === "running" && (job2.launches || 0) >= 2) continue;
      if (was === "running") {
        job2.launches = (job2.launches || 0) + 1;
        running = job2;
      }
      job2.state = "queued";
      job2.error = "";
    }
    for (const job2 of jobs.filter((item) => item.retryAt)) {
      const kind = policyKind(job2);
      if (job2.state !== "queued" || !policyFor(kind)) {
        clearCooldown(job2);
        continue;
      }
      // The clock may have been set back meanwhile: no wait is longer than the longest a source is given.
      job2.retryAt = Math.min(job2.retryAt, Date.now() + (LONGEST_WAIT + MARGIN) * 1e3);
      cooldowns.set(kind, Math.max(job2.retryAt, cooldowns.get(kind) || 0));
    }
    if (jobs.some((job2) => job2.state === "queued")) {
      change();
      pump(running);
    }
    function stopCapture(job2) {
      const session = captures.get(job2.id);
      if (session) {
        captures.delete(job2.id);
        session.cancel.cancel();
        session.task?.cancel();
      }
      delete job2.captureState;
      delete job2.captureError;
      delete job2.captureMode;
      delete job2.captureBuiltIn;
      delete job2.captureFile;
    }
    function continueJob(job2, url, verifiedOptions) {
      if (job2.state !== "awaiting-browser" || active2?.job === job2) return;
      try {
        webURL(url);
      } catch (error2) {
        throw refusal(error2.message);
      }
      if (awaitsReconnect(job2)) {
        stopCapture(job2);
        if (!verifiedOptions) job2.directURL = url;
        void reconnectLink(job2, verifiedOptions);
        return;
      }
      if (!(job2.parts?.[job2.partIndex]?.written ?? job2.written) && job2.rootIdentity && !job2.adopted) {
        for (const path of partialFiles(job2)) if (fs.exists(path)) fs.remove(path);
      }
      if (job2.parts) job2.parts[job2.partIndex].options = verifiedOptions;
      job2.options = job2.parts ? void 0 : verifiedOptions;
      job2.directURL = verifiedOptions ? void 0 : url;
      // Captured from the browser: if it waits in the queue too long, its refusal means expired.
      job2.capturedLink = Boolean(verifiedOptions);
      stopCapture(job2);
      delete job2.reresolved;
      job2.message = "";
      job2.error = "";
      job2.state = "queued";
      change();
      pump(job2);
    }
    // A multi-volume archive's last volume is smaller than the others. When a Vikingfile set's last
    // listed volume is as big as its first, the archive goes on past it and can never be extracted
    // (issue #42: 100 GB downloaded for nothing): checked from both pages' public sizes before the
    // first volume downloads. A page that can't be read lets the download go on, as before.
    const SIZE_UNITS = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4 };
    const pageBytes = (metadata) => metadata?.displaySize ? metadata.displaySize.value * (SIZE_UNITS[metadata.displaySize.unit] ?? 0) : 0;
    async function lastVolumeIsFull(job2, first, signal) {
      if (!job2.parts || job2.parts.length < 2 || job2.partIndex !== 0) return false;
      const lastPart = job2.release.parts?.at(-1);
      const last = lastPart?.sources?.[job2.parts.at(-1)?.sourceIndex || 0];
      if (!last || vikingLinkPage(last) || !/vik[i1]ngfile\.(?:com|site)\/f\//.test(last.browserUrl || last.url || "")) return false;
      try {
        const lastMetadata = await describeVikingCapture(http, last, signal);
        const [firstBytes, lastBytes] = [pageBytes(first), pageBytes(lastMetadata)];
        // The pages round sizes ("9.90 GB"): only a last volume shown at least as big as the first
        // counts as full, as all 30 cut sets found on 2026-10-18 were.
        return firstBytes > 0 && lastBytes >= firstBytes;
      } catch (error2) {
        console.log("[browser-capture] the last volume's page could not be read:", error2.message);
        return false;
      }
    }
    // Where a check's link comes from: the console browser's memory, or the page inside Overdrive, which
    // the app shows by itself and whose addresses it hands over (browserCaptured).
    const scanLinks = (session, options) => (session.page ?? browserCapture).capture(options);
    const captureSeconds = (session, seconds) => session.page ? PAGE_CAPTURE_SECONDS : seconds;
    const openPage = (job2, session) => Boolean(session.page) || linking?.openURL(webURL(job2.browserUrl).url);
    async function captureBrowser(job2, source2, session) {
      const current = () => captures.get(job2.id) === session && jobs.includes(job2) && job2.state === "awaiting-browser";
      let handingOff = false;
      try {
        const linkPage = vikingLinkPage(source2);
        console.log("[browser-capture] source:", sourceForLog(source2, job2.browserUrl));
        const deadline = Date.now() + captureSeconds(session, linkPage ? LINK_CAPTURE_SECONDS : 180) * 1e3;
        let metadata = null;
        if (linkPage) {
          // Read the public metadata from the VikingFile page before capturing its named file.
          session.task = scanLinks(session, { prefix: VIKING_PAGE_PREFIX, suffix: "/", timeoutSeconds: captureSeconds(session, LINK_CAPTURE_SECONDS) });
        } else {
          console.log("[browser-capture] reading public file metadata");
          metadata = await describeVikingCapture(http, source2, session.cancel.signal);
          if (!current()) return;
          if (await lastVolumeIsFull(job2, metadata, session.cancel.signal)) {
            if (!current()) return;
            console.log("[browser-capture] the set's last volume is as big as the first: the archive goes on past it");
            captures.delete(job2.id);
            job2.state = "failed";
            job2.error = "Incomplete RAR archive or missing volume.";
            delete job2.captureState;
            change();
            pump();
            return;
          }
          session.task = scanLinks(session, { prefix: VIKING_PREFIX, suffix: `/${metadata.filename}`, timeoutSeconds: captureSeconds(session, 180) });
        }
        await armedCapture(session.task);
        if (!current()) return;
        job2.captureState = "capturing";
        change();
        console.log("[browser-capture] capture armed; opening browser");
        if (!openPage(job2, session)) throw new Error("The browser could not open. Retry or enter the final file link.");
        if (linkPage) {
          const page = await session.task.done;
          if (!current()) return;
          console.log("[browser-capture] opened VikingFile page", page.url, "- reading its public file metadata");
          metadata = await describeVikingCapture(http, { ...source2, url: page.url, browserUrl: page.url }, session.cancel.signal);
          if (!current()) return;
          requirePart(linkPageMetadata(source2).part, metadata.filename);
          const seconds = Math.floor((deadline - Date.now()) / 1e3);
          if (seconds < 5) throw new Error("The verification ran out of time. Reopen the page and retry.");
          console.log("[browser-capture] Vikingfile names", metadata.filename, "- capturing that file");
          session.task = scanLinks(session, { prefix: VIKING_PREFIX, suffix: `/${metadata.filename}`, timeoutSeconds: seconds, resume: true });
        }
        const result = await session.task.done;
        if (!current()) return;
        job2.captureState = "validating";
        change();
        console.log("[browser-capture] link captured:", linkForLog(result.url), "- validating one-byte range");
        const validated = await validateVikingCapture(http, result.url, metadata, session.cancel.signal, wait);
        if (!current()) return;
        if (metadata.filename) job2.fileName = metadata.filename;
        source2.sizeBytes = validated.expectedBytes;
        if (!job2.parts) job2.total = validated.expectedBytes;
        notifications.show(t("downloads.notice.captured"), job2.title);
        console.log("[browser-capture] file validated; handing off to queue");
        handingOff = true;
        continueJob(job2, validated.url, {
          url: validated.url,
          expectedBytes: validated.expectedBytes,
          sha256: source2.sha256 || void 0,
          rejectHtml: true
        });
        console.log("[browser-capture] handoff finished; state:", job2.state);
      } catch (error2) {
        if (!current() && !(handingOff && jobs.includes(job2) && job2.state === "queued" && active2?.job !== job2)) return;
        console.log("[browser-capture] failed:", error2.message);
        session.cancel.cancel();
        session.task?.cancel();
        captures.delete(job2.id);
        job2.state = "awaiting-browser";
        job2.captureState = "failed";
        job2.captureError = error2.message;
        change();
        pump();
      }
    }
    // A file that names no game waits for the player's word, shown in the capture dialog.
    function confirmCapturedFile(job2, session, found) {
      return new Promise((resolve) => {
        session.decide = (accepted) => {
          delete session.decide;
          delete job2.captureFile;
          resolve(accepted);
        };
        session.cancel.signal.addEventListener("abort", () => session.decide?.(false));
        job2.captureState = "confirm";
        job2.captureFile = { name: found.filename, bytes: found.expectedBytes };
        // The player is in the browser: the console's notification says a file waits for their word.
        notifications.show(t("downloads.notice.confirm"), job2.title);
        change();
      });
    }
    /** The same capture for a host whose check only the browser can pass: Akirabox and Datanodes.
     * The file link appears on the page, or when its download starts, and the
     * browser's memory is read for it: the human never types it. */
    async function captureBrowserLink(job2, source2, session) {
      const current = () => captures.get(job2.id) === session && jobs.includes(job2) && job2.state === "awaiting-browser";
      let handingOff = false;
      try {
        const anchor = captureAnchor(job2.titleId);
        console.log("[browser-capture] source:", sourceForLog(source2, job2.browserUrl), "- watching any file link carrying", anchor);
        const catalogBytes = source2.sizeBytes || null;
        const akiraBox = /(?:^|\.)akirabox\.(?:com|to)$/.test(webURL(job2.browserUrl).host);
        const akiraPart = akiraBox ? linkPageMetadata(source2).part : null;
        // A link the probe refuses (a page, an expired route, or an ad) does not end the session:
        // the payload scans on past it until the deadline, up to nine refusals. The
        // restart resumes from the first pass's fingerprints, so the links that appeared since stay new.
        const deadline = Date.now() + captureSeconds(session, LINK_CAPTURE_SECONDS) * 1e3;
        const rejected = [];
        let validated = null;
        while (!validated) {
          const seconds = Math.floor((deadline - Date.now()) / 1e3);
          if (seconds < 5) throw new Error("Captured file failed validation or expired. Reopen the page and retry.");
          const resume = rejected.length > 0;
          session.task = scanLinks(session, { prefix: LINK_PREFIX, suffix: `/${anchor}`, timeoutSeconds: seconds, rejected, resume });
          if (!resume) {
            await armedCapture(session.task);
            if (!current()) return;
            console.log("[browser-capture] capture armed; opening browser");
            if (!openPage(job2, session)) throw new Error("The browser could not open. Retry or enter the final file link.");
          }
          job2.captureState = "capturing";
          change();
          const result = await session.task.done;
          if (!current()) return;
          job2.captureState = "validating";
          change();
          if (otherSourceLink(result.url, source2)) {
            if (rejected.length >= 9) throw new Error("Captured link belongs to another source. Reopen the page and retry.");
            console.log("[browser-capture] passed over", linkForLog(result.url), "- another source's link, scanning on");
            rejected.push(result.url);
            continue;
          }
          console.log("[browser-capture] link captured:", linkForLog(result.url), "- validating one-byte range");
          let found;
          try {
            // Orbit Store 1.9.7 rechecks a generated link after an eight-second
            // cooldown: a gateway can publish it before it becomes usable.
            for (let attempt = 0; ; attempt++) {
              try {
                found = await validateCapturedLink(http, result.url, { anchor, sizeBytes: catalogBytes, sourceUrl: job2.browserUrl }, session.cancel.signal);
                break;
              } catch (error) {
                if (!current() || !error.retryable || attempt >= 2 || Date.now() + 8000 >= deadline) throw error;
                console.log("[browser-capture] gateway not ready; rechecking in eight seconds:", linkForLog(result.url));
                await wait(8000);
                if (!current()) return;
              }
            }
            // An AkiraBox set's parts are captured one by one, and the part before is still in the
            // browser's memory, on the same host and named for the same game: the file has to be the
            // part this source is.
            if (akiraPart) requirePart(akiraPart, found.filename);
          } catch (error2) {
            if (!current() || rejected.length >= 9) throw error2;
            console.log("[browser-capture] refused", linkForLog(result.url), "and scanning on:", error2.message);
            rejected.push(result.url);
            continue;
          }
          if (found.unbound) {
            console.log(`[browser-capture] ${linkForLog(result.url)} names no game (${found.filename || "no file name"}, ${found.expectedBytes} bytes); asking the player`);
            const accepted = await confirmCapturedFile(job2, session, found);
            if (!current()) return;
            console.log("[browser-capture] player", accepted ? "accepted it" : "refused it");
            if (!accepted) {
              if (rejected.length >= 9) throw new Error("None of the captured files was this game's. Reopen the page and retry.");
              rejected.push(result.url);
              continue;
            }
          }
          validated = found;
        }
        if (!current()) return;
        if (validated.filename) job2.fileName = validated.filename;
        // The file's real length replaces the one the catalog could not know, as for Vikingfile.
        source2.sizeBytes = validated.expectedBytes;
        if (!job2.parts) job2.total = validated.expectedBytes;
        notifications.show(t("downloads.notice.captured"), job2.title);
        console.log("[browser-capture] file validated; handing off to queue");
        handingOff = true;
        continueJob(job2, validated.url, {
          url: validated.url,
          expectedBytes: validated.expectedBytes,
          headers: validated.headers,
          sha256: source2.sha256 || void 0,
          rejectHtml: true
        });
        console.log("[browser-capture] handoff finished; state:", job2.state);
      } catch (error2) {
        if (!current() && !(handingOff && jobs.includes(job2) && job2.state === "queued" && active2?.job !== job2)) return;
        console.log("[browser-capture] failed:", error2.message);
        session.cancel.cancel();
        session.task?.cancel();
        captures.delete(job2.id);
        job2.state = "awaiting-browser";
        job2.captureState = "failed";
        job2.captureError = error2.message;
        change();
        pump();
      }
    }
    return {
      snapshot,
      subscribe(listener) {
        listeners4.add(listener);
        listener(snapshot());
        return () => listeners4.delete(listener);
      },
      // `streamMode`: "console" hands a PKG to the PS5's own Downloads, "here" keeps it in Overdrive;
      // none tries the console first, as before the question existed.
      enqueue(game, release, root2, { streamMode, reinstall = false, debrid } = {}) {
        const id = `${game.id}/${release.id}`;
        const existing = jobs.find((job2) => job2.id === id);
        if (existing) return existing.id;
        // Archive.org's stored refusal is the session's, not the file's: with an account set the
        // download signs in and tries it (archive-account.js).
        if (release.unavailableReason && !(archiveAuth?.enabled?.() && archiveAuth.isArchive(release.browserUrl || release.url || ""))) throw refusal(release.unavailableReason);
        const artifact2 = artifactFor(release, root2);
        const copy = existingCopy(release, root2, artifact2);
        if (copy) throw refusal(`Already downloaded: ${copy}. Delete it to download this release again.`);
        refuseInstalled(game, release, reinstall);
        if (jobs.some((job2) => job2.artifact.destination === artifact2.destination)) throw refusal("Another queued release owns this filename.");
        const orphan = fs.exists(`${artifact2.destination}.part`);
        if (jobs.length === 32) jobs = jobs.filter((job2) => !COMPLETE.includes(job2.state));
        if (jobs.length === 32) throw refusal("Queue has 32 unfinished downloads. Finish or remove one first.");
        if (release.sizeBytes) {
          const pending2 = holding(root2);
          const held = orphan ? Math.min(fs.stat(`${artifact2.destination}.part`)?.size || 0, release.sizeBytes) : 0;
          const need = stillNeeded({ release, artifact: artifact2, total: release.sizeBytes, written: held });
          const shortfall = spaceShortfall(root2, need, fs.diskUsage(root2).free, pending2);
          if (shortfall) throw refusal(shortfall);
        }
        jobs.push({
          id,
          gameId: game.id,
          ...streamMode === "console" || streamMode === "here" ? { streamMode } : {},
          // The debrid service picked for it, or "none" (catalog-debrid.js).
          ...debrid ? { debrid } : {},
          // A source of another region or edition names its file's own title id: the capture looks
          // for it, and the files carry it, so it is no "another game?" warning.
          titleId: release.titleId || game.titleId || game.id,
          title: game.title,
          release: { ...release },
          requestedId: release.id,
          root: root2,
          artifact: artifact2,
          state: "queued",
          written: 0,
          total: release.sizeBytes || null,
          error: ""
        });
        try {
          if (orphan) Object.assign(jobs.at(-1), { rootIdentity: storageIdentity(jobs.at(-1)), adopted: true });
          change();
        } catch (error2) {
          jobs.pop();
          throw error2;
        }
        if (active2) console.log(`[download-queue] ${id} queued behind ${active2.job.id} (${active2.job.state})`);
        pump();
        return id;
      },
      pause(id) {
        const job2 = find(id);
        if (job2.state === "queued") {
          job2.state = "paused";
          clearCooldown(job2);
        } else if (active2?.job === job2 && ACTIVE.includes(job2.state)) {
          job2.state = "pausing";
          active2.cancel?.cancel();
          active2.task?.cancel();
        }
        change();
      },
      /** Installs a downloaded PKG again, after the console refused it or the app closed while installing. */
      install(id) {
        const job2 = find(id);
        if (job2.state !== "installer-required" || !canInstall()) return;
        job2.install = true;
        job2.state = "queued";
        job2.error = "";
        change();
        pump();
      },
      get installs() {
        return canInstall();
      },
      resume(id) {
        const job2 = find(id);
        if (job2.state !== "paused" && job2.state !== "failed") return;
        delete job2.reresolved;
        const held = askNow(job2);
        job2.state = "queued";
        job2.error = "";
        change();
        pump(held ? job2 : void 0);
      },
      /** A new link for a package the PS5's Downloads were fetching when the old one expired. */
      reconnect(id) {
        const job2 = find(id);
        if (job2.state !== "installed" || !job2.proxy?.expired || job2.reconnecting) return;
        void reconnectLink(job2);
      },
      async restart(id) {
        const job2 = find(id);
        if (!["paused", "failed", "awaiting-browser"].includes(job2.state) || active2?.job === job2) return;
        if (awaitsReconnect(job2)) return keepExpired(job2);
        // A partial this app did not write ("adopted", left by an earlier session) is what the last
        // attempt stopped on: its checkpoint names another run and can never be resumed. Retry is the
        // player asking to start over, so that partial goes with the rest; refusing here left the task
        // failed for good, with no way to resume it or begin it again (issue #111).
        const adopted = job2.adopted;
        delete job2.adopted;
        const paths = !job2.parts?.[job2.partIndex]?.completed && (adopted || job2.options || job2.rootIdentity || job2.written || fs.exists(job2.artifact.destination + ".part") || fs.exists(job2.artifact.destination + ".resume")) ? partialFiles(job2) : [];
        stopCapture(job2);
        if (paths.length) await removing(job2, () => removeAll(paths));
        delete job2.directURL;
        delete job2.reresolved;
        if (job2.parts?.[job2.partIndex] && !job2.parts[job2.partIndex].completed) {
          job2.parts[job2.partIndex].written = 0;
          delete job2.parts[job2.partIndex].options;
          delete job2.parts[job2.partIndex].checkpointRangeBytes;
        }
        job2.written = job2.parts ? job2.parts.reduce((sum, part) => sum + part.written, 0) : 0;
        job2.bytesPerSecond = 0;
        delete job2.options;
        delete job2.checkpointRangeBytes;
        delete job2.inspected;
        const held = askNow(job2);
        job2.state = "queued";
        job2.error = "";
        change();
        pump(held ? job2 : void 0);
      },
      remove(id) {
        const job2 = find(id);
        if (!["paused", "failed", "awaiting-browser", ...COMPLETE].includes(job2.state) || active2?.job === job2) return;
        stopCapture(job2);
        // Removing history must not interrupt a package already handed to the
        // independent helper. It owns that link until transfer/idle cleanup.
        if (job2.proxy && !job2.proxy.done) {
          unwatch(job2.id);
          if (!job2.streamed || !job2.proxy.background) void unserve(job2.proxy);
        }
        const previous = jobs;
        jobs = jobs.filter((item) => item !== job2);
        try {
          save();
        } catch (error2) {
          jobs = previous;
          throw error2;
        }
        emit2();
        pump();
      },
      /**
       * Uninstalls a finished game from ShadowMount and, once ShadowMount's image list shows none of the
       * task's paths mounted, deletes everything the task put on its drive and forgets it. A ShadowMount
       * that does not answer mounts nothing, so the files go. Each step is logged.
       */
      async deleteFromDisk(id) {
        const job2 = find(id);
        if (deletions.has(job2)) return deletions.get(job2);
        if (!COMPLETE.includes(job2.state)) return;
        const deletion = (async () => {
          storageIdentity(job2);
          const uninstall = await removing(job2, () => deleteJob(job2));
          if (uninstall) throw refusal(`Deleted from disk, but ShadowMount did not uninstall it: ${uninstall.message}`);
        })().finally(() => deletions.delete(job2));
        deletions.set(job2, deletion);
        return deletion;
      },
      // `builtIn`: the app shows the page itself (browser-mode.js) instead of the PS5's browser.
      openBrowser(id, { builtIn = false } = {}) {
        const job2 = find(id);
        if (job2.state !== "awaiting-browser") return;
        const source2 = job2.parts ? job2.currentSource : job2.release;
        const viking = sourceKind(source2) === "vikingfile" || vikingLinkPage(source2);
        const anchor = viking ? "" : captureAnchor(job2.titleId);
        if (browserCapture && (viking || anchor)) {
          if (captures.has(id)) {
            // Closing the browser page does not end its armed capture. An explicit
            // second click must reopen the page, without launching another scanner.
            // Preparation opens it once armed; validation/confirmation must finish.
            if (job2.captureState === "capturing") {
              if (!openPage(job2, captures.get(id))) throw new Error("The browser could not open. Retry or enter the final file link.");
              console.log("[browser-capture] browser reopened; keeping the armed capture");
            }
            return;
          }
          // A verification may be done while another download runs: the captured link waits in the
          // queue for its turn, and if it expired by then the download asks for the check again. The
          // console's browser is read for one capture at a time.
          if (captures.size) throw refusal("Another download's verification is open. Finish or cancel it first.");
          const session = { cancel: cancellation(), task: null, page: builtIn ? createPageCapture() : null };
          captures.set(id, session);
          job2.captureState = "preparing";
          delete job2.captureError;
          if (builtIn) job2.captureBuiltIn = true;
          else delete job2.captureBuiltIn;
          // Preserve the capture mode while reading the VikingFile page and then its file.
          if (viking && !vikingLinkPage(source2)) delete job2.captureMode;
          else job2.captureMode = "link";
          change();
          if (viking) void captureBrowser(job2, source2, session);
          else void captureBrowserLink(job2, source2, session);
          return;
        }
        if (!linking?.openURL(webURL(job2.browserUrl).url)) throw refusal("The browser could not open. Open this source on another device.");
        job2.message = t("downloads.afterVerification");
        change();
      },
      /** The player's answer about a captured file that names no game: download it, or scan on. */
      confirmCapturedFile(id, accepted) {
        captures.get(id)?.decide?.(Boolean(accepted));
      },
      /** Addresses the page inside Overdrive went through; the file's own is taken, the others are ignored. */
      browserCaptured(id, { links } = {}) {
        captures.get(id)?.page?.offer(links);
      },
      cancelBrowserCapture(id, { manual = false } = {}) {
        const job2 = find(id);
        stopCapture(job2);
        if (manual) job2.captureState = "failed";
        change();
        pump();
      },
      continueWithURL(id, url) {
        continueJob(find(id), url);
      },
      /** Marks finished images (all, or job `id`'s) ShadowMount has installed since as installed; false when none or it can't be asked. */
      syncInstalls,
      /** A package the Files screen installed by itself: the download it came from no longer offers "Install
       * PKG" (testers, 2026-10-18). Only a download still waiting for its install moves. */
      packageInstalled(path) {
        let found = false;
        for (const job2 of jobs) {
          const paths = [job2.artifact?.destination, job2.downloadDestination, job2.output, ...job2.packages ?? []];
          if (job2.state !== "installer-required" || !paths.includes(path)) continue;
          job2.state = "installed";
          job2.message = t("downloads.installed");
          job2.error = "";
          found = true;
        }
        if (found) change();
        return found;
      },
      /** Frees the engine's one archive task, for the updater: a set extracting while it downloads extracts after its download instead. */
      async yieldArchives() {
        const streamed = active2?.streamed;
        if (streamed) {
          streamed.task.cancel();
          await streamed.done;
        }
      },
      /** Whether the queue keeps the console awake: some download is queued or running. */
      get awake() {
        return awake2;
      },
      /** Discards the partial file and forgets the task; an active one is paused first. */
      async cancel(id) {
        const job2 = find(id);
        if (COMPLETE.includes(job2.state) || job2.state === "removing") return;
        if (awaitsReconnect(job2)) return keepExpired(job2);
        if (active2?.job === job2) {
          job2.cancelling = true;
          this.pause(id);
          return;
        }
        stopCapture(job2);
        await forget(job2);
        emit2();
        pump();
      },
      async register(id) {
        const job2 = find(id);
        if (job2.artifact.nextAction !== "shadowmount" || !COMPLETE.includes(job2.state)) return;
        try {
          if (await markInstalled([job2]).catch(() => false)) return;
          const version2 = await shadowRequest2("version");
          if (!version2.capabilities?.includes("rescan")) throw new Error("This ShadowMount version has no rescan API. Use its automatic scan.");
          await shadowRequest2("scan", { reset_attempts: false });
          job2.message = t("downloads.installRequested");
          job2.error = "";
        } catch (error2) {
          job2.error = error2.message;
        }
        change();
      }
    };
  }

export { BUSY, COMPLETE, createDownloadQueue };
