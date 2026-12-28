// Issue #226: a VikingFile link that expires deep into a large game asks for the check again, and the
// new link goes on with the partial file.
import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {createSourceResolver} = await import('./download-sources.js');

const PAGE = 'https://vikingfile.com/f/Abc123XyZ9', NAME = 'Game.exfat', TOTAL = 200e9;
async function until(predicate, what) {
  for (let n = 0; n < 300; n++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail(what);
}

test('a new check after the link expired keeps what was downloaded', async () => {
  const files = new Map(), directories = new Set(['/data']), removed = [], transport = [];
  const fs = {
    exists: path => files.has(path) || directories.has(path),
    stat: path => directories.has(path) ? {isDirectory: true, device: 1, inode: 1, modified: 0} : files.has(path) ? {isFile: true, size: 50e9, modified: 0} : null,
    diskUsage: () => ({free: 1024 ** 4}), mkdir: path => directories.add(path),
    writeFile: (path, data) => files.set(path, data), readFile: path => files.get(path) ?? '',
    rename: (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    readDir: () => [], remove: path => { removed.push(path); files.delete(path); },
    removeAsync: async path => { removed.push(path); files.delete(path); },
  };
  const http = {request: async (url, options = {}) => options.headers?.Range
    ? {ok: true, status: 206, headers: {'content-range': `bytes 0-0/${TOTAL}`, 'content-length': '1', 'content-type': 'application/octet-stream', etag: '"x"'}, text: async () => 'x'}
    : {ok: true, status: 200, url, headers: {}, text: async () => `<b id="filename">${NAME}</b><b id="size">200.00 GB</b>`}};
  let captured = 0;
  const queue = createDownloadQueue({fs, http, dataDir: '/data', platform: 'desktop', sources: createSourceResolver({http}),
    browserCapture: {capture() {
      const url = `https://vikingfile.com/d/Abc123XyZ${++captured}/${NAME}`;
      return {snapshot: {state: 'capturing'}, subscribe(listener) { listener({state: 'capturing'}); return () => {}; }, done: Promise.resolve({url}), cancel() {}};
    }},
    linking: {openURL: () => true},
    downloads: {enqueue(options) {
      transport.push(options);
      const part = `${options.destination}.part`;
      if (transport.length > 1) return {done: new Promise(() => {}), subscribe: () => () => {}, cancel() {}};
      files.set(part, 'part');
      let fail;
      const done = new Promise((_, reject) => { fail = reject; });
      return {done, cancel() {}, subscribe(listener) {
        listener({state: 'downloading', completedBytes: 50e9, total: TOTAL});
        setTimeout(() => fail(new Error('provider denied the file; link expired or browser verification required (HTTP 403)')), 5);
        return () => {};
      }};
    }},
    formats: {artifact: (entry, root) => ({directory: root + '/homebrew', destination: root + '/homebrew/' + entry.filename, nextAction: 'shadowmount'})},
    notifications: {show() {}}, power: {keepAwake() {}},
  });
  const id = queue.enqueue({id: 'PPSA99900', title: 'Game'}, {id: 'source', filename: NAME, format: 'exfat', url: PAGE, browserUrl: PAGE, requiresBrowser: true, sizeBytes: TOTAL}, '/data');
  const job = () => queue.snapshot()[0];
  await until(() => job().state === 'awaiting-browser', 'first check');
  queue.openBrowser(id);
  await until(() => transport.length === 1 && job().state === 'awaiting-browser', 'expired: second check');
  assert.equal(job().written, 50e9);
  queue.openBrowser(id);
  await until(() => transport.length === 2, 'second transfer');
  assert.deepEqual(removed, []);
  assert.equal(job().written, 50e9);
  assert.notEqual(transport[1].url, transport[0].url);
  for (const field of ['destination', 'rangeBytes', 'expectedBytes', 'sha256']) assert.equal(transport[1][field], transport[0][field], field);
});
