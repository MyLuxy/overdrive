import assert from 'node:assert/strict';
import {register} from 'node:module';
import test, {afterEach, beforeEach, mock} from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {SourceCooldown} = await import('./retry-policy.js');
const {configure} = await import('../i18n/core.js');
const {readFileSync} = await import('node:fs');
const en = JSON.parse(readFileSync(new URL('../i18n/locales/en.json', import.meta.url), 'utf8'));
configure(() => en, en);

// FileKeeper's gateway answers every range HTTP 429 with Retry-After 600 once its quota is spent, and no new
// link gets past it: the download waits in the queue and goes on by itself (retry-policy.js).
const ROOT = '/data', MB = 1024 * 1024, MINUTE = 60e3;
const KEEPER = 'https://filekeeper.net/abc123def456', NODES = 'https://datanodes.to/abc123def456', DIRECT = 'https://cdn.example/other.pkg';
const game = {id: 'CUSA00001', title: 'Demo'};
const release = (url, id = 'one', more = {}) => ({id, filename: id + '.pkg', url, format: 'pkg', sizeBytes: 9000 * MB, ...more});
const blocked = (seconds = 600) => new SourceCooldown({status: 429, seconds, kind: 'filekeeper'});

let lines;
const log = console.log;
beforeEach(() => {
  mock.timers.enable({apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000});
  lines = [];
  console.log = (...parts) => lines.push(parts.join(' '));
});
afterEach(() => { console.log = log; mock.timers.reset(); });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
/** Moves the clock in steps, as the timers a step starts are counted from its end. */
async function pass(ms, step = MINUTE / 4) {
  for (let left = ms; left > 0; left -= step) { mock.timers.tick(Math.min(step, left)); await settle(); }
}

function world({resolve, files = new Map()} = {}) {
  const dirs = new Set([ROOT]), transfers = [], resolved = [], shown = [];
  const queue = createDownloadQueue({
    fs: {
      exists: path => dirs.has(path) || files.has(path),
      stat: path => dirs.has(path) ? {isDirectory: true, device: 'dev1', inode: 'root', modified: 0} : files.has(path) ? {isFile: true, size: String(files.get(path)).length, modified: 0} : null,
      diskUsage: () => ({free: 1024 ** 5}), mkdir: path => dirs.add(path), writeFile: (path, data) => files.set(path, data), readFile: path => files.get(path) ?? '',
      rename: (a, b) => { files.set(b, files.get(a)); files.delete(a); }, readDir: () => [], remove: path => files.delete(path), removeAsync: async path => { files.delete(path); },
    },
    downloads: {enqueue(options) {
      let done, fail, listener = () => {};
      const task = {done: new Promise((a, b) => { done = a; fail = b; }), subscribe(f) { listener = f; return () => { listener = () => {}; }; }, cancel() { transfer.cancelled = true; fail(new Error('cancelled')); }};
      const transfer = {options, cancelled: false, emit: progress => listener({state: 'downloading', received: 0, completedBytes: 0, total: 9000 * MB, ...progress}), finish: () => done({written: 9000 * MB}), fail: message => fail(new Error(message))};
      task.done.catch(() => {});
      transfers.push(transfer);
      return task;
    }},
    formats: {artifact: (item, root) => ({directory: root + '/downloads/packages', destination: `${root}/downloads/packages/${item.filename}`, nextAction: 'installer-required'})},
    dataDir: ROOT, platform: 'desktop', notifications: {show: (...text) => shown.push(text)}, power: {keepAwake() {}},
    sources: {resolve: async item => { resolved.push(item.url); return await resolve?.(item, resolved.length) || {url: `https://edge01.fetchio.cc/f/${resolved.length}`}; }},
  });
  const job = id => queue.snapshot().find(item => item.id === id);
  return {queue, files, transfers, resolved, shown, job, add: item => queue.enqueue(game, item, ROOT)};
}
/** Refuses every range for long enough to be noticed. */
async function refuse(transfer, throttle = {throttleStatus: 429, retryAfter: 600}, bytes = 0) {
  transfer.emit({completedBytes: bytes, ...throttle});
  mock.timers.tick(12e3);
  transfer.emit({completedBytes: bytes, ...throttle});
  await settle();
}

