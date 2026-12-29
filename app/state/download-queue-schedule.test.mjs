import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {t} = await import('../i18n/core.js');

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 28, 1);
const STOP = START + 6 * HOUR;
const EVENING = START - 3 * HOUR;
const QUEUE_FILE = '/data/overdrive/downloads.json';
const once = {startsAt: START, stopsAt: STOP, repeatsNightly: false};
const nightly = {...once, repeatsNightly: true};

// One console: its files, its clock, and what the queue asked of it. Transfers run until they are
// stopped, or until the test finishes them.
function createConsole() {
  const files = new Map();
  const folders = new Set(['/data']);
  const machine = {files, now: EVENING, transfers: [], resolved: 0, notices: [], power: [], queues: [], resolve: null};
  machine.fs = {
    exists: (path) => folders.has(path) || files.has(path),
    stat: (path) => folders.has(path) ? {isDirectory: true, modified: 0} : files.has(path) ? {isFile: true, size: 4096, modified: 0} : null,
    diskUsage: () => ({free: 1024 ** 4}),
    mkdir: (path) => { folders.add(path); },
    writeFile: (path, text) => { files.set(path, text); },
    readFile: (path) => files.get(path) ?? '',
    rename: (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    readDir: () => [],
    remove: (path) => { files.delete(path); },
    removeAsync: async (path) => { files.delete(path); }
  };
  return machine;
}

function startTransfer(machine, {destination}) {
  const transfer = {destination, state: 'downloading'};
  machine.files.set(`${destination}.part`, 'half');
  transfer.done = new Promise((resolve, reject) => {
    transfer.finish = () => { machine.files.set(destination, 'game'); resolve({written: 4096}); };
    transfer.fail = (message) => reject(new Error(message));
  });
  transfer.report = (state, written = 100) => transfer.listener({state, written, total: 4096});
  machine.transfers.push(transfer);
  return {
    done: transfer.done,
    snapshot: {state: 'downloading'},
    subscribe: (listener) => { transfer.listener = listener; transfer.report('downloading'); return () => {}; },
    cancel: () => transfer.fail('cancelled')
  };
}

function startQueue(machine, {utcOffset} = {}) {
  const queue = createDownloadQueue({
    fs: machine.fs, dataDir: '/data', platform: 'desktop', now: () => machine.now, scheduleCheckMs: 5, utcOffset,
    downloads: {enqueue: (options) => startTransfer(machine, options)},
    formats: {artifact: (release, root) => ({
      directory: `${root}/downloads/files`, destination: `${root}/downloads/files/${release.filename}`, nextAction: 'downloaded'
    })},
    notifications: {show: (title, body) => machine.notices.push({title, body})},
    power: {keepAwake: (enabled) => machine.power.push(enabled)},
    sources: {resolve: async () => {
      machine.resolved++;
      if (machine.resolve) return machine.resolve();
      return {url: 'https://example.com/game.pkg'};
    }}
  });
  return queue;
}

function addGame(queue, number) {
  const release = {id: `source-${number}`, filename: `game-${number}.pkg`, url: `https://example.com/${number}.pkg`, format: 'pkg'};
  return queue.enqueue({id: `PPSA0000${number}`, title: `Game ${number}`}, release, '/data');
}

const jobOf = (queue, id) => queue.snapshot().find((job) => job.id === id);
const pauseTest = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function waitForState(queue, id, state) {
  for (const deadline = Date.now() + 3000; Date.now() < deadline;) {
    if (jobOf(queue, id)?.state === state) return jobOf(queue, id);
    await pauseTest(3);
  }
  throw new Error(`Expected ${state}: ${JSON.stringify(jobOf(queue, id))}`);
}

async function scheduledGame(machine, times, number = 1) {
  const queue = startQueue(machine);
  const id = addGame(queue, number);
  await waitForState(queue, id, 'downloading');
  queue.schedule(id, times);
  await waitForState(queue, id, 'scheduled');
  return {queue, id};
}

test('scheduling a running download stops it, keeps its partial file and starts it at the chosen time', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  assert.ok(machine.files.has('/data/downloads/files/game-1.pkg.part'));

  machine.now = START - 1;
  await pauseTest(30);
  assert.equal(jobOf(queue, id).state, 'scheduled');
  machine.now = START;

  await waitForState(queue, id, 'downloading');
});

test('a download scheduled once is paused at its stop time and says why', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  machine.now = START;
  await waitForState(queue, id, 'downloading');

  machine.now = STOP;
  const job = await waitForState(queue, id, 'paused');

  assert.equal(job.schedule, undefined);
  assert.equal(job.scheduleOutcome, 'stopped');
});

test('a nightly download goes back to scheduled for the next night and starts again', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  machine.now = START;
  await waitForState(queue, id, 'downloading');
  machine.now = STOP;

  const job = await waitForState(queue, id, 'scheduled');
  assert.equal(job.schedule.startsAt, START + DAY);
  machine.now = START + DAY;

  await waitForState(queue, id, 'downloading');
});

test('at the stop time no waiting scheduled download takes the place of the one that stops', async () => {
  const machine = createConsole();
  const {queue, id: first} = await scheduledGame(machine, once, 1);
  const second = addGame(queue, 2);
  await waitForState(queue, second, 'downloading');
  queue.schedule(second, once);
  await waitForState(queue, second, 'scheduled');
  machine.now = START;
  await waitForState(queue, first, 'downloading');
  await waitForState(queue, second, 'queued');
  const transfersBefore = machine.transfers.length;

  machine.now = STOP;
  await waitForState(queue, first, 'paused');
  await waitForState(queue, second, 'paused');
  await pauseTest(30);

  assert.equal(machine.transfers.length, transfersBefore);
});

