import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {t} = await import('../i18n/core.js');
const {BrowserRequired, createSourceResolver} = await import('./download-sources.js');

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const RETRY = 5 * 60e3;
const START = Date.UTC(2026, 11, 28, 1);
const STOP = START + 6 * HOUR;
const PAGE = 'https://datanodes.to/abc123def456';
const FILE = 'https://edge01.fetchio.cc/f/0123456789abcdef?sig=abcdefgh12345678';
const once = {startsAt: START, stopsAt: STOP, repeatsNightly: false};
const nightly = {...once, repeatsNightly: true};

const pauseTest = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const fileAnswer = {ok: true, status: 206, text: async () => 'x', headers: {
  'content-range': 'bytes 0-0/4096', 'content-type': 'application/octet-stream',
  'content-disposition': 'attachment; filename="PPSA99900.bin"', etag: '"file"'
}};

// A console whose source always asks for the browser. Each capture stays open until the test ends it.
function createConsole(restarted) {
  const files = restarted?.files ?? new Map();
  const folders = new Set(['/data']);
  const machine = {files, now: restarted?.now ?? START - 3 * HOUR, opened: [], captures: [], transfers: [], notices: [], answer: fileAnswer};
  const startCapture = () => {
    const capture = {isCancelled: false};
    capture.done = new Promise((resolve, reject) => {
      capture.find = () => resolve({url: FILE});
      capture.fail = () => reject(new Error('No link appeared.'));
    });
    machine.captures.push(capture);
    return {
      done: capture.done,
      cancel: () => { capture.isCancelled = true; },
      subscribe: (listener) => { listener({state: 'capturing'}); return () => {}; }
    };
  };
  const startTransfer = ({destination, url}) => {
    const transfer = {url};
    files.set(`${destination}.part`, 'half');
    transfer.done = new Promise((resolve, reject) => { transfer.fail = (message) => reject(new Error(message)); });
    transfer.report = (written) => transfer.listener({state: 'downloading', written, total: 4096});
    machine.transfers.push(transfer);
    return {
      done: transfer.done, snapshot: {state: 'downloading'}, cancel: () => transfer.fail('cancelled'),
      subscribe: (listener) => { transfer.listener = listener; transfer.report(0); return () => {}; }
    };
  };
  machine.queue = createDownloadQueue({
    dataDir: '/data', platform: 'desktop', now: () => machine.now, scheduleCheckMs: 5, wait: async () => {},
    fs: {
      exists: (path) => files.has(path) || folders.has(path),
      stat: (path) => folders.has(path) ? {isDirectory: true} : files.has(path) ? {isFile: true, size: 10} : null,
      mkdir: (path) => { folders.add(path); }, writeFile: (path, text) => { if (machine.isDiskFull) throw new Error('No space left on device'); files.set(path, text); },
      readFile: (path) => files.get(path) ?? '', readDir: () => [],
      rename: (from, to) => { files.set(to, files.get(from)); files.delete(from); },
      remove: (path) => { files.delete(path); }, diskUsage: () => ({free: 1024 ** 4})
    },
    formats: {artifact: (release, root) => ({directory: `${root}/downloads`, destination: `${root}/downloads/${release.filename}`, nextAction: 'downloaded'})},
    sources: {resolve: async () => { throw new BrowserRequired(PAGE); }},
    http: {request: async () => machine.answer},
    notifications: {show: (title) => machine.notices.push(title)}, power: {keepAwake() {}},
    linking: {openURL: (url) => { machine.opened.push(url); return true; }},
    browserCapture: {capture: startCapture},
    downloads: {enqueue: startTransfer}
  });
  machine.job = () => machine.queue.snapshot().find((job) => job.id === machine.id);
  if (restarted) {
    machine.id = restarted.id;
    return machine;
  }
  machine.id = machine.queue.enqueue({id: 'PPSA99900', title: 'Fixture'}, {id: 'source', format: 'binary', filename: 'Game.bin', url: PAGE}, '/data');
  machine.addGame = (number) => machine.queue.enqueue({id: `PPSA9990${number}`, title: `Fixture ${number}`}, {id: 'source', format: 'binary', filename: `Game-${number}.bin`, url: PAGE}, '/data');
  machine.job = () => machine.queue.snapshot().find((job) => job.id === machine.id);
  return machine;
}

