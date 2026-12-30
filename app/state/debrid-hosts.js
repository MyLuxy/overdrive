// Which file hosts a debrid service can fetch a game from. The list is public: no key is sent.
// Only TorBox: Real-Debrid and Premiumize support none of the hosts the catalog shows (checked
// 2026-12-27), so they were taken out of Overdrive in 1.2.0.
import { webURL } from './download-sources.js';

  var DEBRID_NAMES = { torbox: "TorBox" };
  var DEBRID = Object.keys(DEBRID_NAMES);
  var TTL = 10 * 60e3;
  var DOMAIN = /^[a-z0-9][a-z0-9.-]*\.[a-z0-9]+$/;
  var URLS = {
    torbox: "https://api.torbox.app/v1/api/webdl/hosters"
  };

  // Each answer as [{ domains, up, limit }].
  var READ = {
    torbox: (body) => body.data.map((row) => ({ domains: row.domains, up: row.status === true, limit: row.per_link_size_limit }))
  };

  /** The page a debrid service is given for a release: a split set answers with its first volume's. */
  function debridURL(release) {
    if (!release || release.manifestUrl || release.headers && Object.keys(release.headers).length) return "";
    const source = release.parts ? release.parts[0]?.sources?.[0] : release;
    return source?.browserUrl || source?.url || "";
  }

  // The catalog's size of an archive is mostly the installed game's: 130 GB for a 58 GB 7z (Spider-Man
  // Remastered, 2026-12-30). Only a package's or an image's is the file's own.
  var SAME_SIZE = /^(?:pkg|fpkg|ffpkg|exfat|ffpfsc?)$/i;
  var PACKED = 3;
  /** The least a release's file may weigh, for a service's size limit: over it, the service says so itself. */
  function leastBytes({ sizeBytes, format }) {
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) return null;
    return SAME_SIZE.test(format || "") ? sizeBytes : Math.floor(sizeBytes / PACKED);
  }

  function createDebridHosts({ http, now = Date.now }) {
    const lists = {};
    async function list(service, signal) {
      const known = lists[service];
      if (known && now() < known.until) return known.rows;
      const response = await http.request(URLS[service], { signal, maxBytes: 1024 * 1024 });
      if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
      const rows = READ[service](JSON.parse(await response.text()));
      lists[service] = { rows, until: now() + TTL };
      return rows;
    }

    /**
     * { state, host, limitBytes }: "yes", "no", "offline" (the service cannot reach the host now),
     * "size" (the file is over the service's limit for the host), or "unknown" when the list could
     * not be read, which rules nothing out.
     */
    async function check(service, url, sizeBytes, { signal } = {}) {
      let host = "";
      try {
        host = webURL(url).host;
        const rows = await list(service, signal);
        const row = rows.find((entry) => Array.isArray(entry.domains) && entry.domains.some((value) => {
          const domain = String(value).toLowerCase();
          return DOMAIN.test(domain) && (host === domain || host.endsWith(`.${domain}`));
        }));
        if (!row) return { state: "no", host };
        if (!row.up) return { state: "offline", host };
        if (Number.isSafeInteger(row.limit) && row.limit > 0 && Number.isSafeInteger(sizeBytes) && sizeBytes > row.limit)
          return { state: "size", host, limitBytes: row.limit };
        return { state: "yes", host };
      } catch (error) {
        if (signal?.aborted || error.name === "AbortError") throw error;
        return { state: host ? "unknown" : "no", host };
      }
    }
    return { check };
  }

export { createDebridHosts, DEBRID, DEBRID_NAMES, debridURL, leastBytes };
