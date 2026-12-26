import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');

// Without the console's filesystem access a title is refused statfs on every path: diskUsage throws
// "Operation not permitted" for /data as for /app0. The free space is then unknown, and a download
// goes ahead instead of failing before it starts; a drive that really is full still stops it.
const REFUSED = path => { throw new Error(`fs.diskUsage ${path}: Operation not permitted`); };
const MISSING = path => { throw new Error(`fs.diskUsage ${path}: No such file or directory`); };

function machine(diskUsage) {
  const files = new Map();
  const dirs = new Set(['/data']);
  const fs = {
    exists: path => dirs.has(path) || files.has(path),
    stat: path => dirs.has(path) ? {isDirectory: true, device: 'dev1', inode: 'root', modified: 0} :
      files.has(path) ? {isFile: true, size: 4096, modified: 0} : null,
    diskUsage,
    mkdir: path => { dirs.add(path); },
    writeFile: (path, data) => { files.set(path, data); },
    readFile: path => files.get(path) ?? '',
    rename: (source, target) => { if (files.has(source)) { files.set(target, files.get(source)); files.delete(source); } },
    readDir: () => [],
    remove: path => { files.delete(path); },
    removeAsync: async path => { files.delete(path); dirs.delete(path); },
  };
  return {files, dirs, fs};
}

function boot(box) {
  const downloads = {
    enqueue({destination}) {
      box.files.set(destination, 'game bytes');
      return {done: Promise.resolve({written: 4096}), snapshot: {state: 'completed'}, subscribe: () => () => {}, cancel: () => {}};
    },
  };
  const formats = {artifact: (release, where) => ({
    directory: where + '/downloads/files',
    destination: where + '/downloads/files/' + release.filename,
    nextAction: 'downloaded',
  })};
  return createDownloadQueue({
    fs: box.fs, downloads, formats, dataDir: '/data', platform: 'desktop',
    notifications: {show() {}}, power: {keepAwake() {}},
    sources: {resolve: async () => ({url: 'https://example.com/game.pkg'})},
  });
}

async function settled(queue, id, states) {
  for (const until = Date.now() + 5000; Date.now() < until;) {
    const job = queue.snapshot().find(item => item.id === id);
    if (states.includes(job?.state)) return job;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('Queue did not settle: ' + JSON.stringify(queue.snapshot().find(item => item.id === id)));
}

const release = {id: 'source-1', filename: 'game.pkg', url: 'https://example.com/game.pkg', format: 'pkg', sizeBytes: 4096};

test('a refused diskUsage leaves the space unknown and the download runs', async () => {
  const box = machine(REFUSED);
  const queue = boot(box);
  const id = queue.enqueue({id: 'PPSA28000', title: 'Demo'}, release, '/data');
  const job = await settled(queue, id, ['downloaded', 'file-downloaded', 'failed']);
  assert.equal(job.state, 'file-downloaded', job.error);
  assert.equal(box.files.get('/data/downloads/files/game.pkg'), 'game bytes');
});

test('a drive that is really full is still refused', () => {
  const queue = boot(machine(() => ({total: 1024 ** 3, free: 1024})));
  assert.throws(() => queue.enqueue({id: 'PPSA28000', title: 'Demo'}, release, '/data'), /Not enough space/);
});

test('a drive that is gone still throws', () => {
  const queue = boot(machine(MISSING));
  assert.throws(() => queue.enqueue({id: 'PPSA28000', title: 'Demo'}, release, '/data'), /No such file/);
});
