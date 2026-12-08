// ../pub-game-store/native/state/torrent-search.js
// Torrent search that lives inside the app: every source answers a plain HTTPS request, and the
// magnet is assembled here from the hash. Nothing outside the console takes part.

// The open trackers a found hash joins; any client that takes the magnet announces to these.
var TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.tracker.cl:1337/announce",
  "udp://open.demonii.com:1337/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.dler.org:6969/announce"
];

function magnetFrom(hash, name, trackers = TRACKERS) {
  const xt = `magnet:?xt=urn:btih:${String(hash).toLowerCase()}`;
  const dn = name ? `&dn=${encodeURIComponent(String(name))}` : "";
  const tr = trackers.map((tracker) => `&tr=${encodeURIComponent(tracker)}`).join("");
  return xt + dn + tr;
}

// What the seeds hint about the wait before any byte moves: nobody knows the real speed until
// the download runs, so the tab says "likely", from the swarm's size alone.
function speedClass(seeds) {
  if (seeds >= 20) return "high";
  if (seeds >= 5) return "medium";
  return "low";
}

var ZERO_HASH = "0".repeat(40);

// One apibay entry, or null for the "No results returned" sentinel and anything malformed.
function apibayEntry(entry, source) {
  const hash = String(entry?.info_hash ?? "").toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(hash) || hash === ZERO_HASH) return null;
  const title = String(entry?.name ?? "").trim();
  if (!title) return null;
  const id = String(entry?.id ?? "");
  return {
    hash,
    title,
    size: Number(entry.size) || 0,
    seeds: Number(entry.seeders) || 0,
    peers: Number(entry.leechers) || 0,
    added: Number(entry.added) * 1e3 || 0,
    magnet: magnetFrom(hash, title),
    source: source.id,
    sourceName: source.name,
    page: id && id !== "0" ? `https://thepiratebay.org/description.php?id=${id}` : ""
  };
}

var APIBAY = ["https://apibay.org"];

// The Pirate Bay's API mirror: one GET, a JSON array back, seeders and leechers included.
// `baseUrls` are tried in order, so a blocked or down mirror falls through to the next.
function createApibaySource({ http, baseUrls = APIBAY } = {}) {
  if (!http) throw new Error("apibay needs the console's Http.");
  const source = { id: "apibay", name: "The Pirate Bay" };
  async function search(query, { signal } = {}) {
    let failure = null;
    for (const base of baseUrls) {
      try {
        const response = await http.request(`${base}/q.php?q=${encodeURIComponent(query)}`, {
          signal,
          maxBytes: 4 * 1024 * 1024,
          headers: { Accept: "application/json" }
        });
        if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
        const body = await response.json();
        return (Array.isArray(body) ? body : []).map((entry) => apibayEntry(entry, source)).filter(Boolean);
      } catch (error2) {
        failure = error2;
      }
    }
    throw failure ?? new Error("The Pirate Bay did not answer.");
  }
  return { ...source, search };
}

// Every source answers the same query; the lists merge by hash (the same swarm, whichever site
// named it), the strongest seeds win, and a source that failed is a line under the results, not
// a failed search.
function createTorrentSearch({ sources }) {
  const list = (sources ?? []).filter(Boolean);
  async function search(query, { signal } = {}) {
    const text = String(query ?? "").trim();
    if (!text) return { results: [], errors: [] };
    const settled = await Promise.allSettled(list.map((source) => source.search(text, { signal })));
    const byHash = /* @__PURE__ */ new Map();
    const errors = [];
    settled.forEach((outcome, index) => {
      if (outcome.status === "rejected") {
        errors.push({ source: list[index].id, sourceName: list[index].name, message: outcome.reason?.message ?? String(outcome.reason) });
        return;
      }
      for (const result of outcome.value) {
        const known = byHash.get(result.hash);
        if (!known || result.seeds > known.seeds) byHash.set(result.hash, result);
      }
    });
    const results = [...byHash.values()].sort((a, b) => b.seeds - a.seeds || b.peers - a.peers || b.size - a.size || a.title.localeCompare(b.title));
    return { results, errors };
  }
  return { sources: list, search };
}

export { TRACKERS, createApibaySource, createTorrentSearch, magnetFrom, speedClass };
