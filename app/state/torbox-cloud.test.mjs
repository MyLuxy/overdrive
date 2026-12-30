import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const { createTorbox } = await import('./torbox.js');
const { cloudFile, cloudURL, isSplit, shownFiles } = await import('./torbox-cloud.js');
const { addLink } = await import('./link-download.js');
const { createCatalogDebridResolver } = await import('./catalog-debrid.js');
const { createDownloadQueue } = await import('./download-queue.js');

// The console's engine has Date.now() and nothing else of Date (embedded-react's er_runtime.c): these
// tests run with the same, since Date.parse passed here and broke the list there.
const now = Date.now.bind(Date);
globalThis.Date = Object.assign(function Date() { throw new TypeError('Date objects need ER_JS_INTRINSIC_DATE'); }, { now });

// Issue #191: what the player's TorBox account already holds, downloaded from there. The answers
// follow TorBox's API description (2026-12-27); no account was used.
const reply = (data, status = 200) => ({ ok: status < 400, status, headers: {}, text: async () => JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: 'DATABASE_ERROR' }) });
const done = { download_present: true, download_finished: true, progress: 1, size: 900 };

function account(routes) {
  const calls = [];
  const http = { async request(url, options = {}) {
    calls.push({ url, options });
    const route = routes.find(([match]) => url.includes(match));
    return route ? route[1](url) : reply([]);
  } };
  return { calls, http, client: createTorbox({ http, key: 'tb-key', wait: async () => {} }) };
}

test('the account lists its three kinds together, newest first, only what is ready', async () => {
  const { client, calls } = account([
    ['/usenet/mylist', () => reply([
      { ...done, id: 5, name: 'Big NZB', created_at: '2026-12-20T10:00:00Z' },
      { id: 6, name: 'Going', download_present: false, download_finished: false, progress: 0.4, size: 5 },
      { id: 7, name: 'Expired', download_present: false, download_finished: false, download_state: 'expired', progress: 1, size: 5 },
      { id: 8, name: 'Broken', download_state: 'failed (encrypted)', download_present: false, progress: 1, size: 5 }])],
    ['/torrents/mylist', () => reply([{ ...done, id: 5, name: 'Torrent', created_at: '2026-12-26T10:00:00Z' }])],
  ]);
  const items = await client.cloud();
  assert.deepEqual(items.map(item => [item.kind, item.id, item.name]), [['torrent', 5, 'Torrent'], ['usenet', 5, 'Big NZB']]);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => call.options.headers.Authorization === 'Bearer tb-key' && !call.url.includes('tb-key') && call.url.includes('files=false')));
});

test('a kind that does not answer hides only itself; none answering is an error', async () => {
  const one = account([['/usenet/mylist', () => reply(null, 500)], ['/webdl/mylist', () => reply([{ ...done, id: 1, name: 'Web' }])]]);
  assert.deepEqual((await one.client.cloud()).map(item => item.name), ['Web']);
  await assert.rejects(account([['mylist', () => reply(null, 401)]]).client.cloud(), /rejected the API key/);
});

test('a kind that does not answer is an error when the others are empty', async () => {
  await assert.rejects(account([['/webdl/mylist', () => reply(null, 500)]]).client.cloud());
  assert.deepEqual(await account([]).client.cloud(), []);
});

test('a long account is read page by page, a repeated item once', async () => {
  const row = id => ({ ...done, id, name: 'n' + id });
  const { client, calls } = account([
    ['/torrents/mylist?bypass_cache=true&files=false&offset=0&', () => reply(Array.from({ length: 201 }, (_, n) => row(n + 1)))],
    ['/torrents/mylist?bypass_cache=true&files=false&offset=200&', () => reply([row(201), row(202)])],
  ]);
  assert.equal((await client.cloud()).length, 202);
  assert.equal(calls.length, 4);
});

test('an item names its files, games before the notes beside them', async () => {
  const { client } = account([['/usenet/mylist?bypass_cache=true&id=5', () => reply({ ...done, id: 5, files: [
    { id: 0, name: 'Game/readme.nfo', short_name: 'readme.nfo', size: 1 }, { id: 2, name: 'Game/game.pkg', size: 900 }] })]]);
  const files = await client.cloudFiles({ kind: 'usenet', id: 5 });
  assert.deepEqual(files.map(file => file.name), ['game.pkg', 'readme.nfo']);
  assert.deepEqual(shownFiles(files).map(file => file.id), [2]);
  assert.equal(shownFiles([{ id: 1, name: 'video.mkv' }]).length, 1);
  assert.equal(isSplit([{ name: 'a.part1.rar' }, { name: 'a.part2.rar' }]), true);
  assert.equal(isSplit([{ name: 'a.rar' }, { name: 'b.rar' }]), false);
});

