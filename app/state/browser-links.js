// ../pub-game-store/native/state/browser-links.js

import { webURL } from './download-sources.js';

  // A host whose check only the console browser can pass: the app arms a capture on the page's
  // own URL and takes the file link out of the browser once it appears. The link is the game's
  // own file when its name carries the title id, or when it sits on a host known to serve files.
  var LINK_PREFIX = "https://";
  var FILE_HOSTS = [
    "akirabox.com", "akirabox.to", "buzzheavier.com", "datanodes.co", "datanodes.to",
    "datavaults.co", "fileditchfiles.st", "filekeeper.net", "mediafire.com", "rootz.so",
    "vikingfile.com", "vik1ngfile.site", "bhs.io.cloud.ovh.net", "r2.cloudflarestorage.com"
  ];
  var FILE_EXTENSIONS = /\.(?:7z|rar|zip|pkg|exfat|ffpkg|ffpfsc|ffpfs|bin|iso|img)(?=[?#&/]|$)/i;
  var CATALOG_SLACK = 2 ** 30;
  var plainLink = (url) => url.replace(/&amp;/gi, "&").replace(/&#0*38;/g, "&");
  // Orbit Store 1.9.7: decode ready-button query separators once, retain the
  // signed path, and ignore expired links left in browser memory.
  function currentLink(url) {
    const akira = ["akirabox.com", "akirabox.to"].includes(webURL(url).host);
    const split = url.indexOf('?');
    const link = akira ? (split < 0 ? url : url.slice(0, split + 1) + plainLink(url.slice(split + 1))) : plainLink(url);
    const parsed = webURL(link);
    if (akira) {
      const query = parsed.path.split("?")[1] || "";
      if (/&amp;/i.test(query)) throw new Error("Ambiguous AkiraBox download link.");
      for (const field of query.split("&")) {
        if (!field.startsWith("expiration=")) continue;
        const value = field.slice(11);
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= Date.now() / 1000)
          throw new Error("AkiraBox download link expired. Generate a fresh link.");
      }
    }
    return link;
  }
  function captureAnchor(titleId) {
    const anchor = String(titleId || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    return anchor.length >= 4 && anchor.length <= 32 ? anchor : "";
  }
  function knownFileHost(host) {
    return FILE_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  }
  // Generated file routes with no file name of their own (Orbit Store 1.3.5): 1fichier's
  // a-<n>.1fichier.com/<token> and Datanodes' tunnel<n>.dlproxy.uk gateway. The payload's
  // browser_url.c holds the same rules. AkiraBox's /<id>/file route is a page, not the file;
  // the app's probe receives HTML there, while the browser later exposes the named archive.
  function opaqueFileRoute(host, path) {
    if ((host === "akirabox.com" || host === "akirabox.to") &&
        /^\/download\/[a-z0-9_-]{8,128}(?:[?#]|$)/i.test(path)) return true;
    // FileKeeper now hands some files to a signed fetchio gateway without an extension.
    if (/^edge\d+\.fetchio\.cc$/i.test(host) && /^\/f\/[a-z0-9_-]{12,256}\?sig=[a-z0-9._~+%=-]{8,1024}$/i.test(path)) return true;
    if (/^a-[a-z0-9-]+\.1fichier\.com$/.test(host)) return /^\/[A-Za-z0-9]{10,256}$/.test(path);
    // Buzzheavier's file server, as its Download button's hx-redirect names it.
    if (/^[a-z0-9-]+\.buzzheavier\.com$/.test(host) && !host.startsWith("www.")) return /^\/d\/[A-Za-z0-9]{8,32}\?v=[A-Za-z0-9_-]{32,1024}$/.test(path);
    if (/^tunnel\d+\.dlproxy\.uk$/.test(host)) return /^\/[^/?]{8}\/[^/?]{32,1024}\?sig=[^&]+$/.test(path) && /^[!-~]+$/.test(path) && !path.includes("\\");
    return false;
  }
  // A host's landing page is never its file, even when its address looks like a file route.
  function hostPage(host, path) {
    const bare = host.replace(/^www\./, "");
    if (bare === "mediafire.com" || bare === "link-vault.org" || bare.endsWith(".link-vault.org")) return true;
    if (bare === "akirabox.com" || bare === "akirabox.to") return !path.startsWith("/download/");
    if (bare === "vikingfile.com" || bare === "vik1ngfile.site") return path.startsWith("/f/");
    if (["datanodes.to", "datanodes.co", "filekeeper.net", "datavaults.co"].includes(bare)) return /^\/[a-z0-9]{12}(?:[/?]|$)/.test(path);
    return false;
  }
  // The hosts the catalog's sources come from, each with its own domains. A link on one of them is
  // that source's file: on a capture for another source it is an earlier download's link still in
  // the browser's memory (a Vikingfile link for the same game, taken on a DataVaults capture), never
  // the chosen host's file. A host's own link is kept however old, so a capture restarted on the same
  // host takes the link it hands out again. Shared gateways (dlproxy.uk) and unknown CDNs belong to none.
  var SOURCE_HOSTS = [
    ["vikingfile.com", "vik1ngfile.site"], ["mediafire.com"], ["archive.org"], ["akirabox.com", "akirabox.to"],
    ["datanodes.to", "datanodes.co"], ["datavaults.co"], ["filekeeper.net"], ["buzzheavier.com"], ["1fichier.com"],
    ["fileditchfiles.st", "theditch.st"], ["gofile.io"], ["rootz.so"]
  ];
  var VAULT_MIRRORS = { VikingFile: "vikingfile.com", AkiraBox: "akirabox.com", DataNodes: "datanodes.to", DataVaults: "datavaults.co", FileKeeper: "filekeeper.net", Filek: "filekeeper.net", FileDitch: "fileditchfiles.st" };
  var hostFamily = (host) => SOURCE_HOSTS.find((domains) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`)));
  function otherSourceLink(url, source) {
    try {
      const family = hostFamily(webURL(plainLink(url)).host.toLowerCase());
      if (!family) return false;
      const page = source.browserUrl || source.url;
      let host = webURL(page).host.toLowerCase();
      if (host === "link-vault.org") host = VAULT_MIRRORS[page.split("#")[1] || (source.label || "").split(" - ").pop()] || "";
      const chosen = hostFamily(host);
      return Boolean(chosen) && chosen !== family;
    } catch {
      return false;
    }
  }
  function matchingLink(url, anchor) {
    try {
      url = currentLink(url);
      const parsed = webURL(url);
      const host = parsed.host.toLowerCase();
      if (!url.startsWith("https://") || parsed.origin !== `https://${parsed.host}` || url.includes("#") ||
          !host.includes("."))
        return false;
      if (opaqueFileRoute(host, parsed.path)) return true;
      if (hostPage(host, parsed.path) || !FILE_EXTENSIONS.test(url)) return false;
      const name = parsed.path.split("?")[0].split("/").pop() || "";
      if (name && FILE_EXTENSIONS.test(name) && anchor && name.toLowerCase().includes(anchor.toLowerCase())) return true;
      return knownFileHost(parsed.host);
    } catch {
      return false;
    }
  }
  async function rangeProbe(http, url, signal, headers) {
    for (let redirects = 0; redirects <= 5; redirects++) {
      const response = await http.request(url, {
        method: "GET",
        headers: { ...headers, Range: "bytes=0-0" },
        signal,
        maxBytes: 8192,
        followRedirects: false
      });
      if (![301, 302, 303, 307, 308].includes(response.status)) return { response, url };
      const location2 = response.headers?.location;
      if (!location2 || redirects === 5) throw new Error("Captured file exceeded its redirect limit.");
      if (location2.startsWith('//')) url = 'https:' + location2;
      else if (location2.startsWith('/')) url = webURL(url).origin + location2;
      else if (location2.startsWith('?')) url = url.split(/[?#]/)[0] + location2;
      else if (!/^[a-z][a-z0-9+.-]*:/i.test(location2)) url = url.split(/[?#]/)[0].replace(/[^/]*$/, '') + location2;
      else url = location2;
      webURL(url);
      if (!url.startsWith("https://")) throw new Error("Captured file redirected to an unsupported download host.");
    }
  }
  // The file name a server declares: RFC 6266's filename*, else filename.
  function dispositionName(value) {
    const encoded = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(value || "");
    if (encoded) {
      try {
        return decodeURIComponent(encoded[1].trim().replace(/^"|"$/g, ""));
      } catch {
      }
    }
    const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(value || "");
    return (plain?.[1] ?? plain?.[2] ?? "").trim();
  }
  function decodedName(name) {
    try {
      return decodeURIComponent(name.replace(/\+/g, " "));
    } catch {
      return name;
    }
  }
  // What the log says about a captured link: its host and file name, never a token or signature,
  // so a log can be pasted into an issue.
  function linkForLog(url) {
    try {
      const { host, path } = webURL(plainLink(url));
      const segments = path.split("?")[0].split("/").filter(Boolean);
      const name = segments.pop() || "";
      const shown = FILE_EXTENSIONS.test(name) ? name : `<${name.length} characters>`;
      return `${host}/${segments.length ? ".../" : ""}${shown}${path.includes("?") ? " (+query)" : ""}`;
    } catch {
      return "<unreadable link>";
    }
  }
  async function validateCapturedLink(http, url, metadata, signal) {
    const link = currentLink(url);
    if (!matchingLink(link, metadata.anchor))
      throw new Error("Captured link does not name this game's file. Enter the final file link.");
    // The file gateway may check the public page's Referer. Keep it on the subsequent download too.
    const headers = metadata.sourceUrl ? { Referer: webURL(metadata.sourceUrl).url } : undefined;
    const { response, url: finalUrl } = await rangeProbe(http, link, signal, headers);
    const ranged = response.status === 206;
    const range = /^bytes 0-0\/(\d+)$/i.exec(response.headers?.["content-range"] || "");
    const length = Number(response.headers?.["content-length"]);
    const bytes = ranged ? Number(range?.[1]) : length;
    const type = (response.headers?.["content-type"] || "").split(";")[0].slice(0, 80);
    const textBody = ranged ? await response.text() : "";
    const failures = [];
    if (!response.ok) failures.push("HTTP response not OK");
    // A chunked 206 can omit Content-Length: its exact Content-Range and one-byte body prove size.
    if (!ranged && (!Number.isSafeInteger(length) || length <= 0)) failures.push("missing or invalid Content-Length");
    if (ranged && (!range || (response.headers?.["content-length"] != null && length !== 1))) failures.push("invalid one-byte range");
    if (/html|json|xml|text\//i.test(type)) failures.push("text response, not a file");
    if (ranged && textBody.length !== 1) failures.push("range body is not one byte");
    if (!Number.isSafeInteger(bytes) || bytes <= 0) failures.push("missing or invalid total file size");
    if (failures.length) {
      console.log("[browser-capture] probe rejected", linkForLog(link),
        JSON.stringify({ status: response.status, type, length: Number.isFinite(length) ? length : null,
          range: response.headers?.["content-range"] || "", disposition: Boolean(response.headers?.["content-disposition"]),
          reason: failures.join("; ") }));
      const error = new Error("Captured file failed validation or expired. Reopen the page and retry.");
      error.retryable = [408, 425, 429, 500, 502, 503, 504].includes(response.status);
      throw error;
    }
    // Bound to the game when its own name, or the one the server declares, carries the title id:
    // that outweighs the catalog's size, which is rounded on FileKeeper and the extracted game's on
    // some Datanodes sources (Black Myth Wukong: 168 GB for a
    // 90 GB archive). Only a file that names no game is held to that size, and one with no size to
    // compare could be any file the browser fetched, so the player confirms it before it downloads.
    const urlName = webURL(link).path.split("?")[0].split("/").pop() || "";
    const filename = dispositionName(response.headers?.["content-disposition"]) || (FILE_EXTENSIONS.test(urlName) ? decodedName(urlName) : "");
    const anchor = (metadata.anchor || "").toLowerCase();
    const namedIds = `${decodedName(urlName)} ${filename}`.match(/(?:PPSA|CUSA)\d{5}(?!\d)/gi) || [];
    if (anchor && namedIds.some(id => id.toLowerCase() !== anchor))
      throw new Error("Captured file names a different game. Reopen the selected source.");
    const bound = Boolean(anchor) && [urlName, filename].some((name) => name.toLowerCase().includes(anchor));
    if (!bound && metadata.sizeBytes && (bytes + CATALOG_SLACK < metadata.sizeBytes || bytes > metadata.sizeBytes + CATALOG_SLACK))
      throw new Error("Captured file is not the size of the selected release. Reopen the page and retry.");
    return { url: finalUrl, expectedBytes: bytes, filename, unbound: !bound && !metadata.sizeBytes, ...(headers ? { headers } : {}) };
  }

export { LINK_PREFIX, captureAnchor, linkForLog, matchingLink, otherSourceLink, validateCapturedLink };
