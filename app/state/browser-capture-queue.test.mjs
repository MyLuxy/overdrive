import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';
register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {BrowserRequired} = await import('./download-sources.js');

const page = 'https://datanodes.to/abc123def456';
const file = 'https://edge01.fetchio.cc/f/0123456789abcdef?sig=abcdefgh12345678';
async function until(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('Queue condition timed out');
}
function fixture(wait, probe) {
  const files = new Map(), directories = new Set(['/data']);
  const downloads = [], probes = [], opened = [], waits = [], captures = [];
  let finish;
  const queue = createDownloadQueue({
    fs: {
      exists: p => files.has(p) || directories.has(p),
      stat: p => directories.has(p) ? {isDirectory: true, device: 1, inode: 1} : null,
      mkdir: p => directories.add(p), writeFile: (p, text) => files.set(p, text),
      readFile: p => files.get(p) ?? '', readDir: () => [],
      rename: (from, to) => {files.set(to, files.get(from)); files.delete(from);},
      remove: p => files.delete(p), diskUsage: () => ({free: 1024 ** 4}),
    },
    dataDir: '/data', platform: 'desktop',
    formats: {artifact: (_, root) => ({directory: root + '/downloads', destination: root + '/downloads/Game.bin', nextAction: 'downloaded'})},
    sources: {resolve: async () => {throw new BrowserRequired(page);}},
    http: {request: async (url, options) => {
      probes.push({url, options});
      if (probe) return probe(url, options, probes.length);
      if (probes.length === 1) return {ok: false, status: 503, headers: {}, text: async () => ''};
      return {ok: true, status: 206, headers: {'content-range': 'bytes 0-0/4096',
        'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="PPSA99900.bin"'}, text: async () => 'x'};
    }},
    archives: {streams: false, supportsAsyncInspection: false, inspect: () => ({kind: null})},
    notifications: {show() {}}, power: {keepAwake() {}},
    linking: {openURL(url) {opened.push(url); return true;}},
    browserCapture: {capture(options) {captures.push(options); return {
      done: new Promise(resolve => {finish = resolve;}), cancel() {},
      subscribe(callback) {callback({state: 'capturing'}); return () => {};},
    };}},
    wait: async ms => {waits.push(ms); await wait?.();},
    downloads: {enqueue(options) {
      downloads.push(options); files.set(options.destination, 'bytes');
      let stop;
      return {done: new Promise((_, reject) => {stop = reject;}), subscribe: () => () => {}, cancel() {stop(new Error('Cancelled'));}};
    }},
  });
  const id = queue.enqueue({id: 'PPSA99900', title: 'Fixture'}, {id: 'source', format: 'binary', filename: 'Game.bin', url: page}, '/data');
  return {queue, id, probes, downloads, opened, waits, captures, finish: (url = file) => finish({url})};
}

test('DataNodes scans past another provider and an HTML candidate, then downloads only the validated gateway', async () => {
  const f = fixture(undefined, (_, __, count) => count === 1 ?
    {ok: true, status: 200, headers: {'content-type': 'text/html', 'content-length': '30'}, text: async () => '<html>not a file</html>'} :
    {ok: true, status: 206, headers: {'content-range': 'bytes 0-0/4096',
      'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="PPSA99900.7z"'}, text: async () => 'x'});
  await until(() => f.queue.snapshot()[0]?.state === 'awaiting-browser');
  f.queue.openBrowser(f.id);
  await until(() => f.opened.length === 1);
  const other = 'https://vikingfile.com/d/Ab01234567/PPSA99900.7z';
  f.finish(other);
  await until(() => f.captures.length === 2);
  assert.equal(f.probes.length, 0);
  assert.equal(f.captures[1].resume, true);
  assert.deepEqual(f.captures[1].rejected, [other]);
  const html = 'https://dl3.datanodes.to/d/archive/PPSA99900.7z';
  f.finish(html);
  await until(() => f.captures.length === 3);
  assert.equal(f.downloads.length, 0);
  f.finish();
  await until(() => f.downloads.length === 1);
  assert.equal(f.downloads[0].url, file);
  assert.equal(f.downloads[0].headers.Referer, page);
  assert.equal(f.opened.length, 1, 'resuming capture must not reopen the page');
  f.queue.pause(f.id);
});

test('a captured gateway returning 503 is retried after cooldown with the source Referer', async () => {
  const f = fixture();
  await until(() => f.queue.snapshot()[0]?.state === 'awaiting-browser');
  f.queue.openBrowser(f.id);
  await until(() => f.opened.length === 1);
  f.finish();
  await until(() => f.downloads.length === 1);
  assert.equal(f.probes.length, 2);
  assert.deepEqual(f.waits, [8000]);
  assert.equal(f.downloads[0].headers.Referer, page);
  assert.equal(f.downloads[0].url, file);
  f.queue.pause(f.id);
});

test('cancelling during cooldown prevents a second probe and download', async () => {
  let resume;
  const f = fixture(() => new Promise(resolve => {resume = resolve;}));
  await until(() => f.queue.snapshot()[0]?.state === 'awaiting-browser');
  f.queue.openBrowser(f.id);
  await until(() => f.opened.length === 1);
  f.finish();
  await until(() => resume);
  f.queue.cancelBrowserCapture(f.id);
  resume();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(f.probes.length, 1);
  assert.equal(f.downloads.length, 0);
});
