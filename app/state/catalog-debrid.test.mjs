import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const { createDownloadQueue } = await import('./download-queue.js');
const { createCatalogDebridResolver } = await import('./catalog-debrid.js');
const { createDebridHosts, debridURL } = await import('./debrid-hosts.js');

// The services as they answer over HTTP: the real clients and the real queue run against them.
const LISTS = {
  'https://api.torbox.app/v1/api/webdl/hosters': { success: true, data: [
    { domains: ['vikingfile.com'], status: true, per_link_size_limit: 1000 }, { domains: ['akirabox.com'], status: false }] },
};
const PAGE = 'https://vikingfile.com/f/abc';
const CDN = 'https://store.tb-cdn.st/game.pkg';

function world({ plan = 'paid', states = [{ download_present: true, download_finished: true }], outage = 0 } = {}) {
  const calls = [], files = new Map(), transport = [], notices = [], log = [];
  let polls = 0;
  const answer = (body, status = 200) => ({ ok: status < 400, status, headers: {}, text: async () => JSON.stringify(body), json: async () => body });
  const http = { async request(url, options = {}) {
    calls.push({ url, body: options.body, key: options.headers?.Authorization });
    if (LISTS[url]) return answer(LISTS[url]);
    if (url.endsWith('/createwebdownload')) return plan === 'free'
      ? answer({ success: false, error: 'PLAN_RESTRICTED_FEATURE', detail: 'Not available on your plan.' }, 403)
      : answer({ success: true, data: { webdownload_id: 7 } });
    if (url.includes('/webdl/mylist')) {
      if (outage-- > 0) return answer({ success: false }, 502);
      const state = states[Math.min(polls++, states.length - 1)];
      return answer({ success: true, data: { id: 7, size: 900, files: [{ id: 3, size: 900, short_name: 'game.pkg' }], ...state } });
    }
    if (url.includes('/webdl/requestdl')) return answer({ success: true, data: CDN });
    throw new Error('Unexpected request: ' + url);
  } };
  const settings = { torbox: 'tb-key' };
  const direct = { resolve: async (release) => ({ url: release.url }) };
  const automatic = { resolve: async () => ({ url: 'https://automatic.example/game.pkg' }) };
  const { createTorbox } = world;
  const sources = createCatalogDebridResolver({ http, getSettings: () => settings, hosts: createDebridHosts({ http }), automatic, direct, log: line => log.push(line),
    ...createTorbox ? { clients: { torbox: () => createTorbox({ http, key: settings.torbox, wait: async () => {} }) } } : {} });
  const queue = createDownloadQueue({
    fs: { exists: path => files.has(path) || path === '/data', stat: path => path === '/data' ? { isDirectory: true, device: 1, inode: 1, modified: 0 } : files.has(path) ? { isFile: true, size: 900, modified: 0 } : null,
      diskUsage: () => ({ free: 1024 ** 4 }), mkdir() {}, writeFile: (path, data) => files.set(path, data), readFile: path => files.get(path) ?? '',
      rename: (from, to) => { files.set(to, files.get(from)); files.delete(from); }, readDir: () => [], removeAsync: async path => files.delete(path) },
    dataDir: '/data', platform: 'desktop', sources, http,
    downloads: { enqueue(options) { transport.push(options); files.set(options.destination, 'file');
      return { done: Promise.resolve({ written: 900 }), subscribe: () => () => {}, cancel() {} }; } },
    formats: { artifact: (entry, root) => ({ directory: root + '/homebrew', destination: root + '/homebrew/' + entry.filename, nextAction: 'shadowmount' }) },
    notifications: { show: (...text) => notices.push(text.join(' ')) }, power: { keepAwake() {} }
  });
  const start = (debrid, { url = PAGE, sizeBytes = 900 } = {}) => queue.enqueue({ id: 'CUSA1', title: 'Game' },
    { id: 'source', filename: 'game.pkg', format: 'exfat', provider: 'VikingFile', url, sizeBytes, requiresBrowser: true }, '/data', { debrid, streamMode: debrid === 'none' ? undefined : 'here' });
  const settled = async () => {
    for (let n = 0; n < 200; n++) {
      const job = queue.snapshot()[0];
      if (['downloaded', 'failed', 'awaiting-browser'].includes(job?.state)) return job;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail('still ' + queue.snapshot()[0]?.state);
  };
  return { calls, transport, notices, log, settings, start, settled, queue };
}
world.createTorbox = (await import('./torbox.js')).createTorbox;

test('the picked service gets the host page and its link is what downloads, with no browser', async () => {
  const w = world();
  w.start('torbox');
  const job = await w.settled();
  assert.equal(job.state, 'downloaded', job.error);
  assert.equal(w.calls.find(call => call.url.endsWith('/createwebdownload')).body, 'link=' + encodeURIComponent(PAGE));
  assert.equal(w.transport[0].url, CDN);
  assert.equal(w.transport[0].expectedBytes, 900);
  assert.equal(job.viaTorbox, true);
  assert.equal(job.debrid, 'torbox');
});

test('Real-Debrid and Premiumize are never offered for a game, nor asked for one', async () => {
  const { DEBRID } = await import('./debrid-hosts.js');
  const { DEBRID_MODES } = await import('./debrid-mode.js');
  assert.deepEqual(DEBRID, ['torbox']);
  assert.deepEqual(DEBRID_MODES, ['ask', 'off', 'torbox']);
  const w = world();
  w.start(undefined);
  await w.settled();
  assert.equal(w.calls.filter(call => /real-debrid|premiumize/.test(call.url)).length, 0);
});

test('the source itself never reaches a service, and no answer keeps the automatic way', async () => {
  const w = world();
  w.start('none');
  assert.equal((await w.settled()).state, 'downloaded');
  assert.equal(w.transport[0].url, PAGE);
  assert.equal(w.calls.length, 0);
  const old = world();
  old.start(undefined);
  await old.settled();
  assert.equal(old.transport[0].url, 'https://automatic.example/game.pkg');
});

test('a picked service that cannot do it says why and downloads nothing', async () => {
  for (const [options, source, why] of [
    [{}, { url: 'https://filekeeper.net/x' }, /TorBox does not support filekeeper\.net/],
    [{}, { url: 'https://akirabox.com/x' }, /TorBox cannot reach akirabox\.com/],
    [{}, { sizeBytes: 5000 }, /TorBox takes files up to .* from vikingfile\.com/],
    [{ plan: 'free' }, {}, /need a paid plan/],
    [{ states: [{ download_state: 'failed' }] }, {}, /could not fetch it/]
  ]) {
    const w = world(options);
    w.start('torbox', source);
    const job = await w.settled();
    assert.equal(job.state, 'failed');
    assert.match(job.error, why);
    assert.equal(w.transport.length, 0);
    assert.doesNotMatch(w.log.join('\n'), /tb-key|abc/, 'neither the key nor the link is logged');
  }
});

test('a retry asks the same service again', async () => {
  const w = world({ states: [{ download_state: 'failed' }, { download_present: true }] });
  const id = w.start('torbox');
  assert.equal((await w.settled()).state, 'failed');
  w.queue.resume(id);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal((await w.settled()).state, 'downloaded');
  assert.equal(w.transport[0].url, CDN);
});

test('the wait survives a busy server, and a file still being moved is not ready', async () => {
  const w = world({ outage: 4, states: [{ download_present: false, progress: 0.4 }, { download_present: false, download_finished: true, progress: 1 }, { download_present: true, download_finished: true, progress: 1 }] });
  w.start('torbox');
  const job = await w.settled();
  assert.equal(job.state, 'downloaded', job.error);
  assert.equal(w.calls.filter(call => call.url.includes('/mylist')).length, 7);
});

test('the lists are read without the key, once, and an unread list rules nothing out', async () => {
  const seen = [];
  const hosts = createDebridHosts({ http: { request: async (url, options) => { seen.push(options); return { status: 200, text: async () => JSON.stringify(LISTS[url]) }; } } });
  assert.equal((await hosts.check('torbox', PAGE, 900)).state, 'yes');
  assert.equal((await hosts.check('torbox', 'https://notvikingfile.com/x', 900)).state, 'no');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers, undefined);
  const down = createDebridHosts({ http: { request: async () => { throw new Error('offline'); } } });
  assert.equal((await down.check('torbox', PAGE)).state, 'unknown');
  assert.equal(debridURL({ parts: [{ sources: [{ url: PAGE }] }] }), PAGE);
  assert.equal(debridURL({ url: PAGE, headers: { Authorization: 'x' } }), '');
});
