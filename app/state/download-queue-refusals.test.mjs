import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {createMailbox} = await import('../../remote/service/mailbox.js');

const ROOT = '/data';

function memoryFs(files = new Map()) {
  const dirs = new Set([ROOT]);
  return {
    files,
    exists: path => dirs.has(path) || files.has(path),
    stat: path => dirs.has(path) ? {isDirectory: true, device: 'dev1', inode: 'root', modified: 0} :
      files.has(path) ? {isFile: true, size: 4096, modified: 0} : null,
    diskUsage: () => ({free: 1024 ** 4}),
    mkdir: path => { dirs.add(path); },
    writeFile: (path, data) => { files.set(path, data); },
    readFile: path => { if (!files.has(path)) throw Object.assign(new Error('missing'), {code: 'ENOENT'}); return files.get(path); },
    rename: (source, target) => { files.set(target, files.get(source)); files.delete(source); },
    chmod() {},
    readDir: dir => [...files.keys()].filter(path => path.startsWith(dir + '/'))
      .map(path => ({name: path.slice(dir.length + 1), isFile: true})),
    remove: path => { files.delete(path); },
    removeAsync: async path => { files.delete(path); },
  };
}

function queueOn(fs) {
  const hanging = {done: new Promise(() => {}), snapshot: {state: 'downloading'}, subscribe: () => () => {}, cancel() {}};
  return createDownloadQueue({
    fs, dataDir: ROOT, platform: 'desktop',
    downloads: {enqueue: () => hanging},
    formats: {artifact: (release, where) => ({
      directory: where + '/downloads/files',
      destination: where + '/downloads/files/' + release.filename,
      nextAction: 'downloaded',
    })},
    notifications: {show() {}}, power: {keepAwake() {}},
    sources: {resolve: async () => ({url: 'https://example.com/game.pkg'})},
  });
}

const GAME = {id: 'PPSA28000', title: 'Demo'};
const release = (id, extra = {}) => ({id, filename: 'game.pkg', url: 'https://example.com/game.pkg', format: 'pkg', ...extra});

function refusal(action) {
  try { action(); } catch (error) { return error; }
  assert.fail('expected a refusal');
}

test('a release whose file is already on the drive is refused with a message the service passes on', () => {
  const fs = memoryFs();
  fs.files.set(ROOT + '/downloads/files/game.pkg', 'bytes');
  const error = refusal(() => queueOn(fs).enqueue(GAME, release('a'), ROOT));
  assert.match(error.message, /already/i);
  assert.equal(error.publicMessage, error.message);
});

test('a release sharing a queued release\'s filename is refused with a message the service passes on', () => {
  const queue = queueOn(memoryFs());
  queue.enqueue(GAME, release('a'), ROOT);
  const error = refusal(() => queue.enqueue(GAME, release('b'), ROOT));
  assert.equal(error.publicMessage, 'Another queued release owns this filename.');
});

test('a release the catalog marks unavailable is refused with its reason', () => {
  const error = refusal(() => queueOn(memoryFs()).enqueue(GAME, release('a', {unavailableReason: 'This file was removed.'}), ROOT));
  assert.equal(error.publicMessage, 'This file was removed.');
});

test('the service mailbox answers the app with the refusal, and still hides an unexpected error', async () => {
  const quiet = {emit() {}, error() {}};
  const box = createMailbox(memoryFs(), '/data/ipc', quiet);
  const queue = queueOn(memoryFs(new Map([[ROOT + '/downloads/files/game.pkg', 'bytes']])));
  const reason = refusal(() => queue.enqueue(GAME, release('a'), ROOT)).message;
  box.submit('refused', 'queue.enqueue', []);
  box.submit('crashed', 'queue.pause', []);
  await box.drain(request => {
    if (request.method === 'queue.enqueue') return queue.enqueue(GAME, release('a'), ROOT);
    throw new TypeError('job2 is undefined');
  });
  assert.equal(box.response('refused').error, reason);
  assert.equal(box.response('crashed').error, 'The service could not complete this action.');
});

test('a link typed for a download that waits on its host is refused with a message the service passes on', async () => {
  const queue = createDownloadQueue({
    fs: memoryFs(), dataDir: ROOT, platform: 'desktop',
    downloads: {enqueue: () => ({done: new Promise(() => {}), snapshot: {state: 'downloading'}, subscribe: () => () => {}, cancel() {}})},
    formats: {artifact: (release, where) => ({directory: where + '/downloads/files', destination: where + '/downloads/files/' + release.filename, nextAction: 'downloaded'})},
    notifications: {show() {}}, power: {keepAwake() {}},
    sources: {resolve: async () => { throw Object.assign(new Error('Browser verification required'), {name: 'BrowserRequired', browserUrl: 'https://host.example/f/1'}); }},
  });
  const id = queue.enqueue(GAME, release('a', {url: '', browserUrl: 'https://host.example/f/1', requiresBrowser: true}), ROOT);
  for (const until = Date.now() + 5000; queue.snapshot().find(job => job.id === id)?.state !== 'awaiting-browser' && Date.now() < until;)
    await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(queue.snapshot().find(job => job.id === id)?.state, 'awaiting-browser');
  const error = refusal(() => queue.continueWithURL(id, 'https://'));
  assert.equal(error.publicMessage, 'Invalid HTTP URL.');
});