test('a download without a schedule is never stopped by the clock', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');

  machine.now = STOP + DAY;
  await pauseTest(30);

  assert.equal(jobOf(queue, id).state, 'downloading');
  assert.equal(machine.transfers.length, 1);
});

test('a restart inside the window goes on; a restart after it does not download', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  machine.now = START;
  await waitForState(queue, id, 'downloading');
  const savedWhileRunning = machine.files.get(QUEUE_FILE);

  const inside = createConsole();
  inside.files.set(QUEUE_FILE, savedWhileRunning);
  inside.now = START + HOUR;
  await waitForState(startQueue(inside), id, 'downloading');

  const after = createConsole();
  after.files.set(QUEUE_FILE, savedWhileRunning);
  after.now = STOP + HOUR;
  const queueAfter = startQueue(after);
  const job = await waitForState(queueAfter, id, 'scheduled');
  await pauseTest(30);
  assert.equal(job.schedule.startsAt, START + DAY);
  assert.equal(after.transfers.length, 0);
});

test('a restart in the middle of stopping keeps the schedule', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  const saved = JSON.parse(machine.files.get(QUEUE_FILE));
  saved.jobs[0].state = 'pausing';
  const restarted = createConsole();
  restarted.files.set(QUEUE_FILE, JSON.stringify(saved));

  await waitForState(startQueue(restarted), id, 'scheduled');
  assert.equal(jobOf(queue, id).state, 'scheduled');
});

test('a download that crashed the app twice stays paused instead of starting on schedule', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  machine.now = START;
  await waitForState(queue, id, 'downloading');
  const saved = JSON.parse(machine.files.get(QUEUE_FILE));
  saved.jobs[0].launches = 2;
  const restarted = createConsole();
  restarted.now = START + HOUR;
  restarted.files.set(QUEUE_FILE, JSON.stringify(saved));

  const job = await waitForState(startQueue(restarted), id, 'paused');

  assert.equal(job.schedule, undefined);
});

test('a missed window is announced once and pauses a download scheduled once', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);

  machine.now = STOP + HOUR;
  const job = await waitForState(queue, id, 'paused');
  await pauseTest(30);

  assert.equal(job.scheduleOutcome, 'missed');
  assert.equal(machine.notices.length, 1);
});

test('a console that wakes inside the window starts late', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);

  machine.now = START + 2 * HOUR;

  await waitForState(queue, id, 'downloading');
});

test('resuming by hand starts now and drops the schedule', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);

  queue.resume(id);
  await waitForState(queue, id, 'downloading');
  machine.now = STOP + HOUR;
  await pauseTest(30);

  assert.equal(jobOf(queue, id).state, 'downloading');
  assert.equal(jobOf(queue, id).schedule, undefined);
});

test('pausing by hand inside the window stays paused and drops the schedule', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  machine.now = START;
  await waitForState(queue, id, 'downloading');

  queue.pause(id);
  const job = await waitForState(queue, id, 'paused');
  await pauseTest(30);

  assert.equal(jobOf(queue, id).state, 'paused');
  assert.equal(job.schedule, undefined);
});

test('removing the schedule of a waiting download pauses it', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);

  queue.clearSchedule(id);
  machine.now = START;
  await pauseTest(30);

  assert.equal(jobOf(queue, id).state, 'paused');
});

test('removing the schedule of a running download lets it run past the stop time', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  machine.now = START;
  await waitForState(queue, id, 'downloading');

  queue.clearSchedule(id);
  machine.now = STOP + HOUR;
  await pauseTest(30);

  assert.equal(jobOf(queue, id).state, 'downloading');
});

test('cancelling a scheduled download removes it and its partial file', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);

  await queue.cancel(id);

  assert.equal(jobOf(queue, id), undefined);
  assert.equal(machine.files.has('/data/downloads/files/game-1.pkg.part'), false);
});

test('checking the finished file goes on past the stop time', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  machine.now = START;
  await waitForState(queue, id, 'downloading');
  machine.transfers.at(-1).report('verifying');

  machine.now = STOP + HOUR;
  await pauseTest(30);
  assert.equal(jobOf(queue, id).state, 'verifying');
  machine.transfers.at(-1).finish();

  const job = await waitForState(queue, id, 'file-downloaded');
  assert.equal(job.schedule, undefined);
});

test('a scheduled start asks the source for a new link, since the last one may have expired', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  const resolvedBefore = machine.resolved;

  machine.now = START;
  await waitForState(queue, id, 'downloading');

  assert.equal(machine.resolved, resolvedBefore + 1);
});

test('a link the player pasted is kept for the start time', async () => {
  const machine = createConsole();
  machine.resolve = () => { throw new Error('Browser verification required.'); };
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'awaiting-browser');
  machine.resolve = null;
  queue.continueWithURL(id, 'https://example.com/pasted.pkg');
  await waitForState(queue, id, 'downloading');
  const resolvedBefore = machine.resolved;
  queue.schedule(id, once);
  await waitForState(queue, id, 'scheduled');

  machine.now = START;
  await waitForState(queue, id, 'downloading');

  assert.equal(machine.resolved, resolvedBefore);
});

test('times that make no window are refused and change nothing', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');

  assert.throws(() => queue.schedule(id, {startsAt: STOP, stopsAt: START}), (error) => Boolean(error.publicMessage));

  assert.equal(jobOf(queue, id).state, 'downloading');
  assert.equal(jobOf(queue, id).schedule, undefined);
});

