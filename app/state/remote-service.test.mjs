import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createServiceClient} = await import('./remote-service.js');
const {createDiagnostics} = await import('../../remote/diagnostics.js');

const IPC = '/data/ps5-react/PPSA99058/service/ipc';
const NEW = 'new-build-identity';
const OLD = 'old-build-identity';

/** A fake console where an older service answers the mailbox the way remote/service/main.js does. */
function world({running: current = OLD, jobs = [], installing = false, started = NEW, stopError = '', silentStop = false} = {}) {
  const files = new Map([['/app0/overdrive-service.receipt.json', JSON.stringify({identity: NEW})]]);
  const sent = [], notices = [], events = [];
  let clock = 1_000_000, running = {identity: current, jobs: jobs.map((job) => ({...job}))}, starts = 0;
  const fs = {
    mkdir() {}, chmod() {}, readFile(path) { if (!files.has(path)) throw new Error('Missing'); return files.get(path); },
    writeFile: (path, text) => files.set(path, text), rename: (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    remove: (path) => files.delete(path),
    readDir: () => [...files.keys()].filter((path) => path.startsWith(IPC + '/')).map((path) => ({name: path.slice(IPC.length + 1), isFile: true})),
  };
  const awake = () => installing || running.jobs.some((job) => ['queued', 'resolving', 'connecting', 'downloading', 'verifying', 'extracting', 'pausing'].includes(job.state));
  const publish = (extra = {}) => files.set(IPC + '/status.json', JSON.stringify({protocol: 1, identity: running.identity, heartbeat: clock, awake: awake(), jobs: running.jobs, ...extra}));
  const respond = (id, value) => files.set(IPC + '/' + id + '.response', JSON.stringify({id, ...value}));
  /** One tick of whichever service is alive: answer requests, then beat. */
  const step = () => {
    if (!running) return;
    for (const path of [...files.keys()].filter((name) => name.endsWith('.request'))) {
      const request = JSON.parse(files.get(path));
      files.delete(path);sent.push({method: request.method, args: request.args});
      if (request.method === 'queue.pause') {
        const job = running.jobs.find((candidate) => candidate.id === request.args.values[0]);
        if (job) job.state = 'paused';
        respond(request.id, {ok: true, value: null});
      } else if (request.method === 'service.stop') {
        if (silentStop) continue;
        if (awake()) respond(request.id, {ok: false, error: 'Pause active downloads before stopping the service.'});
        else if (stopError) respond(request.id, {ok: false, error: stopError});
        else {respond(request.id, {ok: true, value: {ok: true}});publish({heartbeat: 0, stopped: true, awake: false});running = null;return;}
      }
    }
    publish();
  };
  publish();
  const packages = {startService: async () => {starts++;running = {identity: started, jobs: []};publish();}};
  const client = createServiceClient({
    fs, packages, notify: (message) => notices.push(message), now: () => clock,
    sleep: async (ms) => {clock += ms;step();},
    diagnostics: createDiagnostics('test', {write: (line) => events.push(JSON.parse(line)), now: () => clock}),
  });
  return {client, sent, notices, events, get starts() {return starts;}, get running() {return running;}};
}
const methods = (w) => w.sent.map((request) => request.method);

test('an idle older service is stopped and the new one started', async () => {
  const w = world({jobs: [{id: 'a', state: 'paused'}, {id: 'b', state: 'downloaded'}]});
  try {
    await w.client.ensure();
    assert.deepEqual(methods(w), ['service.stop']);
    assert.equal(w.starts, 1);
    assert.equal(w.client.state.identity, NEW);
    assert.deepEqual(w.notices, []);
    assert.deepEqual(w.events.filter((e) => e.event.startsWith('service.')).map((e) => e.event), ['service.replacing', 'service.replaced']);
  } finally {w.client.dispose();}
});

test('a busy older service has its active jobs paused, is stopped, and the user is told once', async () => {
  const w = world({jobs: [{id: 'a', state: 'downloading'}, {id: 'b', state: 'extracting'}, {id: 'c', state: 'paused'}, {id: 'd', state: 'installed'}]});
  try {
    await Promise.all([w.client.ensure(), w.client.ensure()]);
    assert.deepEqual(w.sent.filter((r) => r.method === 'queue.pause').map((r) => r.args.values[0]), ['a', 'b']);
    assert.ok(w.sent.filter((r) => r.method === 'queue.pause').every((r) => r.args.values[1].keepSchedule));
    assert.equal(methods(w).filter((method) => method === 'service.stop').length, 1);
    assert.ok(methods(w).lastIndexOf('queue.pause') < methods(w).indexOf('service.stop'));
    assert.equal(w.starts, 1);
    assert.deepEqual(w.notices, ['Overdrive updated its background service. Resume your paused downloads in Downloads.']);
  } finally {w.client.dispose();}
});

test('an older service that stays busy is left alone and the user is told to wait', async () => {
  const w = world({installing: true});
  try {
    await assert.rejects(w.client.ensure(), /An older Overdrive service is still busy\. Wait for it to finish, then reopen Overdrive\.$/);
    assert.deepEqual(methods(w), []);
    assert.equal(w.starts, 0);
    await assert.rejects(w.client.ensure(), /still busy/);
    assert.equal(w.starts, 0);
  } finally {w.client.dispose();}
});

test('queued jobs are paused too, since the older service counts them as busy', async () => {
  const w = world({jobs: [{id: 'q', state: 'queued'}]});
  try {
    await w.client.ensure();
    assert.deepEqual(w.sent.filter((r) => r.method === 'queue.pause').map((r) => r.args.values[0]), ['q']);
    assert.equal(w.starts, 1);
  } finally {w.client.dispose();}
});

test('downloads paused before the older service turned out to be busy are named in the message', async () => {
  const w = world({installing: true, jobs: [{id: 'a', state: 'downloading'}]});
  try {
    await assert.rejects(w.client.ensure(), /An older Overdrive service is still busy\. Wait for it to finish, then reopen Overdrive and resume your paused downloads in Downloads\.$/);
    assert.equal(w.starts, 0);
  } finally {w.client.dispose();}
});

test('a mismatch that survives one replacement throws the original message instead of looping', async () => {
  const w = world({started: OLD});
  try {
    await assert.rejects(w.client.ensure(), /A different Overdrive service is running\. Restart your PS5, then reopen Overdrive\./);
    await assert.rejects(w.client.ensure(), /A different Overdrive service is running/);
    assert.equal(methods(w).filter((method) => method === 'service.stop').length, 1);
    assert.equal(w.starts, 1);
  } finally {w.client.dispose();}
});

test('a refused stop asks the user to wait rather than to pause downloads the app cannot reach', async () => {
  const w = world({stopError: 'Pause active downloads before stopping the service.'});
  try {
    await assert.rejects(w.client.ensure(), /An older Overdrive service is still busy\. Wait for it to finish, then reopen Overdrive\.$/);
    assert.equal(w.starts, 0);
  } finally {w.client.dispose();}
});

test('a stop that is never answered fails instead of starting a second service', async () => {
  const w = world({silentStop: true});
  try {
    await assert.rejects(w.client.ensure(), /did not stop/);
    assert.equal(w.starts, 0);
  } finally {w.client.dispose();}
});

test('a matching identity is used as is', async () => {
  const w = world({running: NEW});
  try {
    await w.client.ensure();
    assert.deepEqual(methods(w), []);
    assert.equal(w.starts, 0);
    assert.deepEqual(w.notices, []);
  } finally {w.client.dispose();}
});
