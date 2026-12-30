import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');

const PS4_ID = 'UP0001-CUSA04013_00-TITANFALL2000000';
const PS4_HEAD = '\x7FCNT' + '\x00\x01\xff\xfe'.repeat(15) + PS4_ID + '\x00'.repeat(64);
const PS5_HEAD = '\x7FFIH' + '\x00'.repeat(120);
const SIZE = 6e9;
const TOKEN = 'b'.repeat(64);
const EXT = '/mnt/ext1';
const PKG = `${EXT}/downloads/files/game.pkg`;
const LINK = `http://127.0.0.1:41000/${TOKEN}/game.pkg`;
const RELEASE = {id: 'source-1', filename: 'game.pkg', url: 'https://cdn.example/game.pkg', format: 'pkg', provider: 'vikingfile'};

/**
 * A PKG downloaded in Overdrive and installed from where it lies. `fetched(look)` is how many bytes
 * the console has read of the served link at each look; `refuse` makes the install service say no.
 */
function harness({root = EXT, head = PS5_HEAD, files = true, refuse = false, fetched = () => SIZE, probe = 206, idleMs = 0, requests = look => look === 0 ? 1 : 3, hang = false, end = {}} = {}) {
  const store = new Map();
  const dirs = new Set(['/data', root]);
  const events = [], installs = [], proxied = [], probes = [], logs = [];
  const fs = {
    exists: path => dirs.has(path) || store.has(path),
    stat: path => dirs.has(path) ? {isDirectory: true, device: 'dev', inode: 'root', modified: 0} :
      store.has(path) ? {isFile: true, size: SIZE, modified: 0} : null,
    diskUsage: () => ({free: 1024 ** 4}),
    mkdir: path => { dirs.add(path); },
    writeFile: (path, data) => { store.set(path, data); },
    readFile: path => store.get(path) ?? '',
    rename: (source, target) => { if (store.has(source)) { store.set(target, store.get(source)); store.delete(source); } },
    readDir: () => [],
    remove: path => { store.delete(path); },
    removeAsync: async path => { events.push(`delete ${path}`); store.delete(path); dirs.delete(path); },
  };
  const http = {
    async request(url, options) {
      probes.push({url, options});
      return {status: probe, ok: probe < 300, headers: {'content-range': `bytes 0-4095/${SIZE}`}, text: async () => head};
    },
  };
  const downloads = {
    enqueue({destination}) {
      store.set(destination, 'game bytes');
      return {done: Promise.resolve({written: 4096}), snapshot: {state: 'completed'}, subscribe: () => () => {}, cancel: () => {}};
    },
  };
  let looks = 0;
  const packages = {
    ...files ? {proxyFiles: true} : {},
    proxy(request) {
      proxied.push(request);
      events.push('proxy');
      return {url: 'http://192.168.1.20:41000/x/game.pkg', localUrl: `http://127.0.0.1:41000/${TOKEN}/${request.file}`, token: TOKEN, port: 41000};
    },
    proxyStats() {
      events.push('stats');
      const look = looks++;
      const bytes = fetched(look);
      return [{token: TOKEN, total: SIZE, delivered: bytes, unique: bytes, requests: requests(look), idleMs}];
    },
    proxyRemove(token) { events.push(`remove ${token}`); },
    install(request) {
      installs.push(request);
      events.push('install');
      let fail, finish;
      const done = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
      done.catch(() => {});
      const task = {snapshot: {state: 'queued', written: 0}, done, subscribe: () => () => {}, cancel: () => fail(new Error('cancelled'))};
      setTimeout(() => {
        if (hang) return;
        if (refuse) fail(new Error(`Packages.install ${request.url ?? request.path}: The console refused the package. (0x80B2150F)`));
        else finish(end);
      }, 5);
      return task;
    },
  };
  const formats = {artifact: (release, where) => ({
    directory: where + '/downloads/files',
    destination: where + '/downloads/files/' + release.filename,
    nextAction: 'installer-required',
  })};
  const queue = createDownloadQueue({
    fs, http, downloads, packages, formats,
    dataDir: root, platform: 'ps5',
    archives: {streams: true, supportsAsyncInspection: false, inspect: () => ({kind: null})},
    notifications: {show() {}}, power: {keepAwake() {}},
    sources: {resolve: async entry => ({url: entry.url})},
    wait: async () => { events.push('wait'); await new Promise(resolve => setTimeout(resolve, 1)); },
  });
  const original = console.log;
  console.log = (...parts) => logs.push(parts.join(' '));
  const id = queue.enqueue({id: 'CUSA04013', title: 'Titanfall 2'}, RELEASE, root, {streamMode: 'here'});
  return {queue, id, installs, proxied, probes, events, logs, store, restore: () => { console.log = original; }};
}