test('a full disk at the start time neither throws from the clock check nor keeps the download from starting', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  const {writeFile} = machine.fs;
  machine.fs.writeFile = (path, text) => {
    if (path.startsWith(QUEUE_FILE)) throw new Error('No space left on device');
    writeFile(path, text);
  };
  const escaped = [];
  const keepError = (error) => escaped.push(error);
  process.on('uncaughtException', keepError);

  machine.now = START;
  await pauseTest(40);
  machine.fs.writeFile = writeFile;
  process.off('uncaughtException', keepError);

  assert.deepEqual(escaped, []);
  assert.notEqual(jobOf(queue, id).state, 'scheduled');
  assert.notEqual(jobOf(queue, id).state, 'queued');
});

test('a damaged schedule in the queue file pauses its download instead of failing at every launch', async () => {
  const machine = createConsole();
  const {id} = await scheduledGame(machine, nightly);
  const saved = JSON.parse(machine.files.get(QUEUE_FILE));
  const intact = saved.jobs[0].schedule;
  const damaged = [
    undefined, null, 'tonight', {}, {...intact, startsAt: null}, {...intact, stopsAt: intact.startsAt},
    {...intact, startMinute: 'x'}, {...intact, stopMinute: 1e9}
  ];
  for (const schedule of damaged) {
    const restarted = createConsole();
    restarted.now = STOP + HOUR;
    saved.jobs[0].schedule = schedule;
    restarted.files.set(QUEUE_FILE, JSON.stringify(saved));

    const job = await waitForState(startQueue(restarted), id, 'paused');

    assert.equal(job.schedule, undefined);
  }
});

test('a console clock that cannot be read does not stop the queue', async () => {
  const machine = createConsole();
  const utcOffset = () => { throw new Error('clock unavailable'); };
  const queue = startQueue(machine, {utcOffset});
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');

  queue.schedule(id, nightly);
  machine.now = START;
  await waitForState(queue, id, 'downloading');
  machine.now = STOP;

  const job = await waitForState(queue, id, 'scheduled');
  assert.equal(job.schedule.startsAt, START + DAY);
});

test('a console clock set years back or ahead changes nothing but the wait', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);

  machine.now = 0;
  await pauseTest(30);
  assert.equal(jobOf(queue, id).state, 'scheduled');
  machine.now = START + 3650 * DAY + 12 * HOUR;
  await pauseTest(30);

  assert.equal(jobOf(queue, id).state, 'scheduled');
  assert.ok(jobOf(queue, id).schedule.stopsAt > machine.now);
});

// The schedule's log lines while `action` runs, without their "[download-schedule] " mark.
async function scheduleLogOf(action) {
  const mark = '[download-schedule] ';
  const original = console.log;
  const lines = [];
  console.log = (line) => { if (String(line).startsWith(mark)) lines.push(line.slice(mark.length)); };
  try {
    await action();
  } finally {
    console.log = original;
  }
  return lines;
}

test('the log tells a scheduled night from start to end, with the game and its hours', async () => {
  const lines = await scheduleLogOf(async () => {
    const machine = createConsole();
    const {queue, id} = await scheduledGame(machine, nightly);
    machine.now = START + 2 * 60e3;
    await waitForState(queue, id, 'downloading');
    machine.now = STOP;
    await waitForState(queue, id, 'scheduled');
    queue.clearSchedule(id);
  });

  const game = '"Game 1" (PPSA00001/source-1)';
  assert.deepEqual(lines, [
    'scheduler started: console clock 2026-12-27 22:00 (UTC+0 min), 0 downloads scheduled',
    `${game}: scheduled from 2026-12-28 01:00 to 2026-12-28 07:00, every night until finished`,
    `${game}: start time reached (2 min late), downloading until 2026-12-28 07:00`,
    `${game}: stop time reached, stopping at 100 of 4096 bytes`,
    `${game}: next night from 2026-12-29 01:00 to 2026-12-29 07:00`,
    `${game}: schedule removed by the player`
  ]);
});

test('the log lists what waits when the scheduler starts, and says why a schedule was refused, missed or dropped', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  const refusedLines = await scheduleLogOf(async () => {
    assert.throws(() => queue.schedule(id, {startsAt: STOP, stopsAt: START}));
  });
  const saved = machine.files.get(QUEUE_FILE);
  const missedLines = await scheduleLogOf(async () => {
    const restarted = createConsole();
    restarted.files.set(QUEUE_FILE, saved);
    restarted.now = STOP + HOUR;
    await waitForState(startQueue(restarted), id, 'paused');
  });
  const failedLines = await scheduleLogOf(async () => {
    machine.now = START;
    await waitForState(queue, id, 'downloading');
    machine.transfers.at(-1).fail('SHA-256 mismatch');
    await waitForState(queue, id, 'failed');
  });

  assert.match(refusedLines[0], /^"Game 1" .*: not scheduled: The stop time has to be after the start time\.$/);
  assert.match(missedLines[0], /1 downloads scheduled$/);
  assert.match(missedLines[1], /waiting from 2026-12-28 01:00 to 2026-12-28 07:00, once$/);
  assert.match(missedLines[2], /missed: nothing ran from 2026-12-28 01:00 to 2026-12-28 07:00$/);
  assert.match(failedLines.at(-1), /schedule dropped, the download ended as failed: SHA-256 mismatch$/);
});

