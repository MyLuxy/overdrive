import { createServer } from 'node:http';
import { createWriteStream } from 'node:fs';
import { link, mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { decideRoute, isDirectFile } from './lib/route.mjs';
import { createTorbox } from './lib/torbox.mjs';
import { createTorrentSearch } from './lib/sources.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const data = resolve(process.env.DATA_DIR || '/data');
const downloadDir = resolve(process.env.DOWNLOAD_DIR || '/workspace/Overdrive');
const catalogDir = resolve(process.env.CATALOG_DIR || join(here, '../app/data'));
const uploadUrl = (process.env.PS5UPLOAD_URL || 'http://ps5upload:19113').replace(/\/+$/, '');
const settingsPath = join(data, 'settings.json'), jobsPath = join(data, 'jobs.json');
await Promise.all([mkdir(data, { recursive: true }), mkdir(downloadDir, { recursive: true })]);
async function load(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
const prowlarrUrl = process.env.PROWLARR_URL || 'http://prowlarr:9696';
const prowlarrKey = (process.env.PROWLARR_API_KEY || await readFile(join(here, '.prowlarr-key'), 'utf8').catch(error => {
  if (error.code === 'ENOENT') return '';
  throw error;
})).trim();
const settings = { prowlarrUrl, prowlarrKey, torboxKey: process.env.TORBOX_API_KEY || '', ps5Addr: process.env.PS5_ADDR || '', concurrency: 2, sources: [
  { id: 'apibay', name: 'The Pirate Bay', type: 'apibay', baseUrl: 'https://apibay.org', enabled: false },
  { id: 'torbt', name: 'TorBT', type: 'torbt', baseUrl: 'https://torbt.cz', enabled: false },
], ...await load(settingsPath, {}) };
const defaultProwlarr = () => ({ id: 'prowlarr', name: 'Prowlarr', type: 'prowlarr', baseUrl: settings.prowlarrUrl, key: settings.prowlarrKey, enabled: true });
if (!settings.sources.some(source => source.id === 'prowlarr')) settings.sources.unshift(defaultProwlarr());
if (settings.sources.some(s => s.id === 'prowlarr') && !settings.prowlarrMigrated) { for (const s of settings.sources) if (['apibay', 'torbt'].includes(s.id)) s.enabled = false; settings.prowlarrMigrated = true; }
function publicSource({ key, ...source }) { return source; }
function parseBaseUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) return;
  try {
    const url = new URL(value);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash) return url.href.replace(/\/+$/, '');
  } catch {}
}
const jobs = new Map((await load(jobsPath, [])).map(job => [job.id, job]));
let persistence = Promise.resolve();
function save(path, value) {
  const text = JSON.stringify(value, null, 2);
  const next = persistence.catch(() => {}).then(async () => {
    await writeFile(`${path}.tmp`, text, { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  });
  persistence = next;
  return next;
}
if (settings.prowlarrMigrated) await save(settingsPath, settings);
const saveJobs = () => save(jobsPath, [...jobs.values()]);
function update(job, fields) { Object.assign(job, fields); return saveJobs(); }
for (const job of jobs.values()) {
  if (['preparing', 'downloading'].includes(job.status)) job.status = 'queued';
  if (['transferring', 'installing'].includes(job.transferStatus)) Object.assign(job, { transferStatus: 'error', transferError: 'Transfer interrupted by restart.' });
}
if (jobs.size) await saveJobs();

const catalogSource = await readFile(join(catalogDir, 'catalog.js'), 'utf8');
const gamesBody = catalogSource.match(/\bvar\s+games\s*=\s*\[([\s\S]*?)^\s*\];/m)?.[1] ?? '';
const catalog = new Map();
for (const [, row] of gamesBody.matchAll(/^\s*(\{[^\r\n]*\}),?\s*$/gm)) {
  const string = (field, text = row) => {
    const match = text.match(new RegExp(`"${field}"\\s*:\\s*("(?:\\\\.|[^"\\\\])*")`));
    if (!match) return '';
    const literal = match[1].replace(/\\(?:\\|x([a-f\d]{2})|u\{([a-f\d]+)\})/gi, (raw, hex, point) => {
      if (hex) return `\\u00${hex}`;
      if (point && parseInt(point, 16) <= 0x10ffff) return JSON.stringify(String.fromCodePoint(parseInt(point, 16))).slice(1, -1);
      return raw;
    });
    try { return JSON.parse(literal); } catch { return literal.slice(1, -1); }
  };
  const id = string('id'), platform = string('platform');
  if (platform !== 'ps5' || !/^[\w-]+$/.test(id)) continue;
  catalog.set(id, { id, title: string('title'), platform, sizeGb: Number(row.match(/"sizeGb"\s*:\s*([\d.]+)/)?.[1]) || null,
    cover: string('cover', row.match(/"art"\s*:\s*\{([\s\S]*)/)?.[1] ?? '') });
}
let hostCache;
async function hosters() {
  const key = settings.torboxKey;
  if (!key) return [];
  if (hostCache?.key === key && hostCache.expires > Date.now()) return hostCache.promise;
  const promise = (async () => {
    try {
      const response = await fetch('https://api.torbox.app/v1/api/webdl/hosters', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000) });
      const { data } = response.ok ? await response.json() : {};
      return Array.isArray(data) ? data : [];
    } catch { return []; }
  })();
  hostCache = { key, expires: Date.now() + 300_000, promise };
  return promise;
}
async function releases(id) {
  if (!catalog.has(id)) throw failure(404, 'Game not found.');
  const rows = (await load(join(catalogDir, 'releases', `${id}.json`), [])).filter(release => release.platform === 'ps5');
  const supported = rows.some(row => !isDirectFile(row.url)) ? await hosters() : [];
  return rows.map(row => {
    const route = decideRoute(row, { torboxKey: settings.torboxKey, hosters: supported });
    const label = row.label || '';
    const kind = /\bDLCs?\b/i.test(label) && !/\b(?:game|full)\b|\+\s*(?:all\s+)?DLCs?|\bwith\s+(?:all\s+)?DLCs?|\bincl/i.test(label) ? 'DLC' : /\bUPDATE\b/i.test(label) ? 'Update' : /\bPATCH\b/i.test(label) ? 'Patch' : 'Base game';
    const named = [...label.matchAll(/\b(\d{1,2})\.xx\b/gi)].map(m => Number(m[1]));
    const requiredFirmware = named.length ? (/backport/i.test(label) ? Math.min(...named) : Math.max(...named)) : null;
    const formatKind = ['pkg', 'fpkg'].includes(row.format) ? 'Package' : ['ffpfsc', 'ffpfs', 'ffpkg', 'exfat'].includes(row.format) ? 'Image' : ['zip', 'rar', '7z', 'tar', 'tar.zst', 'tar.gz', 'tar.xz'].includes(row.format) ? 'Archive' : 'File';
    return { ...row, route, routeReason: route === 'TorBox' ? 'Supported host and size' : isDirectFile(row.url) ? 'Direct file URL' : 'No eligible TorBox route', kind, formatKind, requiredFirmware };
  });
}

const active = new Map(), live = new Set(['queued', 'preparing', 'downloading', 'browser']), claimed = new Set(), searchCache = new Map();
const clean = (name, fallback) => basename(String(name || '').replaceAll('\\', '/')).replace(/[^\w. ()+-]/g, '_').replace(/^\.+|[ .]+$/g, '').slice(0, 180) || fallback;
const destination = (job, name) => join(downloadDir, job.gameId || clean(job.title.toLowerCase().replace(/\W+/g, '-').replace(/^-|-$/g, ''), 'game'), clean(name, `${job.id}.bin`));
const urlName = url => { try { return decodeURIComponent(new URL(url).pathname.split('/').pop()); } catch { return ''; } };
function pump() {
  while (active.size < settings.concurrency) {
    const job = [...jobs.values()].find(entry => entry.status === 'queued' && !active.has(entry.id));
    if (!job) return;
    const controller = new AbortController();
    active.set(job.id, controller);
    void download(job, controller.signal).catch(console.error).finally(() => { active.delete(job.id); pump(); });
  }
}
async function inspect(url, signal, probe) {
  const response = await fetch(url, { signal, headers: probe ? { Range: 'bytes=0-0' } : undefined });
  if (/text\/html/i.test(response.headers.get('content-type') || '')) { await response.body?.cancel(); return null; }
  if (!response.body) throw new Error(`Download returned HTTP ${response.status} with no body.`);
  const reader = response.body.getReader();
  const first = await reader.read();
  if (/^\s*<(?:!DOCTYPE|html)/i.test(Buffer.from(first.value ?? []).toString('utf8'))) { await reader.cancel(); return null; }
  if (!response.ok) { await reader.cancel(); throw new Error(`Download returned HTTP ${response.status}.`); }
  return { reader, first, response };
}
async function browser(job, signal) {
  signal.throwIfAborted();
  const browserUrl = job.browserUrl || job.url;
  if (!browserUrl) throw new Error('No browser verification page is available for this magnet.');
  await update(job, { status: 'browser', browserUrl, speedBps: 0 });
}
async function download(job, signal) {
  let part, reader, claim;
  try {
    const continuation = job.probe;
    await update(job, { status: 'preparing', startedAt: Date.now(), finishedAt: null, bytesDone: 0, speedBps: 0 });
    signal.throwIfAborted();
    let url = job.url || job.browserUrl;
    let filename = job.filename, size = job.bytesTotal;
    if (!continuation && job.route === 'TorBox') {
      try {
        const prepared = await createTorbox({ key: settings.torboxKey }).prepare(job.magnet || url, { signal });
        ({ url, filename, sizeBytes: size } = prepared);
      } catch (error) {
        if (!url) throw error;
        return await browser(job, signal);
      }
    }
    let opened = await inspect(url, signal, continuation);
    if (!opened) return await browser(job, signal);
    reader = opened.reader;
    if (continuation && opened.response.status === 206) {
      await reader.cancel();
      opened = await inspect(url, signal, false);
      if (!opened) return await browser(job, signal);
      reader = opened.reader;
    }
    if (opened.response.status === 206) throw new Error('The source returned only part of the file.');
    const destPath = destination(job, filename || urlName(opened.response.url || url));
    await mkdir(dirname(destPath), { recursive: true });
    signal.throwIfAborted();
    if (claimed.has(destPath) || [...jobs.values()].some(other => other.id !== job.id && other.destPath === destPath && other.status === 'done')) throw new Error('Another job already owns this destination.');
    claimed.add(destPath); claim = destPath; part = `${destPath}.part`;
    await update(job, { status: 'downloading', destPath, bytesTotal: Number(opened.response.headers.get('content-length')) || size || 0 });
    const start = Date.now(); let lastSaved = start;
    async function* chunks() {
      for (let next = opened.first; !next.done; next = await reader.read()) {
        job.bytesDone += next.value.length;
        const now = Date.now();
        job.speedBps = Math.round(job.bytesDone * 1000 / Math.max(1, now - start));
        if (now - lastSaved >= 1000) { lastSaved = now; await saveJobs(); }
        yield next.value;
      }
    }
    await pipeline(chunks(), createWriteStream(part), { signal });
    signal.throwIfAborted();
    try { await link(part, destPath); } catch (error) { if (error?.code === 'EEXIST') throw new Error('A file with this name already exists in the destination folder.'); throw error; }
    await unlink(part);
    await update(job, { status: 'done', probe: false, finishedAt: Date.now(), bytesTotal: job.bytesDone, speedBps: 0 });
  } catch (error) {
    if (part) await rm(part, { force: true });
    await update(job, { status: signal.aborted ? 'cancelled' : 'error', finishedAt: Date.now(), speedBps: 0,
      ...(signal.aborted ? {} : { error: error.message }) });
  } finally { if (claim) claimed.delete(claim); await reader?.cancel().catch(() => {}); }
}

async function upload(path, body) {
  const response = await fetch(uploadUrl + path, { signal: AbortSignal.timeout(10_000), ...(body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }) });
  if (!response.ok) throw new Error(`Upload service returned HTTP ${response.status}.`);
  return response.json();
}
const bodyOf = value => value?.job ?? value?.item ?? value?.data ?? value;
async function poll(fetchItem, job, maxMs = 6 * 60 * 60_000) {
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    const item = await fetchItem();
    const state = String(item?.status ?? item?.state ?? '').toLowerCase();
    if (['failed', 'error', 'cancelled', 'canceled'].includes(state)) throw new Error(item.error || 'The upload service could not complete the operation.');
    if (['done', 'completed', 'success'].includes(state)) return;
    if (item?.code === 'interrupted') throw new Error('Upload service was interrupted.');
    const total = item?.bytesTotal ?? item?.bytes_total ?? item?.total_bytes;
    const done = item?.bytesDone ?? item?.bytes_done ?? item?.bytes_transferred ?? item?.bytes_sent;
    const progress = item?.progress?.fraction ?? item?.progress ?? item?.percent;
    const ratio = total > 0 && done != null ? done / total : progress != null ? Number(progress) / (item?.percent != null || Number(progress) > 1 ? 100 : 1) : NaN;
    if (Number.isFinite(ratio)) await update(job, { transferProgress: Math.min(1, Math.max(0, ratio)) });
    await sleep(2000);
  }
  throw new Error('Upload service timed out.');
}
async function transfer(job, addr) {
  try {
    const path = `/data/${basename(job.destPath)}`;
    const started = bodyOf(await upload('/api/transfer/file', { addr, src: job.destPath, dest: path }));
    const id = started?.job_id ?? started?.id;
    if (id == null) throw new Error('Upload service returned no job ID.');
    await poll(async () => bodyOf(await upload(`/api/jobs/${encodeURIComponent(id)}`)), job);
    await update(job, { transferStatus: 'installing', transferProgress: 0 });
    const queued = bodyOf(await upload('/api/queue', { console: addr, kind: 'install', request: { source: { console_path: path } } }));
    const itemId = queued?.id ?? queued?.item_id;
    if (itemId == null) throw new Error('Upload service returned no queue item ID.');
    await poll(async () => {
      try { return bodyOf(await upload(`/api/queue/${encodeURIComponent(itemId)}`)); }
      catch (error) { if (error.message.includes('HTTP 404')) return { status: 'done' }; throw error; }
    }, job);
    await update(job, { transferStatus: 'done', transferProgress: 1 });
  } catch (error) { await update(job, { transferStatus: 'error', transferError: error.message }); }
}

