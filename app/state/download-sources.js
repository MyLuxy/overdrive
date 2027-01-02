import {createFreeHostResolver} from './free-host-download.js';
import {MARGIN, SourceCooldown} from './retry-policy.js';

// ../pub-game-store/native/state/download-sources.js
// reconstructed from the esbuild bundle in eboot.bin
// MODIFIED: archiveRefusal, so an Archive.org 401/403 is a dead link, not a browser check.


  function webURL(value) {
    if (typeof value !== "string" || value.length > 8192 || /[\s\\\x00-\x1f]/.test(value)) throw new Error("Invalid HTTP URL.");
    const match = /^(https?):\/\/([a-z0-9.-]+)(:\d{1,5})?([/?#].*)?$/i.exec(value);
    if (!match || !match[2] || match[2].startsWith(".")) throw new Error("Invalid HTTP URL.");
    return { url: value, host: match[2].toLowerCase(), origin: `${match[1].toLowerCase()}://${match[2]}${match[3] || ""}`, path: match[4] || "/" };
  }
  var hosts2 = {
    akirabox: ["akirabox.com", "akirabox.to"],
    mediafire: ["mediafire.com"],
    buzzheavier: ["buzzheavier.com"],
    vikingfile: ["vikingfile.com", "vik1ngfile.site", "vik1ngf1le.online"],
    datanodes: ["datanodes.to", "datanodes.co"],
    filekeeper: ["filekeeper.net"],
    rootz: ["rootz.so"]
  };
  var isHost = (host2, domain) => host2 === domain || host2.endsWith(`.${domain}`);
  // Archive.org answers 401 for a restricted item and 403 for one taken down. Neither is a
  // check a browser can pass: a login there gives the app no access, it only stays in the
  // console's browser. The status, when it is that refusal, else null.
  function archiveRefusal(release, message) {
    try {
      if (!isHost(webURL(release.browserUrl || release.url).host, "archive.org")) return null;
    } catch {
      return null;
    }
    return /\bHTTP (401|403)\b/.exec(message)?.[1] ?? null;
  }
  function sourceKind(release) {
    if (release.manifestUrl) return "manifest";
    const value = release.browserUrl || release.url;
    if (!value) return "unavailable";
    const { host: host2, path } = webURL(value);
    const provider = Object.keys(hosts2).find((name) => hosts2[name].some((domain) => isHost(host2, domain)));
    if (provider === "akirabox" && /^\/(?:[a-z0-9]{8,32}\/file|download\/[a-z0-9_-]{8,128})(?:[/?#]|$)/i.test(path)) return "akirabox";
    if (provider === "mediafire" && host2.startsWith("download")) return "direct";
    if (provider === "vikingfile" && /^\/d\//.test(path) && !release.browserUrl) return "direct";
    if (provider) return provider;
    if (host2 === "archive.org" && path.startsWith("/download/") || host2 === "github.com" && path.includes("/releases/download/") || /\.(?:ffpfsc|ffpfs|ffpkg|exfat|pkg|zip|rar|7z)(?:[?#]|$)/i.test(path)) return "direct";
    if (release.requiresBrowser || release.source?.startsWith("pegasus")) return "browser";
    return "direct";
  }
  var decode = (value) => value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  function absolute(value, base) {
    value = decode(value);
    if (value.startsWith("//")) value = `${webURL(base).origin.split(":")[0]}:${value}`;
    else if (value.startsWith("/")) value = webURL(base).origin + value;
    else if (!/^https?:/i.test(value)) value = base.split(/[?#]/)[0].replace(/[^/]*$/, "") + value;
    webURL(value);
    if (base.startsWith("https:") && !value.startsWith("https:")) throw new Error("Provider attempted an insecure redirect.");
    return value;
  }
  function attribute(tag, key) {
    return new RegExp(`(?:^|\\s)${key}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
  }
  function anchor(html, id) {
    const tag = (html.match(/<a\b[^>]*>/gi) || []).find((value) => attribute(value, "id") === id);
    return tag && attribute(tag, "href");
  }
  var BrowserRequired = class extends Error {
    constructor(url, message = "Browser verification required. Open the source, then enter its final file URL.") {
      super(message);
      this.name = "BrowserRequired";
      this.url = webURL(url).url;
    }
  };
  // FileKeeper opens no browser (the user's choice, 2026-12-31): when its form gives the app no file, its
  // gateway refuses the browser as well (HTTP 401 on about three files in ten that day), so the download
  // fails and says so. downloads/errors.js translates these words.
  var FILEKEEPER_FAILED = "FileKeeper could not deliver this file. Choose another source.";
  function neverBrowser(release) {
    try {
      return sourceKind(release) === "filekeeper";
    } catch {
      return false;
    }
  }
  var htmlResponse = (response) => /(?:text\/html|application\/xhtml)/i.test(response.headers?.["content-type"] || "");
  // A wait the queue's cancel ends early: FileKeeper's countdown.
  var pause = (ms, signal) => new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish);
    if (signal?.aborted) finish();
  });
  function createSourceResolver({ http, wait = pause }) {
    async function request(url, options = {}) {
      webURL(url);
      const response = await http.request(url, { maxBytes: 1024 * 1024, ...options });
      if (response.status === 404 || response.status === 410) throw new Error(`Source unavailable: HTTP ${response.status}. Choose another source.`);
      if ([401, 403, 429].includes(response.status)) throw new BrowserRequired(url);
      if (!response.ok && !(response.status >= 300 && response.status < 400)) throw new Error(`Provider HTTP ${response.status}.`);
      return response;
    }
    async function direct(url, signal, headers) {
      webURL(url);
      const response = await request(url, { method: "HEAD", signal, headers });
      if (htmlResponse(response)) throw new BrowserRequired(url);
      if (response.status >= 300) throw new BrowserRequired(url, "The final file redirects with custom headers. Choose another source.");
      return { url: webURL(response.url || url).url, headers, rejectHtml: true };
    }
    const freeHost = createFreeHostResolver({http, webURL, absolute, attribute, BrowserRequired, pause: wait});
    async function akiraBox(url, signal) {
      // /<id>/file is an HTML page (including the current API/Turnstile frontend), not a
      // bounded binary response. Open its verification directly instead of downloading its HTML.
      if (!webURL(url).path.startsWith("/download/")) throw new BrowserRequired(url);
      let candidate = url;
      for (let redirects = 0; redirects <= 5; redirects++) {
        let response;
        try {
          response = await request(candidate, {
            signal,
            method: "GET",
            headers: { Range: "bytes=0-0" },
            maxBytes: 8192,
            followRedirects: false
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          throw new BrowserRequired(url);
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location2 = response.headers?.location;
          if (!location2 || redirects === 5) throw new Error("AkiraBox exceeded its download redirect limit.");
          candidate = absolute(location2, candidate);
          continue;
        }
        const type = response.headers?.["content-type"] || "";
        const disposition = response.headers?.["content-disposition"] || "";
        const range = /^bytes 0-0\/(\d+)$/i.exec(response.headers?.["content-range"] || "");
        const bytes = Number(range?.[1]) || Number(response.headers?.["content-length"]);
        if (!response.ok || /html|json|xml|text\//i.test(type) || !disposition || !Number.isSafeInteger(bytes) || bytes <= 0)
          throw new BrowserRequired(url);
        return { url: candidate, rejectHtml: true, expectedBytes: bytes };
      }
      throw new Error("AkiraBox exceeded its download redirect limit.");
    }
    // Rootz answers its own download address with a redirect to a signed link, no check in between. It
    // starts one download every two minutes for each connection and says how long is left (2026-12-30).
    async function rootz(url, signal) {
      const id = /^\/d\/([a-z0-9]{3,32})(?:[/?#]|$)/i.exec(webURL(url).path)?.[1];
      if (!id) throw new Error("Source unavailable: not a Rootz file. Choose another source.");
      const response = await http.request(`https://www.rootz.so/api/files/proxy-download/${id}`, { signal, maxBytes: 64 * 1024, followRedirects: false });
      if ([301, 302, 303, 307, 308].includes(response.status) && response.headers?.location) {
        const link = absolute(response.headers.location, "https://www.rootz.so/");
        return { url: link, rejectHtml: true };
      }
      let answer = {};
      try {
        answer = JSON.parse(await response.text()) || {};
      } catch {
      }
      if (answer.rateLimitExceeded || response.status === 429) {
        const seconds = Number(answer.retryAfter) || Number(response.headers?.["retry-after"]) || 120;
        throw new SourceCooldown({ status: 429, seconds: Math.min(3600, Math.max(1, seconds)) + MARGIN, kind: "rootz" });
      }
      if (response.status === 404 || response.status === 410 || /deleted|not found/i.test(answer.error || ""))
        throw new Error("Source unavailable: the file was removed from Rootz. Choose another source.");
      throw new Error(`Provider HTTP ${response.status}.`);
    }
    async function resolve2(release, { signal, directURL } = {}) {
      if (directURL) return direct(directURL, signal);
      const url = release.browserUrl || release.url;
      const kind = sourceKind(release);
      if (kind === "unavailable") throw new Error("Source unavailable: no download URL.");
      // A pasted link may be behind the password of the service it came from (a qBittorrent WebUI):
      // the release then carries the headers to send with it.
      if (kind === "direct") return { url: webURL(url).url, rejectHtml: true, headers: release.headers };
      if (kind === "manifest") throw new Error("Split manifests must be resolved by the queue.");
      if (kind === "akirabox") return akiraBox(url, signal);
      if (kind === "rootz") return rootz(url, signal);
      // Buzzheavier's pages sit behind a Cloudflare check only a browser passes (403 to the app,
      // 2026-10-17): its file link is captured from the console's browser.
      // VikingFile's check is Cloudflare's too: reading its page here never gave a file, and only made
      // the browser wait.
      if (kind === "browser" || kind === "buzzheavier" || kind === "vikingfile") throw new BrowserRequired(url);
      if (kind === "filekeeper") {
        try {
          return await freeHost(url, signal, kind);
        } catch (error) {
          if (!(error instanceof BrowserRequired)) throw error;
          console.log("[sources] filekeeper - no file for the app, and no browser to open");
          throw new Error(FILEKEEPER_FAILED);
        }
      }
      if (kind === "datanodes") return freeHost(url, signal, kind);
      const response = await request(url, { signal });
      const base = response.url || url;
      if (response.headers?.["content-disposition"]?.includes("attachment")) return direct(base, signal);
      const html = await response.text();
      let candidate;
      if (kind === "mediafire") candidate = anchor(html, "downloadButton");
      if (!candidate) throw new BrowserRequired(url);
      return direct(absolute(candidate, base), signal);
    }
    return { resolve: resolve2 };
  }
  function cancellation() {
    const listeners4 = /* @__PURE__ */ new Set();
    const signal = { aborted: false, addEventListener: (_, fn) => listeners4.add(fn), removeEventListener: (_, fn) => listeners4.delete(fn) };
    return { signal, cancel() {
      signal.aborted = true;
      for (const fn of listeners4) fn();
      listeners4.clear();
    } };
  }

export { archiveRefusal, BrowserRequired, cancellation, createSourceResolver, FILEKEEPER_FAILED, neverBrowser, sourceKind, webURL };