test('the log names a pasted link by its id only, since its title is a file name', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const release = {id: 'private-file', filename: 'private.pkg', url: 'https://example.com/private.pkg', format: 'pkg'};
  const id = queue.enqueue({id: 'link', title: 'private.pkg'}, release, '/data');
  await waitForState(queue, id, 'downloading');

  const lines = await scheduleLogOf(async () => queue.schedule(id, once));

  assert.match(lines[0], /^link\/private-file: scheduled from/);
});

test('scheduling again replaces the hours', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);

  queue.schedule(id, {startsAt: START + HOUR, stopsAt: STOP, repeatsNightly: true});

  const {schedule} = jobOf(queue, id);
  assert.equal(schedule.startsAt, START + HOUR);
  assert.equal(schedule.repeatsNightly, true);
});

test('scheduling a running download inside its window does not interrupt it', async () => {
  const machine = createConsole();
  machine.now = START + HOUR;
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');

  queue.schedule(id, once);
  await pauseTest(30);
  assert.equal(machine.transfers.length, 1);
  machine.now = STOP;

  const job = await waitForState(queue, id, 'paused');
  assert.equal(job.scheduleOutcome, 'stopped');
});

test('a schedule leaves the choice of where to download as the player made it', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);

  queue.clearSchedule(id);

  assert.equal(jobOf(queue, id).streamMode, undefined);
});

test('the console stays awake for the first night, rests after it and is held again from two hours before', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  assert.equal(machine.power.at(-1), true);
  assert.equal(queue.awake, false, 'a waiting download must not block an update of the service');
  assert.equal(queue.needsConsoleAwake, true);
  machine.now = START;
  await waitForState(queue, id, 'downloading');

  machine.now = STOP;
  await waitForState(queue, id, 'scheduled');
  await pauseTest(30);
  assert.equal(machine.power.at(-1), false);
  machine.now = START + DAY - 2 * HOUR;
  await pauseTest(30);

  assert.equal(machine.power.at(-1), true);
});

test('a multi-part download asks for a new link for the part it goes on with', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const partFrom = (number) => ({number, sources: [{url: `https://example.com/set.part${number}.rar`}]});
  const release = {id: 'set', filename: 'set', format: 'rar', parts: [partFrom(1), partFrom(2)]};
  const id = queue.enqueue({id: 'PPSA00009', title: 'Set'}, release, '/data');
  await waitForState(queue, id, 'downloading');
  queue.schedule(id, once);
  await waitForState(queue, id, 'scheduled');
  const resolvedBefore = machine.resolved;

  machine.now = START;
  await waitForState(queue, id, 'downloading');

  assert.equal(machine.resolved, resolvedBefore + 1);
});

test('a paused or failed download can be scheduled, and its old error goes', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');
  machine.transfers.at(-1).fail('HTTP 500');
  await waitForState(queue, id, 'failed');

  queue.schedule(id, once);

  assert.equal(jobOf(queue, id).state, 'scheduled');
  assert.equal(jobOf(queue, id).error, '');
  const saved = JSON.parse(machine.files.get(QUEUE_FILE));
  assert.equal(saved.jobs[0].state, 'scheduled');
});

test('a second night that passes unused is announced as missed', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  machine.now = START;
  await waitForState(queue, id, 'downloading');
  machine.now = STOP;
  await waitForState(queue, id, 'scheduled');
  assert.equal(machine.notices.length, 0);

  machine.now = STOP + DAY;
  await pauseTest(30);

  assert.equal(machine.notices.length, 1);
  assert.equal(jobOf(queue, id).schedule.startsAt, START + 2 * DAY);
});

test('one waiting download keeps the console awake beside others that do not', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const paused = addGame(queue, 1);
  await waitForState(queue, paused, 'downloading');
  queue.pause(paused);
  await waitForState(queue, paused, 'paused');
  const waiting = addGame(queue, 2);
  await waitForState(queue, waiting, 'downloading');

  queue.schedule(waiting, once);
  await waitForState(queue, waiting, 'scheduled');

  assert.equal(queue.needsConsoleAwake, true);
});

test('a check with nothing to do does not write the queue file', async () => {
  const machine = createConsole();
  await scheduledGame(machine, once);
  await pauseTest(20);
  const {writeFile} = machine.fs;
  let writes = 0;
  machine.fs.writeFile = (path, text) => { writes++; writeFile(path, text); };

  await pauseTest(40);

  assert.equal(writes, 0);
});

test('a finished download says it cannot be scheduled', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  const saved = JSON.parse(machine.files.get(QUEUE_FILE));
  const refusalIn = (state) => {
    const restarted = createConsole();
    saved.jobs[0].state = state;
    delete saved.jobs[0].schedule;
    restarted.files.set(QUEUE_FILE, JSON.stringify(saved));
    const restartedQueue = startQueue(restarted);
    let message = '';
    try { restartedQueue.schedule(id, once); } catch (error) { message = error.publicMessage; }
    return message;
  };

  assert.match(refusalIn('downloaded'), /cannot be scheduled now/);
  assert.equal(jobOf(queue, id).state, 'scheduled');
});

test('the log gives the console clock and zone, east or west, and says when the zone is unknown', async () => {
  const machine = createConsole();
  const east = await scheduleLogOf(async () => startQueue(machine, {utcOffset: () => 120}));
  const west = await scheduleLogOf(async () => startQueue(machine, {utcOffset: () => -300}));
  const unknown = await scheduleLogOf(async () => startQueue(machine, {utcOffset: () => { throw new Error('no clock'); }}));

  assert.match(east[0], /console clock 2026-12-28 00:00 \(UTC\+120 min\)/);
  assert.match(west[0], /console clock 2026-12-27 17:00 \(UTC-300 min\)/);
  assert.equal(unknown[0], 'console time zone not read, using UTC: no clock');
});

