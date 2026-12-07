import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {DownloadFormats} = await import('../../ps5-react/runtime/js/download-formats.js');

const ROOT = '/mnt/ext1';

function queueOn(platform, apps) {
  const files = new Map(Object.entries(apps).map(([id, version]) =>
    [`/user/appmeta/${id}/param.json`, JSON.stringify({titleId: id, contentVersion: version})]));
  const enqueued = [];
  const fs = {
    exists: path => files.has(path) || path === ROOT,
    stat: path => files.has(path) ? {isFile: true, size: 4096, modified: 0} : null,
    diskUsage: () => ({free: 1024 ** 4}),
    mkdir() {}, writeFile() {}, rename() {}, remove() {}, removeAsync: async () => {},
    readFile: path => files.get(path) ?? '',
    readDir: () => [],
  };
  const downloads = {
    enqueue({destination}) {
      enqueued.push(destination);
      return {done: new Promise(() => {}), snapshot: {state: 'downloading'}, subscribe: () => () => {}, cancel() {}};
    },
  };
  const queue = createDownloadQueue({
    fs, downloads, formats: DownloadFormats, dataDir: '/data', stateDir: '/data/overdrive', platform,
    notifications: {show() {}}, power: {keepAwake() {}},
    sources: {resolve: async () => ({url: 'https://example.com/game'})},
  });
  return {queue, enqueued};
}

const game = {id: 'PPSA02343', title: 'It Takes Two'};
const release = version => ({
  id: 'r1', filename: 'PPSA02343-game-r1.exfat', url: 'https://example.com/game', format: 'exfat', version,
});

test('a release of the version already installed is refused, naming that version, and nothing is queued', () => {
  const {queue, enqueued} = queueOn('ps5', {PPSA02343: '01.200.000'});
  assert.throws(() => queue.enqueue(game, release('v01.200'), ROOT),
    {message: 'Already installed (v01.200). Uninstall it on the PS5 to download it again.', publicMessage: 'Already installed (v01.200). Uninstall it on the PS5 to download it again.'});
  assert.deepEqual(queue.snapshot(), []);
  assert.deepEqual(enqueued, []);
});

test('an older release than the installed one is refused too', () => {
  const {queue} = queueOn('ps5', {PPSA02343: '01.200.000'});
  assert.throws(() => queue.enqueue(game, release('01.100'), ROOT), {message: /^Already installed \(v01\.200\)\. Uninstall/});
});

test('a newer release than the installed one is queued as an update', () => {
  const {queue} = queueOn('ps5', {PPSA02343: '01.200.000'});
  assert.equal(queue.enqueue(game, release('01.500'), ROOT), 'PPSA02343/r1');
  assert.equal(queue.snapshot().length, 1);
});

test('a release without a version is refused while the game is installed, unless it is a reinstall', () => {
  const refused = queueOn('ps5', {PPSA02343: '01.200.000'});
  assert.throws(() => refused.queue.enqueue(game, release(''), ROOT), error =>
    /^Already installed \(v01\.200\)/.test(error.message) && !/Uninstall it/.test(error.message) && error.publicMessage === error.message);
  assert.deepEqual(refused.queue.snapshot(), []);
  const confirmed = queueOn('ps5', {PPSA02343: '01.200.000'});
  assert.equal(confirmed.queue.enqueue(game, release(''), ROOT, {reinstall: true}), 'PPSA02343/r1');
});

test('a game that is not installed is queued as before', () => {
  const {queue} = queueOn('ps5', {});
  assert.equal(queue.enqueue(game, release('01.200'), ROOT), 'PPSA02343/r1');
});

test('off the PS5 nothing counts as installed', () => {
  const {queue} = queueOn('desktop', {PPSA02343: '01.200.000'});
  assert.equal(queue.enqueue(game, release('01.200'), ROOT), 'PPSA02343/r1');
});
