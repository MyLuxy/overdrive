import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {DownloadFormats} = await import('../../ps5-react/runtime/js/download-formats.js');

// Issue #232: a source listed as an exFAT image or a PKG that is really an archive holding it.
function harness({format, filename = `game.${format}`, found, artifacts = [], present = []}) {
  const files = new Map(present.map(path => [path, 'older file'])), dirs = new Set(['/data']), extractions = [];
  const fs = {
    exists: path => dirs.has(path) || files.has(path),
    stat: path => dirs.has(path) ? {isDirectory: true, device: 'dev', inode: 'root', modified: 0} : files.has(path) ? {isFile: true, size: 4096, modified: 0} : null,
    diskUsage: () => ({free: 1024 ** 4}),
    mkdir: path => { dirs.add(path); },
    writeFile: (path, data) => { files.set(path, data); },
    readFile: path => files.get(path) ?? '',
    rename: (from, to) => { if (files.has(from)) { files.set(to, files.get(from)); files.delete(from); } },
    readDir: () => [],
    removeAsync: async path => { files.delete(path); dirs.delete(path); },
  };
  const queue = createDownloadQueue({
    fs, formats: DownloadFormats, dataDir: '/data', platform: 'desktop',
    downloads: {enqueue({destination}) {
      files.set(destination, 'downloaded');
      files.set(`${destination}.complete`, 'receipt');
      return {done: Promise.resolve({written: 4096}), snapshot: {state: 'completed'}, subscribe: () => () => {}, cancel() {}};
    }},
    archives: {
      streams: true, supportsAsyncInspection: true, inspect() { throw new Error('synchronous read used'); },
      async inspectAsync() { if (found instanceof Error) throw found; return found; },
      extract(options) {
        extractions.push(options);
        dirs.add(options.destination);
        for (const path of artifacts) files.set(`${options.destination}/${path}`, 'extracted');
        return {done: Promise.resolve({artifacts}), subscribe: () => () => {}, cancel() {}};
      },
    },
    notifications: {show() {}}, power: {keepAwake() {}},
    sources: {resolve: async entry => ({url: entry.url})},
  });
  const id = queue.enqueue({id: 'PPSA28000', title: 'Demo'}, {id: 'source-1', filename, url: 'https://example.com/release', format, archivePassword: 'secret'}, '/data');
  const settled = async () => {
    for (const until = Date.now() + 5000; Date.now() < until;) {
      const job = queue.snapshot().find(item => item.id === id);
      if (['downloaded', 'file-downloaded', 'installer-required', 'extracted', 'failed'].includes(job?.state)) return job;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error('Queue did not settle');
  };
  return {files, extractions, settled};
}

test('an "exfat" that is a 7z is extracted, and its image takes the place ShadowMount+ looks in', async () => {
  const f = harness({format: 'exfat', found: {kind: '7z'}, artifacts: ['inner.exfat']});
  const job = await f.settled();
  assert.equal(job.state, 'downloaded', job.error);
  assert.deepEqual(f.extractions[0].sources, ['/data/downloads/archives/game.7z']);
  assert.equal(f.extractions[0].password, 'secret');
  assert.equal(job.artifact.nextAction, 'shadowmount');
  assert.match(job.artifact.destination, /^\/data\/homebrew\/[^/]+\.exfat$/);
  assert.equal(f.files.get(job.artifact.destination), 'extracted');
  assert.deepEqual([...f.files.keys()].filter(path => path.endsWith('.7z') || path.endsWith('.complete')), []);
});

test('a "pkg" that is a RAR is extracted and its PKG is the one to install', async () => {
  for (const format of ['pkg', 'fpkg']) {
    const f = harness({format, found: {kind: 'rar'}, artifacts: ['base.pkg']});
    const job = await f.settled();
    assert.equal(job.state, 'installer-required', job.error);
    assert.deepEqual(f.extractions[0].sources, ['/data/downloads/archives/game.rar']);
    assert.deepEqual(job.packages, [`${f.extractions[0].destination}/base.pkg`]);
  }
});

test('a file that is what the catalog says, or that nothing recognises, stays exactly where it was', async () => {
  for (const [format, found, state] of [['exfat', {kind: 'exfat'}, 'downloaded'], ['ffpfsc', {kind: ''}, 'downloaded'], ['ffpkg', {kind: 'exfat'}, 'downloaded'],
    ['pkg', {kind: 'pkg'}, 'installer-required'], ['pkg', {kind: ''}, 'installer-required'], ['exfat', new Error('worker unavailable'), 'downloaded'], ['pkg', new Error('worker unavailable'), 'installer-required']]) {
    const f = harness({format, found}), job = await f.settled();
    assert.equal(job.state, state, `${format}: ${job.error}`);
    assert.equal(f.extractions.length, 0);
    assert.equal(job.downloadDestination, `${format === 'pkg' ? '/data/downloads/packages' : '/data/homebrew'}/game.${format}`);
    assert.equal(f.files.get(job.downloadDestination), 'downloaded');
  }
});

test('an archive Overdrive cannot open says why, and no longer sits among the games', async () => {
  const f = harness({format: 'exfat', found: {kind: 'rar', refusal: 'This archive needs more memory than the console has.'}});
  const job = await f.settled();
  assert.equal(job.state, 'failed');
  assert.match(job.error, /more memory/);
  assert.equal(f.files.has('/data/homebrew/game.exfat'), false);
  assert.equal(f.files.get('/data/downloads/archives/game.rar'), 'downloaded');
});

test('an archive already there is never overwritten', async () => {
  const f = harness({format: 'exfat', found: {kind: '7z'}, present: ['/data/downloads/archives/game.7z']});
  const job = await f.settled();
  assert.equal(job.state, 'failed');
  assert.match(job.error, /already exists/);
  assert.equal(f.files.get('/data/downloads/archives/game.7z'), 'older file');
});