test('a damaged schedule on a download that was running lets it go on as one without a schedule', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');
  const saved = JSON.parse(machine.files.get(QUEUE_FILE));
  saved.jobs[0].schedule = {startsAt: 'soon'};
  const restarted = createConsole();
  restarted.now = STOP + DAY;
  restarted.files.set(QUEUE_FILE, JSON.stringify(saved));

  const job = await waitForState(startQueue(restarted), id, 'downloading');

  assert.equal(job.schedule, undefined);
});

test('downloads without a schedule are not reported when the scheduler starts', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');
  queue.pause(id);
  await waitForState(queue, id, 'paused');
  const restarted = createConsole();
  restarted.files.set(QUEUE_FILE, machine.files.get(QUEUE_FILE));

  const lines = await scheduleLogOf(async () => startQueue(restarted));

  assert.equal(lines.length, 1);
});

test('a missed window and a stop while waiting for a turn are saved, for a restart right after', async () => {
  const machine = createConsole();
  const {queue, id: missed} = await scheduledGame(machine, once);
  const savedStateOf = (id) => JSON.parse(machine.files.get(QUEUE_FILE)).jobs.find((job) => job.id === id).state;
  const running = addGame(queue, 2);
  await waitForState(queue, running, 'downloading');
  machine.now = START;
  await waitForState(queue, missed, 'queued');

  machine.now = STOP;
  await waitForState(queue, missed, 'paused');
  assert.equal(savedStateOf(missed), 'paused');
  queue.schedule(missed, {startsAt: STOP + HOUR, stopsAt: STOP + 2 * HOUR, repeatsNightly: false});
  machine.now = STOP + 3 * HOUR;
  await waitForState(queue, missed, 'paused');

  assert.equal(savedStateOf(missed), 'paused');
});

test('a drive that is not there yet keeps its download scheduled until it is back', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  const {stat} = machine.fs;
  machine.fs.stat = (path) => path === '/data' ? null : stat(path);
  machine.now = START;
  await pauseTest(30);
  assert.equal(jobOf(queue, id).state, 'scheduled');
  assert.equal(jobOf(queue, id).schedule.startsAt, START);

  machine.fs.stat = stat;

  await waitForState(queue, id, 'downloading');
});

test('a pause for an update keeps the schedule and starts nothing before the service stops', async () => {
  const machine = createConsole();
  const {queue, id: running} = await scheduledGame(machine, nightly);
  const waiting = addGame(queue, 2);
  await waitForState(queue, waiting, 'downloading');
  queue.schedule(waiting, nightly);
  await waitForState(queue, waiting, 'scheduled');
  machine.now = START;
  await waitForState(queue, running, 'downloading');
  await waitForState(queue, waiting, 'queued');

  queue.pause(running, {keepSchedule: true});
  queue.pause(waiting, {keepSchedule: true});
  await waitForState(queue, running, 'scheduled');
  await pauseTest(40);

  assert.equal(queue.awake, false);
  assert.equal(jobOf(queue, running).state, 'scheduled');
  assert.equal(jobOf(queue, waiting).state, 'scheduled');
  machine.now = START + 2 * 60e3;
  await waitForState(queue, running, 'downloading');
});

test('a scheduled download that never got its turn is announced as missed', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  const endless = addGame(queue, 2);
  await waitForState(queue, endless, 'downloading');
  machine.now = START;
  await waitForState(queue, id, 'queued');

  machine.now = STOP;
  const job = await waitForState(queue, id, 'paused');

  assert.equal(job.scheduleOutcome, 'missed');
  assert.equal(machine.notices.length, 1);
});

test('a download that only waits for its install or needs a restart cannot be scheduled', async () => {
  const machine = createConsole();
  const {id} = await scheduledGame(machine, once);
  const saved = JSON.parse(machine.files.get(QUEUE_FILE));
  delete saved.jobs[0].schedule;
  const refused = [
    {state: 'paused', install: true},
    {state: 'failed', error: 'partial file has no matching durable checkpoint'},
    {state: 'failed', error: 'Its partial files were deleted. Restart to download it again, or remove it.'}
  ];
  for (const fields of refused) {
    const restarted = createConsole();
    const job = {...saved.jobs[0], ...fields};
    restarted.files.set(QUEUE_FILE, JSON.stringify({...saved, jobs: [job]}));
    const queue = startQueue(restarted);

    assert.throws(() => queue.schedule(id, once), (error) => Boolean(error.publicMessage), JSON.stringify(fields));

    assert.equal(jobOf(queue, id).error, fields.error ?? '');
  }
});

test('a schedule that could not be saved is told to the player', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');
  queue.pause(id);
  await waitForState(queue, id, 'paused');
  machine.fs.writeFile = () => { throw new Error('No space left on device'); };

  assert.throws(() => queue.schedule(id, once), (error) => /not saved.*No space left/.test(error.publicMessage));
});

test('a source that asks for the browser at night tells the player', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  machine.resolve = () => { throw new Error('Browser verification required.'); };

  machine.now = START;
  const job = await waitForState(queue, id, 'awaiting-browser');

  await pauseTest(30);
  assert.equal(job.state, 'awaiting-browser');
  assert.equal(machine.notices.length, 1);
});

const MINUTE = 60e3;

async function failingGame(times, message) {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, times);
  machine.now = START;
  await waitForState(queue, id, 'downloading');
  machine.transfers.at(-1).fail(message);
  return {machine, queue, id};
}