async function until(condition) {
  for (const limit = Date.now() + 5000; !condition() && Date.now() < limit;) await new Promise(resolve => setTimeout(resolve, 2));
}

async function settled(fixture, states = ['installed', 'installer-required', 'failed', 'paused']) {
  try {
    for (const limit = Date.now() + 10000; Date.now() < limit;) {
      const job = fixture.queue.snapshot().find(item => item.id === fixture.id);
      if (states.includes(job?.state)) return job;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error('Queue did not settle');
  } finally {
    fixture.restore();
  }
}

test('a PS5 PKG on extended storage installs through a served loopback link', async () => {
  const fixture = harness();
  const job = await settled(fixture);
  assert.equal(job.state, 'installed', job.error);
  assert.deepEqual(fixture.proxied, [{path: PKG, total: SIZE, file: 'game.pkg'}]);
  assert.deepEqual(fixture.installs, [{url: LINK, name: 'Titanfall 2', contentId: ''}]);
  assert.ok(fixture.logs.includes(`[download-queue] ${fixture.id}: installing ${PKG} through 127.0.0.1:41000, link ${TOKEN.slice(0, 8)}`), fixture.logs.join('\n'));
  assert.ok(!fixture.logs.some(line => line.includes(TOKEN)), 'the whole token stays out of the log');
});

test('a PS4 PKG on extended storage goes with the content ID its header names', async () => {
  const fixture = harness({head: PS4_HEAD});
  const job = await settled(fixture);
  assert.equal(job.state, 'installed', job.error);
  assert.deepEqual(fixture.installs, [{url: LINK, name: 'Titanfall 2', contentId: PS4_ID}]);
  assert.equal(fixture.probes[0].url, LINK);
  assert.equal(fixture.probes[0].options.headers.Range, 'bytes=0-4095');
});

test('the link stays and the PKG is kept until the console has fetched every byte', async () => {
  const fixture = harness({fetched: look => look < 3 ? SIZE / 4 : SIZE});
  const job = await settled(fixture);
  assert.equal(job.state, 'installed', job.error);
  assert.equal(job.packagesDeleted, true);
  assert.deepEqual(fixture.events, ['proxy', 'stats', 'install', 'stats', 'wait', 'stats', 'wait', 'stats', `remove ${TOKEN}`, `delete ${PKG}`, `delete ${PKG}.complete`]);
});

test('a link the console stopped asking for is removed after ten idle minutes and its PKG is kept', async () => {
  const fixture = harness({fetched: () => SIZE / 4, idleMs: 10 * 60e3});
  const job = await settled(fixture);
  assert.equal(job.state, 'installed', job.error);
  assert.deepEqual(fixture.events, ['proxy', 'stats', 'install', 'stats', `remove ${TOKEN}`]);
});

test('a console that has only seen the app\'s own probe gets thirty minutes, not the idle limit', async () => {
  const early = harness({fetched: () => 0, requests: () => 1, idleMs: 10 * 60e3});
  await until(() => early.events.filter(event => event === 'stats').length >= 3);
  assert.ok(!early.events.includes(`remove ${TOKEN}`), early.events.join(', '));
  early.queue.pause(early.id);
  await settled(early);
  const late = harness({fetched: () => 0, requests: () => 1, idleMs: 30 * 60e3});
  const job = await settled(late);
  assert.equal(job.state, 'installed', job.error);
  assert.deepEqual(late.events, ['proxy', 'stats', 'install', 'stats', `remove ${TOKEN}`]);
});

test('a refused install removes the link and leaves the PKG to install by hand', async () => {
  const fixture = harness({refuse: true});
  const job = await settled(fixture);
  assert.equal(job.state, 'installer-required');
  assert.match(job.error, /0x80B2150F/);
  assert.deepEqual(fixture.events, ['proxy', 'stats', 'install', `remove ${TOKEN}`]);
  assert.ok(fixture.logs.some(line => line.includes(`install refused ${PKG}`)), fixture.logs.join('\n'));
});

test('pausing while the console fetches stops the wait, removes the link and keeps the PKG', async () => {
  const fixture = harness({fetched: () => 0});
  await until(() => fixture.events.includes('wait'));
  fixture.queue.pause(fixture.id);
  const job = await settled(fixture);
  assert.ok(fixture.events.includes(`remove ${TOKEN}`), fixture.events.join(','));
  assert.ok(!fixture.events.some(event => event.startsWith('delete')), 'a stopped wait keeps the PKG');
  assert.equal(job.state, 'installer-required', 'the install can be started again');
});

test('cancelling an install the console never answers removes the link', async () => {
  const fixture = harness({hang: true});
  await until(() => fixture.events.includes('install'));
  await fixture.queue.cancel(fixture.id);
  await settled(fixture);
  assert.ok(fixture.events.includes(`remove ${TOKEN}`), fixture.events.join(','));
});

test('a PKG under /data installs by its path', async () => {
  const fixture = harness({root: '/data'});
  const job = await settled(fixture);
  assert.equal(job.state, 'installed', job.error);
  assert.deepEqual(fixture.installs, [{path: '/data/downloads/files/game.pkg', name: 'Titanfall 2'}]);
  assert.equal(fixture.proxied.length, 0);
});

test('a PKG the console is still reading stays on the drive', async () => {
  const kept = harness({root: '/data', end: {status: 'accepted'}}), done = harness({root: '/data', end: {status: 'playable'}});
  const job = await settled(kept);
  kept.restore();
  assert.equal(job.state, 'installed', job.error);
  assert.ok(!kept.events.some(event => event.startsWith('delete')), kept.events.join('\n'));
  assert.equal(job.packagesDeleted, undefined);
  await settled(done);
  assert.ok(done.events.includes('delete /data/downloads/files/game.pkg'), done.events.join('\n'));
  // A served package tells by itself when the console has read it all.
  const served = harness({end: {status: 'accepted'}});
  await settled(served);
  assert.ok(served.events.includes(`delete ${PKG}`));
  served.restore();
  done.restore();
});

test('a PKG under /mnt/usb installs by its path', async () => {
  const fixture = harness({root: '/mnt/usb0'});
  const job = await settled(fixture);
  assert.equal(job.state, 'installed', job.error);
  assert.deepEqual(fixture.installs, [{path: '/mnt/usb0/downloads/files/game.pkg', name: 'Titanfall 2'}]);
  assert.equal(fixture.proxied.length, 0);
});

test('a host that cannot serve files installs extended storage by its path', async () => {
  const fixture = harness({files: false});
  const job = await settled(fixture);
  assert.equal(job.state, 'installed', job.error);
  assert.deepEqual(fixture.installs, [{path: PKG, name: 'Titanfall 2'}]);
  assert.equal(fixture.proxied.length, 0);
});

test('a package whose first bytes the served link cannot show installs by its path', async () => {
  const fixture = harness({probe: 500});
  const job = await settled(fixture);
  assert.equal(job.state, 'installed', job.error);
  assert.deepEqual(fixture.installs, [{path: PKG, name: 'Titanfall 2'}]);
  assert.deepEqual(fixture.events.slice(0, 3), ['proxy', `remove ${TOKEN}`, 'install']);
});
