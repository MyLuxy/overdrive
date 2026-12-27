export const TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce', 'udp://open.tracker.cl:1337/announce',
  'udp://open.demonii.com:1337/announce', 'udp://exodus.desync.com:6969/announce',
  'udp://tracker.torrent.eu.org:451/announce', 'udp://tracker.dler.org:6969/announce',
];
export function magnetFrom(hash, name, trackers = TRACKERS) {
  return `magnet:?xt=urn:btih:${hash.toLowerCase()}&dn=${encodeURIComponent(name)}` + trackers.map(tracker => `&tr=${encodeURIComponent(tracker)}`).join('');
}
const valid = (hash, title, excluded) => /^[a-f0-9]{40}$/i.test(hash) && !/^0+$/.test(hash) && /(?:PS[ ._-]*[45]|PPSA|CUSA)/i.test(title) && !excluded.test(title);
const result = (source, hash, title, size, seeds = 0, peers = 0) => ({
  hash: hash.toLowerCase(), title, size, seeds, peers, magnet: magnetFrom(hash, title), source: source.id, sourceName: source.name,
});
export function parseApibay(entries, source) {
  if (!Array.isArray(entries)) throw new Error('Invalid source response.');
  return entries.flatMap(entry => {
    const title = String(entry?.name ?? '').trim(), hash = entry?.info_hash;
    return (entry?.category == null || String(entry.category) === '403') && valid(hash, title, /PC|Windows|Win32|Win64|Steam|GOG|FitGirl|Dodi/i)
      ? [result(source, hash, title, +entry.size || 0, +entry.seeders || 0, +entry.leechers || 0)] : [];
  });
}
const decode = value => value.replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, code) => {
  if (!code.startsWith('#')) return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[code.toLowerCase()];
  const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  return point <= 0x10ffff ? String.fromCodePoint(point) : match;
}).trim();
export function parseTorbt(html, source) {
  const matches = html.matchAll(/<a\b[^>]*\shref\s*=\s*["']\/magnet\/([a-f0-9]{40})["'][^>]*>([\s\S]*?)<\/a>\s*<\/div>\s*<div\b[^>]*>([\s\S]*?)<\/div>/gi);
  return [...matches].flatMap(([, hash, name, size]) => {
    const title = decode(name);
    if (!valid(hash, title, /PC|Windows|Steam|GOG|FitGirl/i)) return [];
    const [, number, units] = decode(size).match(/([\d.,]+)\s*([KMGT]?)(?:i)?B\b/i) ?? [];
    return [result(source, hash, title, number ? Math.round(Number(number.replace(',', '.')) * 1024 ** ' KMGT'.indexOf(units.toUpperCase() || ' ')) : 0)];
  });
}
export async function searchProwlarr({ http = fetch, baseUrl, key }, query) {
  const res = await http(`${baseUrl.replace(/\/+$/, '')}/api/v1/search?query=${encodeURIComponent(query)}&categories=1000&categories=1180&categories=8000&limit=50`, {
    headers: { 'X-Api-Key': key }, signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const entries = await res.json();
  if (!Array.isArray(entries)) throw new Error('Invalid source response.');
  const kept = entries.filter(entry => entry?.downloadUrl && ((entry.categories || []).some(c => c.id === 1180) || /PS5|PPSA|PlayStation 5/i.test(entry.title)));
  const out = [];
  for (const entry of kept) {
    // Prowlarr's downloadUrl redirects to a magnet, or serves a .torrent file — resolve to a magnet either way.
    const res = await http(entry.downloadUrl.replace(/^https?:\/\/[^/]+/, baseUrl.replace(/\/+$/, '')), { headers: { 'X-Api-Key': key }, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    const loc = res.headers.get('location');
    if (loc && /^magnet:/i.test(loc)) { out.push({ hash: /[?&]xt=urn:btih:([a-f0-9]{40})/i.exec(loc)?.[1] ?? '', title: entry.title, size: +entry.size || 0, seeds: +entry.seeders || 0, peers: +entry.leechers || 0, magnet: loc, source: 'prowlarr', sourceName: entry.indexer }); continue; }
    if (res.status === 200 && /x-bittorrent/.test(res.headers.get('content-type') || '')) {
      const buf = new Uint8Array(await res.arrayBuffer());
      let i = buf.indexOf(100) + 1; // 'd' — first key of the top-level dict
      while (i < buf.length && buf[i] !== 105) i++; // 'i' — the info dict
      const start = i + 1; let depth = 1;
      for (; i < buf.length; i++) { if (buf[i] === 100) depth++; else if (buf[i] === 101) { if (--depth === 0) break; } }
      const hash = [...buf.subarray(start, i)].map(b => b.toString(16).padStart(2, '0')).join('');
      out.push({ hash, title: entry.title, size: +entry.size || 0, seeds: +entry.seeders || 0, peers: +entry.leechers || 0, magnet: magnetFrom(hash, entry.title), source: 'prowlarr', sourceName: entry.indexer });
    }
  }
  return out;
}
export function createTorrentSearch({ sources = [], http = fetch } = {}) {
  return { async search(query) {
    const text = String(query ?? '').trim(), list = sources.filter(source => source.enabled !== false);
    const byHash = new Map(), errors = [];
    if (!text) return { results: [], errors };
    const q = encodeURIComponent(text);
    const outcomes = await Promise.allSettled(list.map(async source => {
      if (source.search) return source.search(text);
      if (source.type === 'prowlarr') return searchProwlarr({ http, baseUrl: source.baseUrl, key: source.key }, text);
      const api = source.type === 'apibay';
      const res = await http(`${source.baseUrl.replace(/\/+$/, '')}${api ? `/q.php?q=${q}&cat=403` : `/search/${q}`}`, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return api ? parseApibay(await res.json(), source) : parseTorbt(await res.text(), source);
    }));
    outcomes.forEach((outcome, i) => {
      if (outcome.status === 'rejected') {
        errors.push({ source: list[i].id, sourceName: list[i].name, message: outcome.reason?.message ?? String(outcome.reason) });
      } else for (const item of outcome.value) {
        if (!byHash.has(item.hash) || item.seeds > byHash.get(item.hash).seeds) byHash.set(item.hash, item);
      }
    });
    return { results: [...byHash.values()].sort((a, b) => b.seeds - a.seeds), errors };
  } };
}