for (const message of ['server answered HTTP 503', 'server answered HTTP 429', "Couldn't connect to server", 'Timeout was reached', 'Transferred a partial file'])
  test(`a failure that can pass (${message}) is tried again two minutes later, with the same link and what is downloaded`, async () => {
    const {machine, queue, id} = await failingGame(once, message);
    const waiting = await waitForState(queue, id, 'scheduled');
    const resolvedBefore = machine.resolved;
    assert.equal(waiting.written, 100);
    assert.equal(machine.notices.length, 0, 'nobody is woken for a failure that can pass');
    await pauseTest(30);
    assert.equal(jobOf(queue, id).state, 'scheduled', 'not before its time');

    machine.now = START + 2 * MINUTE;
    await waitForState(queue, id, 'downloading');

    assert.equal(machine.resolved, resolvedBefore);
    assert.ok(machine.files.has('/data/downloads/files/game-1.pkg.part'));
  });

test('tries that bring nothing are two, four, eight, then every sixteen minutes apart, until the stop time', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
  for (const minutes of [2, 4, 8, 16, 16, 16]) {
    const {schedule} = await waitForState(queue, id, 'scheduled');
    assert.equal(schedule.retryAt, machine.now + minutes * MINUTE);
    machine.now = schedule.retryAt;
    await waitForState(queue, id, 'downloading');
    machine.transfers.at(-1).fail('server answered HTTP 503');
  }
  await waitForState(queue, id, 'scheduled');
  assert.equal(machine.notices.length, 0);
});

test('a try that brought bytes starts the waits over', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
  machine.now = (await waitForState(queue, id, 'scheduled')).schedule.retryAt;
  await waitForState(queue, id, 'downloading');
  machine.transfers.at(-1).fail('server answered HTTP 503');
  machine.now = (await waitForState(queue, id, 'scheduled')).schedule.retryAt;
  await waitForState(queue, id, 'downloading');
  machine.transfers.at(-1).report('downloading', 2000);
  machine.transfers.at(-1).fail('server answered HTTP 503');

  const {schedule} = await waitForState(queue, id, 'scheduled');

  assert.equal(schedule.retryAt, machine.now + 2 * MINUTE);
});

test('a download scheduled once that still fails at its stop time is paused with its error, and told', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
  await waitForState(queue, id, 'scheduled');

  machine.now = STOP;
  const job = await waitForState(queue, id, 'paused');

  assert.equal(job.error, 'server answered HTTP 503');
  assert.equal(job.schedule, undefined);
  assert.equal(machine.notices.length, 1);
});

test('a nightly download that still fails at its stop time is told and tried the next night', async () => {
  const {machine, queue, id} = await failingGame(nightly, 'server answered HTTP 503');
  await waitForState(queue, id, 'scheduled');

  machine.now = STOP;
  await pauseTest(30);

  const {schedule} = jobOf(queue, id);
  assert.equal(schedule.startsAt, START + DAY);
  assert.equal(schedule.retryAt, undefined);
  assert.equal(machine.notices.length, 1);
  machine.now = START + DAY;
  await waitForState(queue, id, 'downloading');
});

test('a failure with no time left for another try ends the hours at once', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  machine.now = STOP - 30e3;
  await waitForState(queue, id, 'downloading');

  machine.transfers.at(-1).fail('server answered HTTP 503');
  const job = await waitForState(queue, id, 'paused');

  assert.equal(job.error, 'server answered HTTP 503');
  assert.equal(machine.notices.length, 1);
});

test('a dead link is asked for anew three times, then the player is told', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 404');
  for (let retry = 1; retry <= 2; retry++) {
    machine.now = (await waitForState(queue, id, 'scheduled')).schedule.retryAt;
    await waitForState(queue, id, 'downloading');
    machine.transfers.at(-1).fail('server answered HTTP 404');
  }

  const job = await waitForState(queue, id, 'failed');

  assert.equal(job.schedule, undefined);
  assert.equal(machine.notices.length, 1);
});

for (const message of ['write partial file: No space left on device', 'SHA-256 mismatch', 'server changed the resource (ETag, Last-Modified or size differ)', 'storage disconnected or changed; reconnect the original drive before resuming'])
  test(`a failure that cannot pass (${message}) waits for the player`, async () => {
    const {machine, queue, id} = await failingGame(nightly, message);

    const job = await waitForState(queue, id, 'failed');

    assert.equal(job.schedule, undefined);
    assert.equal(machine.notices.length, 1);
  });

test('a restart during a wait keeps the time of the next try', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
  await waitForState(queue, id, 'scheduled');
  const restarted = createConsole();
  restarted.now = START + 30e3;
  restarted.files.set(QUEUE_FILE, machine.files.get(QUEUE_FILE));
  const queueAfter = startQueue(restarted);
  await pauseTest(30);
  assert.equal(jobOf(queueAfter, id).state, 'scheduled');

  restarted.now = START + 2 * MINUTE;

  await waitForState(queueAfter, id, 'downloading');
});

test('pausing by hand during a wait ends the tries', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
  await waitForState(queue, id, 'scheduled');

  queue.pause(id);
  machine.now = START + HOUR;
  await pauseTest(30);

  assert.equal(jobOf(queue, id).state, 'paused');
  assert.equal(jobOf(queue, id).schedule, undefined);
});

test('a download without a schedule that fails is not tried again', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');

  machine.transfers.at(-1).fail('server answered HTTP 503');
  await waitForState(queue, id, 'failed');
  machine.now += HOUR;
  await pauseTest(30);

  assert.equal(jobOf(queue, id).state, 'failed');
  assert.equal(machine.notices.length, 1);
});