async function until(condition, label) {
  for (const deadline = Date.now() + 3000; Date.now() < deadline;) {
    if (condition()) return;
    await pauseTest(3);
  }
  throw new Error(`Timed out: ${label}`);
}

const waitForState = (machine, state) => until(() => machine.job()?.state === state, state);

async function scheduledBeforeCapture(times) {
  const machine = createConsole();
  await waitForState(machine, 'awaiting-browser');
  machine.queue.schedule(machine.id, times);
  await waitForState(machine, 'scheduled');
  return machine;
}

test('at the start time the page opens by itself, its link is captured and the download runs', async () => {
  const machine = await scheduledBeforeCapture(once);
  await pauseTest(30);
  assert.equal(machine.opened.length, 0);

  machine.now = START;
  await until(() => machine.opened.length === 1, 'page opened');
  machine.captures[0].find();
  await waitForState(machine, 'downloading');

  assert.equal(machine.opened[0], PAGE);
  assert.equal(machine.transfers[0].url, FILE);
  assert.equal(machine.job().schedule.startsAt, START);
});

test('a link captured before the start time is used, without opening the page again', async () => {
  const machine = createConsole();
  await waitForState(machine, 'awaiting-browser');
  machine.queue.openBrowser(machine.id);
  await until(() => machine.captures.length === 1, 'capture');
  machine.captures[0].find();
  await waitForState(machine, 'downloading');
  machine.queue.schedule(machine.id, once);
  await waitForState(machine, 'scheduled');

  machine.now = START;
  await waitForState(machine, 'downloading');

  assert.equal(machine.opened.length, 1);
  assert.equal(machine.transfers.at(-1).url, FILE);
});

for (const status of [403, 404]) test(`a captured link refused with ${status} halfway opens the page again and keeps what is downloaded`, async () => {
  const machine = await scheduledBeforeCapture(once);
  machine.now = START;
  await until(() => machine.captures.length === 1, 'first capture');
  machine.captures[0].find();
  await waitForState(machine, 'downloading');
  machine.transfers[0].report(2000);

  machine.transfers[0].fail(status === 403 ? 'provider denied the file; link expired or browser verification required (HTTP 403)' : 'HTTP 404');
  await until(() => machine.opened.length === 2, 'page opened again');
  machine.captures[1].find();
  await until(() => machine.transfers.length === 2, 'second transfer');

  assert.equal(machine.job().written, 2000);
});

test('a page that gives no link is tried three times, five minutes apart, then the player is told once', async () => {
  const machine = await scheduledBeforeCapture(nightly);
  machine.now = START;
  for (let attempt = 1; attempt <= 3; attempt++) {
    await until(() => machine.captures.length === attempt, `attempt ${attempt}`);
    machine.captures[attempt - 1].fail();
    await until(() => machine.job().captureState === 'failed', 'capture failed');
    await pauseTest(20);
    assert.equal(machine.captures.length, attempt, 'no new try before its time');
    machine.now += RETRY;
  }
  await pauseTest(40);

  assert.equal(machine.captures.length, 3);
  assert.equal(machine.notices.length, 1);
});

test('a night without a link moves a nightly download to the next night, where the page opens again', async () => {
  const machine = await scheduledBeforeCapture(nightly);
  machine.now = START;
  await until(() => machine.captures.length === 1, 'capture');

  machine.now = STOP;
  await waitForState(machine, 'scheduled');
  assert.equal(machine.captures[0].isCancelled, true);
  assert.equal(machine.job().schedule.startsAt, START + DAY);
  machine.now = START + DAY;

  await until(() => machine.captures.length === 2, 'capture of the next night');
});