test("a source's wait puts the download back in the queue and resumes it by itself", async () => {
  const w = world({resolve: (_, times) => { if (times === 1) throw blocked(); }});
  const id = w.add(release(KEEPER));
  await settle();
  assert.equal(w.job(id).state, 'queued');
  assert.equal(w.job(id).retryAt, Date.now() + 600e3);
  assert.equal(w.job(id).retryStatus, 429);
  assert.equal(w.job(id).error, '');
  assert.deepEqual(w.shown, []);
  const line = lines.find(text => text.includes('waiting 600 s'));
  assert.match(line, /filekeeper answered HTTP 429/);
  assert.doesNotMatch(line, /https?:/);
  assert.match(w.job(id).message, /10 minutes/);
  await pass(MINUTE);
  assert.match(w.job(id).message, /9 minutes/);
  await pass(9 * MINUTE - 1000);
  assert.equal(w.resolved.length, 1, 'the source is left alone the whole time');
  await pass(2000);
  assert.equal(w.resolved.length, 2);
  assert.equal(w.job(id).message, '');
  assert.equal(w.job(id).retryAt, undefined);
  w.transfers[0].finish();
  await settle();
  assert.equal(w.job(id).state, 'installer-required');
});

test('other sources download meanwhile, the same source waits, and nothing running is interrupted', async () => {
  const w = world({resolve: (_, times) => { if (times === 1) throw blocked(); }});
  const first = w.add(release(KEEPER, 'one'));
  await settle();
  const second = w.add(release('https://filekeeper.net/zzz123def456', 'two')), other = w.add(release(DIRECT, 'three'));
  await settle();
  assert.equal(w.job(other).state, 'resolving');
  assert.equal(w.job(second).state, 'queued');
  assert.equal(w.job(second).retryAt, w.job(first).retryAt, 'it shows the wait it is held by');
  assert.match(w.job(second).message, /10 minutes/);
  assert.equal(w.job(other).retryAt, undefined);
  await pass(11 * MINUTE);
  assert.equal(w.job(second).retryAt, undefined);
  assert.equal(w.job(second).message, '');
  assert.equal(w.resolved.length, 2);
  assert.equal(w.job(first).state, 'queued');
  assert.equal(w.job(first).message, '');
  assert.equal(w.transfers[0].cancelled, false);
  w.transfers[0].finish();
  await settle();
  assert.deepEqual(w.resolved, [KEEPER, DIRECT, KEEPER]);
  assert.equal(w.job(second).state, 'queued');
});

test('a 429 seen by the engine starts the wait without another link, and keeps what was written', async () => {
  const w = world();
  const id = w.add(release(KEEPER));
  await settle();
  w.files.set(ROOT + '/downloads/packages/one.pkg.part', 'x');
  w.transfers[0].emit({completedBytes: 100 * MB, throttleStatus: 429, retryAfter: 600});
  await settle();
  assert.equal(w.transfers[0].cancelled, false, 'one refusal alone does not stop it');
  await refuse(w.transfers[0], {throttleStatus: 429, retryAfter: 588}, 100 * MB);
  assert.equal(w.transfers[0].cancelled, true);
  assert.equal(w.resolved.length, 1);
  assert.equal(w.job(id).retryAt, Date.now() + 593e3);
  assert.equal(w.job(id).written, 100 * MB);
  await pass(10 * MINUTE);
  assert.equal(w.transfers.length, 2);
  assert.equal(w.transfers[1].options.url, 'https://edge01.fetchio.cc/f/2');
  assert.equal(w.transfers[1].options.rangeBytes, w.transfers[0].options.rangeBytes);
  assert.ok(w.files.has(ROOT + '/downloads/packages/one.pkg.part'));
  w.queue.pause(id);
});