test('the log tells a failure in the hours and the try after it', async () => {
  const lines = await scheduleLogOf(async () => {
    const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
    await waitForState(queue, id, 'scheduled');
    machine.now = START + 2 * MINUTE;
    await waitForState(queue, id, 'downloading');
  });

  assert.match(lines.at(-2), /failed: server answered HTTP 503; trying again at 2026-12-28 01:02$/);
  assert.match(lines.at(-1), /trying again, downloading until 2026-12-28 07:00$/);
});

test('a scheduled download whose files could not be deleted stays paused and does not start at night', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  machine.fs.removeAsync = async () => { throw new Error('Input/output error'); };

  await assert.rejects(queue.cancel(id));
  machine.now = START;
  await pauseTest(30);

  assert.equal(jobOf(queue, id).state, 'paused');
  assert.equal(jobOf(queue, id).schedule, undefined);
});

test('a scheduled download whose partial files were deleted is paused and waits for the player', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  machine.files.delete('/data/downloads/files/game-1.pkg.part');
  const release = {id: 'source-2', filename: 'game-2.pkg', url: 'https://example.com/2.pkg', format: 'pkg', sizeBytes: 4096};
  queue.enqueue({id: 'PPSA00002', title: 'Game 2'}, release, '/data');

  const job = jobOf(queue, id);

  assert.equal(job.state, 'paused');
  assert.equal(job.schedule, undefined);
  assert.match(job.error, /partial files were deleted/);
});

test('a schedule that could not be saved changes nothing: the transfer runs on without it', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');
  const {writeFile} = machine.fs;
  machine.fs.writeFile = () => { throw new Error('No space left on device'); };

  assert.throws(() => queue.schedule(id, once));
  machine.fs.writeFile = writeFile;
  await pauseTest(30);

  assert.equal(jobOf(queue, id).state, 'downloading');
  assert.equal(jobOf(queue, id).schedule, undefined);
});

test('new hours that could not be saved leave the old ones', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  machine.fs.writeFile = () => { throw new Error('No space left on device'); };

  assert.throws(() => queue.schedule(id, {startsAt: START + HOUR, stopsAt: STOP, repeatsNightly: true}));

  assert.equal(jobOf(queue, id).schedule.startsAt, START);
  assert.equal(jobOf(queue, id).state, 'scheduled');
});

async function writesDuring(machine, action) {
  const {writeFile} = machine.fs;
  let writes = 0;
  machine.fs.writeFile = (path, text) => { writes++; writeFile(path, text); };
  await action();
  machine.fs.writeFile = writeFile;
  return writes;
}

test('waiting for the next try or for a drive does not write the queue file at every check', async () => {
  const retrying = await failingGame(once, 'server answered HTTP 503');
  await waitForState(retrying.queue, retrying.id, 'scheduled');
  const withoutDrive = createConsole();
  await scheduledGame(withoutDrive, once);
  const {stat} = withoutDrive.fs;
  withoutDrive.fs.stat = (path) => path === '/data' ? null : stat(path);
  withoutDrive.now = START;

  const lines = await scheduleLogOf(async () => {
    assert.equal(await writesDuring(retrying.machine, () => pauseTest(40)), 0);
    assert.equal(await writesDuring(withoutDrive, () => pauseTest(40)), 0);
  });

  const driveLines = lines.filter((line) => line.endsWith('start time reached, waiting for its drive /data'));
  assert.equal(driveLines.length, 1, 'said once, not at every check');
});

test('a paused download without a schedule lets the console rest', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const id = addGame(queue, 1);
  await waitForState(queue, id, 'downloading');

  queue.pause(id);
  await waitForState(queue, id, 'paused');
  await pauseTest(20);

  assert.equal(queue.needsConsoleAwake, false);
});

test('the console stays awake between two tries', async () => {
  const {queue, id} = await failingGame(once, 'server answered HTTP 503');
  await waitForState(queue, id, 'scheduled');

  assert.equal(queue.needsConsoleAwake, true);
});

test('the notifications name the game and say what happened: missed, or failed', async () => {
  const missed = createConsole();
  const waiting = await scheduledGame(missed, once);
  missed.now = STOP;
  await waitForState(waiting.queue, waiting.id, 'paused');
  const failed = await failingGame(once, 'server answered HTTP 503');
  await waitForState(failed.queue, failed.id, 'scheduled');
  failed.machine.now = STOP;
  await waitForState(failed.queue, failed.id, 'paused');

  assert.equal(missed.notices[0].body, 'Game 1');
  assert.equal(missed.notices[0].title, t('downloads.schedule.missed'));
  assert.equal(failed.machine.notices[0].title, t('downloads.notice.failed'));
  assert.notEqual(missed.notices[0].title, '');
});

test('one dead link after many busy answers does not end the night', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
  for (const message of ['server answered HTTP 503', 'server answered HTTP 503', 'server answered HTTP 404', 'server answered HTTP 503', 'server answered HTTP 404']) {
    machine.now = (await waitForState(queue, id, 'scheduled')).schedule.retryAt;
    await waitForState(queue, id, 'downloading');
    machine.transfers.at(-1).fail(message);
  }

  await waitForState(queue, id, 'scheduled');

  assert.equal(machine.notices.length, 0);
});

test('a last try that is cut by the stop time before it brought bytes is told as failed', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
  machine.now = (await waitForState(queue, id, 'scheduled')).schedule.retryAt;
  await waitForState(queue, id, 'downloading');

  machine.now = STOP;
  const job = await waitForState(queue, id, 'paused');

  assert.equal(job.error, 'server answered HTTP 503');
  assert.equal(machine.notices.length, 1);
});