function failure(status, message) { return Object.assign(new Error(message), { status }); }
async function json(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length; if (size > 65_536) throw failure(413, 'Request too large.');
    chunks.push(chunk);
  }
  try { const value = JSON.parse(Buffer.concat(chunks).toString() || '{}'); if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(); return value; }
  catch { throw failure(400, 'Expected a JSON object.'); }
}
let serviceOnline = false;
async function checkUpload() {
  try { await upload('/api/version'); serviceOnline = true; } catch { serviceOnline = false; }
}
void checkUpload(); setInterval(checkUpload, 15_000).unref();
let prowlarrHealth;
function checkProwlarr() {
  if (!prowlarrHealth || Date.now() >= prowlarrHealth.expires) {
    const url = `${settings.prowlarrUrl.replace(/\/+$/, '')}/api/v1/health`;
    const status = fetch(url, { headers: { 'X-Api-Key': settings.prowlarrKey }, signal: AbortSignal.timeout(5000) })
      .then(response => { void response.body?.cancel().catch(() => {}); return response.ok; }, () => false);
    prowlarrHealth = { expires: Date.now() + 15_000, status };
  }
  return prowlarrHealth.status;
}
async function api(req, path, query) {
  const method = req.method;
  if (path === '/api/health' && method === 'GET') return { ok: true, downloadDir, ps5Addr: settings.ps5Addr, torboxKeySet: !!settings.torboxKey, uploadOnline: serviceOnline, prowlarrOnline: await checkProwlarr() };
  if (path === '/api/settings') {
    if (method === 'GET') return { ...settings, sources: settings.sources.map(publicSource), torboxKey: '', torboxKeySet: !!settings.torboxKey,
      prowlarrKey: '', prowlarrKeySet: !!settings.prowlarrKey, prowlarrKeyPrefix: settings.prowlarrKey.slice(0, 6) };
    if (method === 'POST') {
      const body = await json(req), next = {};
      for (const field of ['torboxKey', 'ps5Addr', 'prowlarrKey']) if (field in body) {
        if (typeof body[field] !== 'string' || body[field].length > 4096) throw failure(400, 'Invalid settings value.');
        next[field] = body[field].trim();
      }
      if ('prowlarrUrl' in body) {
        next.prowlarrUrl = parseBaseUrl(body.prowlarrUrl);
        if (!next.prowlarrUrl) throw failure(400, 'Enter an HTTP(S) Prowlarr URL.');
      }
      if ('concurrency' in body) {
        if (!Number.isInteger(body.concurrency) || body.concurrency < 1 || body.concurrency > 8) throw failure(400, 'Concurrency must be between 1 and 8.');
        next.concurrency = body.concurrency;
      }
      Object.assign(settings, next);
      if ('prowlarrUrl' in next || 'prowlarrKey' in next) {
        const source = settings.sources.find(entry => entry.id === 'prowlarr');
        if (source) Object.assign(source, { baseUrl: settings.prowlarrUrl, key: settings.prowlarrKey });
        else settings.sources.unshift(defaultProwlarr());
        prowlarrHealth = undefined;
      }
      await save(settingsPath, settings); pump(); return { ok: true };
    }
  }
  if (path === '/api/sources' && method === 'POST') {
    const { name, type, baseUrl, key } = await json(req);
    const url = parseBaseUrl(baseUrl);
    if (typeof name !== 'string' || !name.trim() || !['apibay', 'torbt', 'prowlarr'].includes(type) || !url) throw failure(400, 'Enter a name, supported type and HTTP(S) base URL.');
    if (type === 'prowlarr' && (typeof key !== 'string' || !key.trim() || key.length > 4096)) throw failure(400, 'Enter the API key for this Prowlarr source.');
    const source = { id: randomUUID(), name: name.trim(), type, baseUrl: url, enabled: true, ...(type === 'prowlarr' && { key: key.trim() }) };
    settings.sources.push(source); await save(settingsPath, settings); return publicSource(source);
  }
  const sourceMatch = path.match(/^\/api\/sources\/([^/]+)$/);
  if (sourceMatch && ['POST', 'DELETE'].includes(method)) {
    const source = settings.sources.find(entry => entry.id === sourceMatch[1]);
    if (!source) throw failure(404, 'Source not found.');
    if (method === 'DELETE') settings.sources = settings.sources.filter(entry => entry !== source);
    else { const { enabled } = await json(req); source.enabled = typeof enabled === 'boolean' ? enabled : !source.enabled; }
    await save(settingsPath, settings); return { ok: true };
  }
  if (path === '/api/search' && method === 'GET') {
    const q = (query.get('q') || '').trim().slice(0, 200);
    const matches = q ? [...catalog.values()].filter(game => game.title.toLowerCase().includes(q.toLowerCase())).slice(0, 20) : [];
    const cached = searchCache.get(q);
    if (cached && cached.at + 60_000 > Date.now()) return { catalog: matches, torrents: cached.torrents, errors: cached.errors, cached: true };
    const { results, errors } = await createTorrentSearch({ sources: settings.sources }).search(q);
    if (results.length) searchCache.set(q, { at: Date.now(), torrents: results, errors });
    return { catalog: matches, torrents: results, errors };
  }
  const releaseMatch = path.match(/^\/api\/games\/([\w-]+)\/releases$/);
  if (releaseMatch && method === 'GET') return releases(releaseMatch[1]);
  if (path === '/api/discover-ps5' && method === 'GET') {
    try { const result = await upload('/api/discover', {}); serviceOnline = true; return result; }
    catch (error) { serviceOnline = false; throw failure(502, error.message); }
  }
  if (path === '/api/jobs' && method === 'GET') return [...jobs.values()];
  if (path === '/api/jobs' && method === 'POST') {
    const body = await json(req);
    const job = { id: randomUUID(), status: 'queued', bytesDone: 0, bytesTotal: 0, speedBps: 0, startedAt: null, finishedAt: null };
    if (body.type === 'release') {
      const release = (await releases(body.gameId)).find(row => row.id === body.releaseId);
      if (!release) throw failure(404, 'Release not found.');
      Object.assign(job, { title: catalog.get(body.gameId).title, kind: 'catalog', source: release.provider || release.source,
        route: release.route, url: release.url, browserUrl: release.browserUrl, releaseId: release.id, gameId: body.gameId, filename: release.filename, bytesTotal: release.sizeBytes || 0 });
    } else if (body.type === 'magnet' && typeof body.magnet === 'string' && /^magnet:\?xt=urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})(?:&|$)/i.test(body.magnet)) {
      if (!settings.torboxKey) throw failure(400, 'Set a TorBox key before downloading a magnet.');
      Object.assign(job, { title: String(body.title || 'Game').slice(0, 300), kind: 'torrent', source: String(body.source || 'Torrent'), route: 'TorBox', magnet: body.magnet, bytesTotal: Math.max(0, Number(body.size) || 0) });
    } else throw failure(400, 'Choose a release or provide a valid magnet.');
    job.destPath = destination(job, job.filename || (job.url && urlName(job.url)));
    jobs.set(job.id, job); await saveJobs(); pump(); return job;
  }
  const match = path.match(/^\/api\/jobs\/([\w-]+)(?:\/(cancel|browser-continue|transfer|captured|capture-link))?$/);
  if (match) {
    const job = jobs.get(match[1]);
    if (!job) throw failure(404, 'Job not found.');
    if (!match[2] && method === 'GET') return job;
    if (method === 'POST' && match[2] === 'cancel') {
      if (!live.has(job.status)) throw failure(409, 'This job is not active.');
      active.get(job.id)?.abort();
      await update(job, { status: 'cancelled', finishedAt: Date.now(), speedBps: 0 }); return job;
    }
    if (method === 'POST' && match[2] === 'browser-continue') {
      if (job.status !== 'browser') throw failure(409, 'This job is not waiting for verification.');
      await update(job, { status: 'queued', probe: job.url === job.browserUrl }); pump(); return job;
    }
    if (method === 'POST' && match[2] === 'capture-link') {
      if (job.status !== 'browser') throw failure(409, 'This job is not waiting for verification.');
      // Overdrive's trick, PC-style: the /f/<id>/… page's file lives at the same id under /d/ — deterministic, no captcha needed server-side.
      const m = /^https?:\/\/[^/]+\/f\/([^/]+)(\/.*)?$/i.exec(job.browserUrl || job.url || '');
      if (!m) throw failure(400, 'Cannot derive the file link from this host.');
      const fileUrl = `${new URL(job.browserUrl).origin}/d/${m[1]}${m[2] || ''}`;
      const probe = await fetch(fileUrl, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(15_000) });
      if (!probe.ok && probe.status !== 206) throw failure(502, `File link returned HTTP ${probe.status}.`);
      await probe.body?.cancel();
      await update(job, { url: fileUrl, status: 'queued', probe: false }); pump(); return job;
    }
    if (method === 'POST' && match[2] === 'captured') {
      if (job.status !== 'browser') throw failure(409, 'This job is not waiting for verification.');
      const body = await json(req);
      console.log('[captured]', job.id, body.url);
      if (!/^https?:\/\//.test(String(body.url || ''))) throw failure(400, 'Invalid captured URL.');
      // Overdrive's rule (viking-capture.js): only VikingFile's own hosts or its S3/R2 gateways count.
      const capHost = (() => { try { return new URL(body.url).hostname; } catch { return ''; } })();
      if (!(capHost === 'vikingfile.com' || capHost.endsWith('.vikingfile.com') || capHost.endsWith('.s3.bhs.io.cloud.ovh.net') || capHost.endsWith('.s3.sbg.io.cloud.ovh.net') || capHost.endsWith('.r2.cloudflarestorage.com') || capHost.endsWith('.cloud.ovh.net'))) throw failure(400, 'That link is not a VikingFile file.');
      await update(job, { url: body.url, status: 'queued', probe: false }); pump(); return job;
    }
    if (method === 'POST' && match[2] === 'transfer') {
      if (job.status !== 'done' || ['transferring', 'installing'].includes(job.transferStatus)) throw failure(409, 'Job is not available for transfer.');
      const addr = settings.ps5Addr;
      if (!addr) throw failure(400, 'Set a games console address before sending.');
      await update(job, { transferStatus: 'transferring', transferProgress: 0, transferError: undefined });
      void transfer(job, addr).catch(console.error); return job;
    }
  }
  throw failure(404, 'Not found.');
}
const index = await readFile(join(here, 'web/index.html'));
createServer(async (req, res) => {
  try {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/proxy-page' && ['GET', 'POST'].includes(req.method)) {
      const target = searchParams.get('url');
      if (!/^https?:\/\//.test(target || '')) { res.writeHead(400).end('Bad URL.'); return; }
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const upstream = await fetch(target, { method: req.method, headers: { 'User-Agent': 'Mozilla/5.0', 'Content-Type': req.headers['content-type'] || 'application/x-www-form-urlencoded' }, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined });
      const text = await upstream.text();
      const injected = req.method === 'GET' ? text.replace(/<head([^>]*)>/i, `<head$1><base href="${upstream.url}">`).replace(/<\/body>/i, '<script>document.getElementById("download-link")?.addEventListener("click",()=>window.parent.postMessage({type:"download",href:document.getElementById("download-link").href},"*"))</script></body>') : text;
      const outHeaders = {}; for (const [k, v] of upstream.headers) if (!['content-length', 'content-encoding', 'transfer-encoding', 'connection'].includes(k.toLowerCase())) outHeaders[k] = v;
      outHeaders['Cache-Control'] = 'no-store';
      res.writeHead(upstream.status, outHeaders).end(injected); return;
    }
    if (pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(index); return;
    }
    const result = await api(req, pathname, searchParams);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(result));
  } catch (error) {
    if (!error.status) console.error(error);
    res.writeHead(error.status || 500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: error.status ? error.message : 'Internal server error.' }));
  }
}).listen(Number(process.env.PORT || 8080));
pump();
