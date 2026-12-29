import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {BrowserRequired} = await import('./download-sources.js');

// A PKG the PS5's own Downloads were fetching when the source's link expired: a new link takes the old
// one's place on the same address, and only for the same file.
const TOKEN = 'b'.repeat(64);
const HEAD = '\x7FFIH' + '\x00'.repeat(120);
const PAGE = 'https://datanodes.to/abc123def456';

function world({resolve, head = HEAD, size = 4e9, background = true, port = 41234, proxy = {}} = {}) {
  const files = new Map(), added = [], notices = [], shown = [], opened = [], installs = [];
  const link = {delivered: 1e9, requests: 9, refused: 403};
  const job = {
    id: 'PPSA99900/source-1', gameId: 'PPSA99900', titleId: 'PPSA99900', title: 'Fixture', root: '/data', state: 'installed', streamed: true, proxied: true, written: 4e9, total: 4e9,
    release: {id: 'source-1', filename: 'game.pkg', url: PAGE, format: 'pkg', provider: 'datanodes'},
    artifact: {directory: '/data/downloads/files', destination: '/data/downloads/files/game.pkg', nextAction: 'installer-required'},
    proxy: {token: TOKEN, port: 41234, origin: 'https://cdn.example/old.pkg', total: 4e9, file: 'game.pkg', since: Date.now(), background, contentId: '', ...proxy},
  };
  files.set('/data/overdrive/downloads.json', JSON.stringify({version: 1, jobs: [job]}));
  const serve = request => {
    added.push(request);
    if (request.url !== 'https://cdn.example/old.pkg') link.refused = 0;
    return {url: '', localUrl: `http://127.0.0.1:${port}/${TOKEN}/game.pkg`, token: TOKEN, port, background};
  };
  const stats = () => [{token: TOKEN, total: 4e9, idleMs: 0, ...link, ...link.refused ? {} : {refused: 0}}];
  const queue = createDownloadQueue({
    fs: {
      exists: p => files.has(p) || p === '/data' || p === '/data/overdrive', stat: p => p === '/data' ? {isDirectory: true, device: 1, inode: 1} : files.has(p) ? {isFile: true, size: 1, modified: 0} : null,
      mkdir() {}, writeFile: (p, text) => files.set(p, text), readFile: p => files.get(p) ?? '', readDir: () => [],
      rename: (a, b) => { files.set(b, files.get(a)); files.delete(a); }, remove: p => files.delete(p), diskUsage: () => ({free: 1024 ** 4}),
    },
    dataDir: '/data', platform: 'ps5',
    http: {request: async (url, options) => ({status: 206, ok: true, headers: {'content-range': `${options.headers.Range.replace('=', ' ')}/${size}`, 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="PPSA99900.pkg"'}, text: async () => options.headers.Range === 'bytes=0-0' ? 'x' : head})},
    downloads: {enqueue() { throw new Error('nothing downloads here'); }},
    packages: {install(request) { installs.push(request); throw new Error('not handed over again'); }, proxy: serve, proxyStats: stats, proxyRemove() {}},
    formats: {artifact: () => job.artifact}, archives: {inspect: () => ({kind: null})},
    notifications: {show: (...text) => shown.push(text)}, power: {keepAwake() {}},
    sources: {resolve: resolve ?? (async () => ({url: 'https://cdn.example/new.pkg'}))},
    helper: background ? {alive: async () => true, add: async request => serve(request), stats: async () => stats(), notice: async (...args) => { notices.push(args); }, remove: async () => {}} : null,
    linking: {openURL(url) { opened.push(url); return true; }},
    browserCapture: {capture: () => ({done: new Promise(() => {}), cancel() {}, subscribe(f) { f({state: 'capturing'}); return () => {}; }})},
  });
  const now = () => queue.snapshot()[0];
  const until = async (check) => {
    for (const end = Date.now() + 8000; Date.now() < end;) {
      if (check(now())) return now();
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Timed out: ' + JSON.stringify(now()));
  };
  return {queue, id: job.id, link, added, notices, shown, opened, installs, now, until};
}
const expired = f => f.until(job => job.proxy.expired);

test('an expired link is offered again on the same address, and progress returns once bytes move', async () => {
  const f = world();
  const job = await expired(f);
  assert.equal(job.state, 'installed');
  assert.equal(job.message, 'downloads.linkExpired');
  assert.equal(f.notices[0][0], TOKEN);
  assert.match(f.notices[0][1], /^downloads\.notice\.linkExpired\nFixture$/);
  assert.equal(f.shown.length, 0, 'the helper says it, not the app too');
  f.queue.reconnect(f.id);
  f.queue.reconnect(f.id);
  const back = await f.until(item => item.message === 'downloads.reconnected');
  assert.equal(back.proxy.expired, undefined);
  assert.equal(back.proxy.origin, 'https://cdn.example/new.pkg');
  assert.equal(f.added.length, 2, 'served at launch, then once more with the new link');
  assert.equal(f.added[1].token, TOKEN);
  assert.equal(f.added[1].url, 'https://cdn.example/new.pkg');
  assert.equal(f.installs.length, 0);
  await new Promise(resolve => setTimeout(resolve, 3200));
  assert.equal(f.now().message, 'downloads.reconnected', 'it stays until the PS5 resumes');
  f.link.delivered = 2e9; f.link.requests = 12;
  const moving = await f.until(item => item.message === 'downloads.helperProgress');
  assert.equal(moving.proxy.halted, undefined);
});

for (const [name, options] of [['size', {size: 5e9}], ['header', {proxy: {head: 'other'}}], ['content ID', {proxy: {contentId: 'EP0000-PPSA00000_00-0000000000000000'}}]])
  test(`a file of another ${name} never takes the package's place`, async () => {
    const f = world(options);
    await expired(f);
    f.queue.reconnect(f.id);
    const job = await f.until(item => item.message === 'downloads.reconnectOther');
    assert.equal(job.proxy.expired, true);
    assert.equal(job.proxy.origin, 'https://cdn.example/old.pkg');
    assert.equal(f.added.length, 1);
  });

test('a source with a page asks for its check, whose link then takes over', async () => {
  const f = world({resolve: async () => { throw new BrowserRequired(PAGE); }});
  await expired(f);
  f.queue.reconnect(f.id);
  await f.until(item => item.state === 'awaiting-browser');
  f.queue.openBrowser(f.id, {builtIn: true});
  await f.until(item => item.captureState === 'capturing');
  f.queue.browserCaptured(f.id, {links: ['https://edge01.fetchio.cc/f/0123456789abcdef?sig=abcdefgh12345678']});
  const job = await f.until(item => item.message === 'downloads.reconnected');
  assert.equal(job.state, 'installed');
  assert.equal(job.captureState, undefined);
  assert.match(f.added[1].url, /^https:\/\/edge01\.fetchio\.cc\//);
});

test('cancelling the check leaves the package as it was, not deleted', async () => {
  for (const action of ['cancel', 'restart']) {
    const f = world({resolve: async () => { throw new BrowserRequired(PAGE); }});
    await expired(f);
    f.queue.reconnect(f.id);
    await f.until(item => item.state === 'awaiting-browser');
    await f.queue[action](f.id);
    assert.equal(f.now().state, 'installed');
    assert.equal(f.now().proxy.expired, true);
    assert.equal(f.now().message, 'downloads.linkExpired');
  }
});

test('a source with no new link can be asked again', async () => {
  let fails = true;
  const f = world({resolve: async () => { if (fails) throw new Error('HTTP 503'); return {url: 'https://cdn.example/new.pkg'}; }});
  await expired(f);
  f.queue.reconnect(f.id);
  await f.until(item => item.message === 'downloads.reconnectFailed');
  fails = false;
  f.queue.reconnect(f.id);
  await f.until(item => item.message === 'downloads.reconnected');
});

test('a link served by the app itself is renewed there, and the app says it expired', async () => {
  const f = world({background: false});
  await expired(f);
  assert.deepEqual(f.shown[0], ['downloads.notice.linkExpired', 'Fixture']);
  f.queue.reconnect(f.id);
  await f.until(item => item.message === 'downloads.reconnected');
  assert.equal(f.added[1].port, 41234);
});

test('a server that moved to another port cannot carry the download on', async () => {
  const f = world({port: 50000});
  await expired(f);
  f.queue.reconnect(f.id);
  const job = await f.until(item => item.message === 'downloads.reconnectOther');
  assert.equal(job.proxy.expired, true);
});

test('a source that asks to be left alone ends the reconnection, with no wait left behind', async () => {
  const {SourceCooldown} = await import('./retry-policy.js');
  const f = world({resolve: async () => { throw new SourceCooldown({status: 429, seconds: 605, kind: 'filekeeper'}); }});
  await expired(f);
  f.queue.reconnect(f.id);
  const job = await f.until(item => item.message === 'downloads.reconnectFailed');
  assert.equal(job.state, 'installed');
  assert.equal(job.retryAt, undefined);
  assert.equal(job.reconnecting, undefined);
});