test('a try that brought bytes until the stop time is no failure', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
  machine.now = (await waitForState(queue, id, 'scheduled')).schedule.retryAt;
  await waitForState(queue, id, 'downloading');
  machine.transfers.at(-1).report('downloading', 2000);

  machine.now = STOP;
  const job = await waitForState(queue, id, 'paused');

  assert.equal(job.error, '');
  assert.equal(machine.notices.length, 0);
});

test('another drive at the same path does not cost a scheduled download its schedule', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  machine.files.delete('/data/downloads/files/game-1.pkg.part');
  const {stat} = machine.fs;
  machine.fs.stat = (path) => path === '/data' ? null : stat(path);
  const release = {id: 'source-2', filename: 'game-2.pkg', url: 'https://example.com/2.pkg', format: 'pkg', sizeBytes: 4096};

  queue.enqueue({id: 'PPSA00002', title: 'Game 2'}, release, '/data');

  assert.equal(jobOf(queue, id).state, 'scheduled');
  assert.equal(jobOf(queue, id).schedule.startsAt, START);
});

test('a source that is busy when it is asked for the link is asked again, not opened in the browser', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);
  machine.resolve = () => { throw Object.assign(new Error('Browser verification required.'), {isBusy: true}); };
  machine.now = START;
  const waiting = await waitForState(queue, id, 'downloading').catch(() => jobOf(queue, id));
  assert.equal(waiting.state, 'scheduled');
  assert.equal(waiting.schedule.retryAt, START + 2 * MINUTE);

  machine.resolve = null;
  machine.now = START + 2 * MINUTE;

  await waitForState(queue, id, 'downloading');
});

test('a part whose link its source gave is asked for anew, whatever the part before it needed', async () => {
  const machine = createConsole();
  const queue = startQueue(machine);
  const partFrom = (number) => ({number, sources: [{url: `https://example.com/set.part${number}.rar`}]});
  const id = queue.enqueue({id: 'PPSA00009', title: 'Set'}, {id: 'set', filename: 'set', format: 'rar', parts: [partFrom(1), partFrom(2)]}, '/data');
  await waitForState(queue, id, 'downloading');
  queue.pause(id);
  await waitForState(queue, id, 'paused');
  // As the queue file reads after part 1 came from the browser and part 2 is next.
  const saved = JSON.parse(machine.files.get(QUEUE_FILE));
  Object.assign(saved.jobs[0], {capturedLink: true, isLinkFromBrowser: true, partIndex: 1});
  Object.assign(saved.jobs[0].parts[0], {completed: true, written: 10});
  const restarted = createConsole();
  restarted.files.set(QUEUE_FILE, JSON.stringify(saved));
  restarted.files.set(saved.jobs[0].parts[0].destination, 'part');
  const queueAfter = startQueue(restarted);
  queueAfter.resume(id);
  await waitForState(queueAfter, id, 'downloading');

  assert.equal(jobOf(queueAfter, id).capturedLink, undefined);
  assert.equal(jobOf(queueAfter, id).isLinkFromBrowser, undefined);
});

test('a busy server is asked with the same link every time, and only a dead link is replaced', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
  const resolvedAtFirst = machine.resolved;
  for (const message of ['server answered HTTP 503', 'server answered HTTP 503', 'server answered HTTP 404']) {
    machine.now = (await waitForState(queue, id, 'scheduled')).schedule.retryAt;
    await waitForState(queue, id, 'downloading');
    assert.equal(machine.resolved, resolvedAtFirst);
    machine.transfers.at(-1).fail(message);
  }

  machine.now = (await waitForState(queue, id, 'scheduled')).schedule.retryAt;
  await waitForState(queue, id, 'downloading');

  assert.equal(machine.resolved, resolvedAtFirst + 1);
});

test('a player who chose four hours has the console held that long before a later night', async () => {
  const {setAwakeHours} = await import('./awake-hours.js');
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, nightly);
  setAwakeHours(4);
  machine.now = START;
  await waitForState(queue, id, 'downloading');
  machine.now = STOP;
  await waitForState(queue, id, 'scheduled');
  await pauseTest(30);
  assert.equal(machine.power.at(-1), false);

  machine.now = START + DAY - 4 * HOUR;
  await pauseTest(30);

  assert.equal(machine.power.at(-1), true);
  setAwakeHours(2);
});

test('a try that brought bytes and is cut just before the stop time is no failure', async () => {
  const {machine, queue, id} = await failingGame(once, 'server answered HTTP 503');
  machine.now = (await waitForState(queue, id, 'scheduled')).schedule.retryAt;
  await waitForState(queue, id, 'downloading');
  machine.transfers.at(-1).report('downloading', 2000);
  machine.now = STOP - 60e3;

  machine.transfers.at(-1).fail('server answered HTTP 503');
  const job = await waitForState(queue, id, 'paused');

  assert.equal(job.error, '');
  assert.equal(machine.notices.length, 0);
});

test('a download waiting for its start can be removed from its game page', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);

  queue.remove(id);

  assert.equal(jobOf(queue, id), undefined);
});

test('restarting a download waiting for its start begins it over now, without its schedule', async () => {
  const machine = createConsole();
  const {queue, id} = await scheduledGame(machine, once);

  await queue.restart(id);
  const job = await waitForState(queue, id, 'downloading');

  assert.equal(job.schedule, undefined);
});