test('after a night without a link the next night opens the page again, as often as the first', async () => {
  const machine = await scheduledBeforeCapture(nightly);
  machine.now = START;
  for (let attempt = 1; attempt <= 3; attempt++) {
    await until(() => machine.captures.length === attempt, `attempt ${attempt}`);
    machine.captures[attempt - 1].fail();
    await until(() => machine.job().captureState === 'failed', 'capture failed');
    machine.now += RETRY;
  }
  await until(() => machine.notices.length === 1, 'player told');
  machine.now = STOP;
  await waitForState(machine, 'scheduled');

  machine.now = START + DAY;

  await until(() => machine.captures.length === 4, 'capture of the next night');
});

test('a link that keeps failing does not open the page all night', async () => {
  const machine = await scheduledBeforeCapture(once);
  machine.now = START;
  for (let attempt = 1; attempt <= 6; attempt++) {
    await pauseTest(20);
    if (machine.captures.length === attempt) {
      machine.captures[attempt - 1].find();
      await until(() => machine.transfers.length === attempt, 'transfer');
      machine.transfers[attempt - 1].fail('HTTP 404');
      await waitForState(machine, 'awaiting-browser');
    }
    machine.now += RETRY;
  }

  assert.equal(machine.captures.length, 3);
});

test('a player who closes the capture takes over: no page opens again', async () => {
  const machine = await scheduledBeforeCapture(once);
  machine.now = START;
  await until(() => machine.captures.length === 1, 'capture');

  machine.queue.cancelBrowserCapture(machine.id);
  machine.now += RETRY;
  await pauseTest(30);

  assert.equal(machine.captures.length, 1);
  assert.equal(machine.job().schedule, undefined);
});

test('without a schedule the page never opens by itself', async () => {
  const machine = createConsole();
  await waitForState(machine, 'awaiting-browser');

  machine.now = START + HOUR;
  await pauseTest(30);

  assert.equal(machine.opened.length, 0);
});

test('a page kept busy by another download is told to the player once, and opens when it is free', async () => {
  const machine = await scheduledBeforeCapture(once);
  const other = machine.addGame(1);
  await until(() => machine.queue.snapshot().find((job) => job.id === other).state === 'awaiting-browser', 'other waits');
  machine.queue.openBrowser(other);
  await until(() => machine.captures.length === 1, 'capture of the other');
  machine.now = START;
  await waitForState(machine, 'awaiting-browser');
  await pauseTest(30);
  assert.equal(machine.notices.length, 0);

  machine.now = START + 3 * RETRY;
  await until(() => machine.notices.length === 1, 'player told');
  machine.now += RETRY;
  await pauseTest(30);
  assert.equal(machine.notices.length, 1);
  machine.queue.cancelBrowserCapture(other);

  await until(() => machine.captures.length === 2, 'its own capture');
});

test('a download paused at its stop time does not keep the message of its page', async () => {
  const machine = await scheduledBeforeCapture(once);
  machine.now = START;
  await until(() => machine.captures.length === 1, 'capture');

  machine.now = STOP;
  await waitForState(machine, 'paused');

  assert.equal(machine.job().error, '');
  assert.equal(machine.job().scheduleOutcome, 'stopped');
});

test('the console stays awake between two pages, and may rest once the player was told', async () => {
  const machine = await scheduledBeforeCapture(once);
  machine.now = START;
  for (let attempt = 1; attempt <= 3; attempt++) {
    await until(() => machine.captures.length === attempt, `attempt ${attempt}`);
    machine.captures[attempt - 1].fail();
    await until(() => machine.job().captureState === 'failed', 'capture failed');
    await pauseTest(20);
    assert.equal(machine.queue.needsConsoleAwake, true);
    machine.now += RETRY;
  }
  await until(() => machine.notices.length === 1, 'player told');
  await pauseTest(20);

  assert.equal(machine.queue.needsConsoleAwake, false);
  assert.equal(machine.notices[0], t('downloadState.awaiting-browser'));
});

