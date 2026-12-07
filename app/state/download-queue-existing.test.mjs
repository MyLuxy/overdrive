import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {DownloadFormats} = await import('../../ps5-react/runtime/js/download-formats.js');

const ROOT = '/mnt/ext1';

function queueWith(existing) {
  const files = new Set(existing);
  const enqueued = [];
  const fs = {
    exists: path => files.has(path) || path === ROOT,
    stat: path => files.has(path) ? {isFile: true, size: 4096, modified: 0} : null,
    diskUsage: () => ({free: 1024 ** 4}),
    mkdir() {}, writeFile() {}, readFile: () => '', rename() {}, readDir: () => [], remove() {}, removeAsync: async () => {},
  };
  const downloads = {
    enqueue({destination}) {
      enqueued.push(destination);
      return {done: new Promise(() => {}), snapshot: {state: 'downloading'}, subscribe: () => () => {}, cancel() {}};
    },
  };
  const queue = createDownloadQueue({
    fs, downloads, formats: DownloadFormats, dataDir: '/data', platform: 'desktop',
    notifications: {show() {}}, power: {keepAwake() {}},
    sources: {resolve: async () => ({url: 'https://example.com/game'})},
  });
  return {queue, enqueued};
}

const game = {id: 'PPSA02343', title: 'Demo'};
const binary = {id: 'r1', filename: 'PPSA02343-game-01.200-r1.binary', url: 'https://example.com/game', format: 'binary'};

test('a release whose package is already in packages/ is refused before it downloads', () => {
  const pkg = `${ROOT}/downloads/packages/PPSA02343-game-01.200-r1.pkg`;
  const {queue, enqueued} = queueWith([pkg]);
  assert.throws(() => queue.enqueue(game, binary, ROOT), error => error.message.includes(pkg) && /already/i.test(error.message) && error.publicMessage === error.message);
  assert.deepEqual(queue.snapshot(), []);
  assert.deepEqual(enqueued, []);
});

test('a release whose game image is already in homebrew/ is refused before it downloads', () => {
  const image = `${ROOT}/homebrew/PPSA02343-game-01.200-r1.ffpkg`;
  const {queue} = queueWith([image]);
  assert.throws(() => queue.enqueue(game, binary, ROOT), error => error.message.includes(image));
});

test('a package release already downloaded names the file it found', () => {
  const pkg = `${ROOT}/downloads/packages/PPSA02343-game-01.200-r1.pkg`;
  const {queue} = queueWith([pkg]);
  const release = {...binary, filename: 'PPSA02343-game-01.200-r1.pkg', format: 'pkg'};
  assert.throws(() => queue.enqueue(game, release, ROOT), error => error.message.includes(pkg));
});

test('a release with nothing on disk is queued as before', () => {
  const {queue} = queueWith([]);
  const id = queue.enqueue(game, binary, ROOT);
  assert.equal(id, 'PPSA02343/r1');
  assert.equal(queue.snapshot().length, 1);
});
