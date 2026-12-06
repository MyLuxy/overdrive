import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');

const ROOT = '/mnt/ext1';
const PART = `${ROOT}/downloads/files/game.binary.part`;

function downloading() {
  const files = new Set([ROOT]);
  const partial = {calls: 0, watching: false};
  const touch = path => { if (partial.watching && path === PART) partial.calls++; };
  const fs = {
    exists: path => { touch(path); return files.has(path); },
    stat: path => { touch(path); return path === ROOT ? {isDirectory: true, device: 'dev', inode: 'root', modified: 0} : files.has(path) ? {isFile: true, size: 4096, modified: 0} : null; },
    diskUsage: () => ({free: 1024 ** 4}),
    mkdir() {}, writeFile: path => { files.add(path); }, readFile: () => '',
    rename: (source, target) => { files.delete(source); files.add(target); }, readDir: () => [], removeAsync: async () => {},
  };
  let listener;
  const ready = new Promise(resolve => {
    fs.ready = resolve;
  });
  const downloads = {
    enqueue() {
      files.add(PART);
      return {
        done: new Promise(() => {}), snapshot: {state: 'downloading'},
        subscribe: next => { listener = next; fs.ready(); return () => {}; }, cancel() {},
      };
    },
  };
  const inspected = [];
  const archives = {
    streams: true, supportsAsyncInspection: true,
    inspect: () => { throw new Error('synchronous read used'); },
    async inspectAsync(paths) { inspected.push(paths[0]); return {kind: null}; },
  };
  const formats = {artifact: (release, where) => ({
    directory: `${where}/downloads/files`, destination: `${where}/downloads/files/${release.filename}`, nextAction: 'downloaded',
  })};
  const queue = createDownloadQueue({
    fs, downloads, archives, formats, dataDir: '/data', platform: 'desktop',
    notifications: {show() {}}, power: {keepAwake() {}},
    sources: {resolve: async () => ({url: 'https://example.com/game'})},
  });
  queue.enqueue({id: 'PPSA02343', title: 'Demo'}, {id: 'r1', filename: 'game.binary', url: 'https://example.com/game', format: 'binary'}, ROOT);
  return {partial, inspected, ready, tick: progress => listener(progress)};
}

test('progress while downloading starts the header check without touching the partial file here', async () => {
  const run = downloading();
  await run.ready;
  run.partial.watching = true;
  for (let i = 0; i < 20; i++) run.tick({state: 'downloading', written: 128 * 1024 ** 2, total: 40 * 1024 ** 3});
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(run.partial.calls, 0);
  assert.deepEqual(run.inspected, [PART]);
});

test('no header check starts before any byte is written', async () => {
  const run = downloading();
  await run.ready;
  for (let i = 0; i < 20; i++) run.tick({state: 'connecting', written: 0, total: 40 * 1024 ** 3});
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(run.inspected, []);
});