test('a schedule that could not be saved leaves the open page and its capture alone', async () => {
  const machine = createConsole();
  await waitForState(machine, 'awaiting-browser');
  machine.queue.openBrowser(machine.id);
  await until(() => machine.job().captureState === 'capturing', 'capture');
  machine.isDiskFull = true;

  assert.throws(() => machine.queue.schedule(machine.id, once));
  machine.isDiskFull = false;

  assert.equal(machine.captures[0].isCancelled, false);
  machine.captures[0].find();
  await waitForState(machine, 'downloading');
});

test('a source page that answers "too many requests" says it is busy, one that forbids does not', async () => {
  const answerOf = async (status) => {
    const resolver = createSourceResolver({http: {request: async () => ({ok: false, status, headers: {}})}, wait: async () => {}});
    return resolver.resolve({url: 'https://www.mediafire.com/file/abc123/game.zip/file'}, {}).catch((error) => error);
  };

  assert.equal((await answerOf(429)).isBusy, true);
  assert.equal((await answerOf(403)).isBusy, false);
});

test('scheduling closes the open page: nothing counts as busy until the start time', async () => {
  const machine = createConsole();
  await waitForState(machine, 'awaiting-browser');
  machine.queue.openBrowser(machine.id);
  await until(() => machine.job().captureState === 'capturing', 'capture');

  machine.queue.schedule(machine.id, once);

  assert.equal(machine.captures[0].isCancelled, true);
  assert.equal(machine.queue.awake, false);
});

test('a busy server is tried again with the captured link, without opening the page', async () => {
  const machine = await scheduledBeforeCapture(once);
  machine.now = START;
  await until(() => machine.captures.length === 1, 'capture');
  machine.captures[0].find();
  await waitForState(machine, 'downloading');
  machine.transfers[0].fail('server answered HTTP 503');
  await waitForState(machine, 'scheduled');

  machine.now = machine.job().schedule.retryAt;
  await waitForState(machine, 'downloading');

  assert.equal(machine.transfers[1].url, FILE);
  assert.equal(machine.opened.length, 1);
});

test('a queue that starts inside the hours of a download waiting for its page opens it', async () => {
  const before = await scheduledBeforeCapture(once);
  before.now = START;
  await until(() => before.opened.length === 1, 'page opened');

  const after = createConsole({files: before.files, id: before.id, now: START + 2 * RETRY});
  await until(() => after.opened.length === 1, 'page opened after the restart');

  assert.equal(after.job().captureError, undefined);
});

test('the PS5 browser taking over from the built-in one keeps the schedule', async () => {
  const machine = await scheduledBeforeCapture(nightly);
  machine.now = START;
  await until(() => machine.opened.length === 1, 'page opened');

  machine.queue.cancelBrowserCapture(machine.id, {isBrowserFallback: true});

  assert.equal(machine.job().schedule.repeatsNightly, true);
});

test('a set found to be incomplete loses its schedule with its failure', async () => {
  const machine = createConsole();
  machine.answer = {...fileAnswer, ok: true, text: async () => '<span id="filename">Set.part1.rar</span><span id="size">4 GB</span>'};
  const partFrom = (number) => ({number, sources: [{url: `https://vikingfile.com/f/abcdefghi${number}`}]});
  const release = {id: 'set', filename: 'set', format: 'rar', parts: [partFrom(1), partFrom(2)]};
  const id = machine.queue.enqueue({id: 'PPSA99909', title: 'Set'}, release, '/data');
  const set = () => machine.queue.snapshot().find((job) => job.id === id);
  machine.queue.cancel(machine.id);
  await until(() => set().state === 'awaiting-browser', 'waits for the browser');
  machine.queue.schedule(id, once);
  await until(() => set().state === 'scheduled', 'scheduled');

  machine.now = START;
  await until(() => set().state === 'failed', 'found incomplete');

  assert.equal(set().schedule, undefined);
});