test('the address in the queue names the file and nothing of the account', () => {
  for (const kind of ['torrent', 'usenet', 'web']) {
    const url = cloudURL({ kind, id: 5 }, { id: 0 });
    assert.deepEqual(cloudFile(url), { kind, id: 5, fileId: 0 });
    assert.ok(!/token/.test(url));
  }
  for (const url of [undefined, 'https://vikingfile.com/f/abc', 'https://api.torbox.app/v1/api/usenet/requestdl?web_id=5&file_id=2']) assert.equal(cloudFile(url), null);
});

// The real queue, resolver and client together; only the transfer is made up.
function world(outcomes) {
  const files = new Map(), transfers = [];
  let links = 0;
  const { http, calls } = account([['/usenet/requestdl', () => reply('https://store.tb-cdn.st/' + ++links + '/game.zip?token=signed')]]);
  const never = { resolve: async () => assert.fail('not the source\'s resolver') };
  const queue = createDownloadQueue({
    fs: { exists: path => files.has(path) || path === '/data', stat: path => path === '/data' ? { isDirectory: true, device: 1, inode: 1, modified: 0 } : files.has(path) ? { isFile: true, size: 900, modified: 0 } : null,
      diskUsage: () => ({ free: 1024 ** 4 }), mkdir() {}, writeFile: (path, data) => files.set(path, data), readFile: path => files.get(path) ?? '',
      rename: (from, to) => { files.set(to, files.get(from)); files.delete(from); }, readDir: () => [], removeAsync: async path => files.delete(path) },
    dataDir: '/data', platform: 'desktop', http,
    sources: createCatalogDebridResolver({ http, getSettings: () => ({ torbox: 'tb-key' }), hosts: {}, automatic: never, direct: never, log() {} }),
    downloads: { enqueue(options) {
      transfers.push(options);
      const failure = outcomes.shift();
      if (!failure) files.set(options.destination, 'file');
      return { done: failure ? Promise.reject(new Error(failure)) : Promise.resolve({ written: 900 }), subscribe: () => () => {}, cancel() {} };
    } },
    formats: { artifact: (entry, root) => ({ directory: root + '/homebrew', destination: root + '/homebrew/' + entry.filename, nextAction: 'shadowmount' }) },
    notifications: { show() {} }, power: { keepAwake() {} }
  });
  const url = cloudURL({ kind: 'usenet', id: 5 }, { id: 2 });
  const add = () => addLink(queue, { url, filename: 'game.exfat', sizeBytes: 900, root: '/data' }, { streamMode: 'here' });
  const settled = async () => {
    for (let n = 0; n < 300; n++) {
      const job = queue.snapshot()[0];
      if (['downloaded', 'failed', 'awaiting-browser'].includes(job?.state)) return job;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail('still ' + queue.snapshot()[0]?.state);
  };
  return { queue, add, settled, transfers, files, calls };
}
const DENIED = 'provider denied the file; link expired or browser verification required (HTTP 403)';

test('a file of the account downloads, and picking it twice is one download', async () => {
  const { add, queue, settled, transfers } = world([]);
  assert.equal(add(), add());
  const job = await settled();
  assert.equal(job.state, 'downloaded');
  assert.equal(queue.snapshot().length, 1);
  assert.match(transfers[0].url, /tb-cdn\.st\/1\//);
  assert.ok(!JSON.stringify(job).includes('tb-key'));
});

test('an expired link is asked for again, without the player', async () => {
  const { add, settled, transfers } = world([DENIED]);
  add();
  assert.equal((await settled()).state, 'downloaded');
  assert.equal(transfers.length, 2);
  assert.match(transfers[1].url, /tb-cdn\.st\/2\//);
});

test('a file TorBox no longer gives fails, and never opens a browser page', async () => {
  const { add, settled } = world([DENIED, DENIED, DENIED, DENIED]);
  add();
  const job = await settled();
  assert.equal(job.state, 'failed');
  assert.match(job.error, /HTTP 403/);
  assert.equal(job.browserUrl, undefined);
});
