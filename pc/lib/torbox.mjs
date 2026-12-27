import { setTimeout as sleep } from 'node:timers/promises';

export function ready(item) {
  return !!item && (item.download_finished === true || item.download_present === true
    || /^(cached|completed|uploading)$/i.test(item.download_state) || (Number(item.progress) >= 1 && Number(item.size) > 0));
}

export function pickFile(files) {
  return Array.isArray(files) ? files.reduce((best, file) => file?.id != null && (!best || (+file.size || 0) > (+best.size || 0)) ? file : best, null) : null;
}

export function createTorbox({ http = fetch, key, wait = sleep, timeoutMs = 30 * 60_000 }) {
  async function call(path, signal, body) {
    const response = await http(`https://api.torbox.app/v1/api/${path}`, {
      signal, method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`,
        ...(body && { 'Content-Type': 'application/x-www-form-urlencoded' }) }, body,
    });
    const answer = await response.json();
    if (!response.ok || answer.success === false) throw new Error(`TorBox request failed (HTTP ${response.status}).`);
    return answer.data;
  }
  return { async prepare(input, { signal } = {}) {
    if (!key) throw new Error('Set a TorBox key before downloading a magnet.');
    signal = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    const torrent = /^magnet:/i.test(input);
    const section = torrent ? 'torrents' : 'webdl';
    const idField = torrent ? 'torrent_id' : 'web_id';
    const data = await call(`${section}/${torrent ? 'createtorrent' : 'createwebdownload'}`, signal,
      `${torrent ? 'magnet' : 'link'}=${encodeURIComponent(input)}`);
    const created = Array.isArray(data) ? data[0] : data;
    const id = created?.[idField] || created?.id || created?.webdownload_id;
    if (!id) throw new Error('TorBox returned no download ID.');
    for (let delay = 2000; ; delay = 5000) {
      await wait(delay, undefined, { signal });
      const list = await call(`${section}/mylist?id=${encodeURIComponent(id)}`, signal);
      const item = Array.isArray(list) ? list.find(row => String(row.id ?? row[idField]) === String(id)) ?? (list.length === 1 ? list[0] : null) : list;
      if (/^(error|failed|missingfiles|uploaderror|downloaderror)$/i.test(item?.download_state)) throw new Error('TorBox could not fetch the download.');
      const file = ready(item) && pickFile(item.files);
      if (!file) continue;
      const url = await call(`${section}/requestdl?${new URLSearchParams({ token: key, [idField]: id, file_id: file.id })}`, signal);
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('TorBox returned no download URL.');
      return { url, filename: file.short_name || file.name || new URL(url).pathname.split('/').pop(), sizeBytes: +file.size || 0 };
    }
  } };
}