test('a 429 with under a minute left is sat out by the engine', async () => {
  const w = world();
  const id = w.add(release(KEEPER));
  await settle();
  await refuse(w.transfers[0], {throttleStatus: 429, retryAfter: 40});
  assert.equal(w.transfers[0].cancelled, false);
  assert.equal(w.resolved.length, 1);
  w.queue.pause(id);
});

for (const [name, throttle] of [['a 503', {throttleStatus: 503, retryAfter: 60}], ['a 500', {throttleStatus: 500, retryAfter: 600}], ['an engine that names no refusal', {}]])
  test(`${name} still asks for a new link at once`, async () => {
    const w = world();
    const id = w.add(release(KEEPER));
    await settle();
    await refuse(w.transfers[0], throttle);
    assert.equal(w.resolved.length, 2);
    assert.equal(w.job(id).retryAt, undefined);
    w.queue.pause(id);
  });

test('an engine that gives up on a 429 waits as well', async () => {
  const w = world();
  const id = w.add(release(KEEPER));
  await settle();
  w.transfers[0].emit({state: 'failed', throttleStatus: 429, retryAfter: 300});
  w.transfers[0].fail('Downloads.enqueue /data/one.pkg: server answered HTTP 429');
  await settle();
  assert.equal(w.job(id).state, 'queued');
  assert.equal(w.job(id).retryAt, Date.now() + 305e3);
  w.queue.pause(id);
});

for (const url of [NODES, DIRECT])
  test(`${new URL(url).host}, with no policy, never waits in the queue`, async () => {
    const w = world();
    const id = w.add(release(url));
    await settle();
    await refuse(w.transfers[0]);
    assert.equal(w.transfers[0].cancelled, false);
    mock.timers.tick(80e3);
    w.transfers[0].emit({throttleStatus: 429, retryAfter: 500});
    await settle();
    assert.equal(w.transfers.length, url === NODES ? 2 : 1, 'only DataNodes restarts after the stall time');
    w.transfers.at(-1).fail('Downloads.enqueue /data/one.pkg: server answered HTTP 429');
    await settle();
    assert.equal(w.job(id).state, 'failed');
    assert.equal(w.job(id).retryAt, undefined);
    assert.match(w.job(id).error, /HTTP 429/);
  });

test("TorBox's 429 on a FileKeeper release is not FileKeeper's", async () => {
  const w = world({resolve: () => ({url: 'https://node.tb-cdn.io/f', viaTorbox: true})});
  const id = w.add(release(KEEPER));
  await settle();
  w.transfers[0].fail('server answered HTTP 429');
  await settle();
  assert.equal(w.job(id).state, 'failed');
});

test('waits that each bring a good part of the file are never rationed, and six for nothing fail', async () => {
  const w = world();
  const id = w.add(release(KEEPER));
  await settle();
  for (let round = 1; round <= 8; round++) {
    await refuse(w.transfers.at(-1), undefined, round * 40 * MB);
    assert.equal(w.job(id).state, 'queued', `round ${round}`);
    await pass(11 * MINUTE);
  }
  // The eighth wait is the first of six, as nothing comes after it.
  for (let round = 2; round <= 6; round++) {
    await refuse(w.transfers.at(-1), undefined, 320 * MB);
    assert.equal(w.job(id).state, 'queued', `empty round ${round}`);
    await pass(11 * MINUTE);
  }
  await refuse(w.transfers.at(-1), undefined, 320 * MB);
  assert.equal(w.job(id).state, 'failed');
  assert.match(w.job(id).error, /HTTP 429/);
  assert.equal(w.shown.length, 1);
});

test('a paused wait stays paused, its source stays blocked for others, and resuming asks at once', async () => {
  const w = world({resolve: (_, times) => { if (times === 1) throw blocked(); }});
  const id = w.add(release(KEEPER));
  await settle();
  w.queue.pause(id);
  assert.equal(w.job(id).retryAt, undefined);
  assert.equal(w.job(id).message, '');
  const second = w.add(release('https://filekeeper.net/zzz123def456', 'two'));
  await settle();
  assert.equal(w.resolved.length, 1);
  w.queue.resume(id);
  await settle();
  assert.deepEqual(w.resolved, [KEEPER, KEEPER]);
  assert.equal(w.job(second).state, 'queued');
  w.queue.pause(id);
  await settle();
  w.queue.pause(second);
  await settle();
  await pass(20 * MINUTE);
  assert.equal(w.job(id).state, 'paused');
});

test('removing or starting over a paused wait leaves nothing behind', async () => {
  const w = world({resolve: (_, times) => { if (times === 1) throw blocked(); }});
  const id = w.add(release(KEEPER));
  await settle();
  w.queue.pause(id);
  await w.queue.restart(id);
  await settle();
  assert.equal(w.resolved.length, 2);
  assert.equal(w.job(id).sourceWaits, undefined);
  w.queue.pause(id);
  await settle();
  w.queue.remove(id);
  await pass(11 * MINUTE);
  assert.equal(w.resolved.length, 2);
});

test('a restart keeps the time left, and never more than an hour of it', async () => {
  const w = world({resolve: () => { throw blocked(); }});
  const id = w.add(release(KEEPER));
  await settle();
  const saved = new Map(w.files);
  const again = ahead => {
    const files = new Map(saved);
    if (ahead) for (const [path, text] of files) if (path.endsWith('.json')) {
      const queue = JSON.parse(text);
      for (const job of queue.jobs) if (job.retryAt) job.retryAt += ahead;
      files.set(path, JSON.stringify(queue));
    }
    return world({files});
  };
  const soon = again();
  await pass(5 * MINUTE);
  assert.equal(soon.resolved.length, 0);
  assert.match(soon.job(id).message, /5 minutes/);
  await pass(5 * MINUTE + 1000);
  assert.equal(soon.resolved.length, 1);
  const late = again();
  await settle();
  assert.equal(late.resolved.length, 1);
  const clock = again(100 * 3600e3);
  await settle();
  assert.ok(clock.job(id).retryAt <= Date.now() + 3605e3);
  await pass(61 * MINUTE);
  assert.equal(clock.resolved.length, 1);
});

test('a link captured from the browser is kept through the wait', async () => {
  const captured = 'https://edge01.fetchio.cc/f/captured';
  const file = ROOT + '/overdrive/downloads.json';
  const item = {id: 'CUSA00001/one', gameId: 'CUSA00001', title: 'Demo', root: ROOT, state: 'queued', written: 0, total: null, error: '', capturedLink: true, options: {url: captured}, release: release(KEEPER),
    artifact: {directory: ROOT + '/downloads/packages', destination: ROOT + '/downloads/packages/one.pkg', nextAction: 'installer-required'}};
  const w = world({files: new Map([[file, JSON.stringify({version: 1, jobs: [item]})]])});
  await settle();
  await refuse(w.transfers[0]);
  assert.equal(w.job(item.id).options.url, captured);
  await pass(11 * MINUTE);
  assert.equal(w.transfers[1].options.url, captured);
  assert.equal(w.resolved.length, 0);
});

test('a set resumes at the part that was refused', async () => {
  const w = world();
  const id = w.add(release(undefined, 'set', {format: 'rar', parts: [1, 2].map(number => ({number, sources: [{url: `https://filekeeper.net/abc123def45${number}`, sizeBytes: 9000 * MB}]}))}));
  await settle();
  w.files.set(w.transfers[0].options.destination, 'whole');
  w.transfers[0].finish();
  await settle();
  await refuse(w.transfers[1]);
  assert.equal(w.transfers[1].cancelled, true);
  assert.equal(w.job(id).state, 'queued');
  assert.match(w.job(id).message, /minutes/);
  await pass(11 * MINUTE);
  assert.equal(w.transfers.length, 3);
  assert.equal(w.transfers[2].options.destination, w.transfers[1].options.destination);
  assert.deepEqual(w.resolved.map(url => url.at(-1)), ['1', '2', '2']);
  w.queue.pause(id);
});
