import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

const core = 'data:text/javascript,export const FileSystem = {exists: () => false};export const Packages = {};export const Platform = {OS: "desktop"};export const Notifications = {show() {}};';
register(`data:text/javascript,export async function resolve(specifier, context, next) { return specifier === '@ps5-react/core' ? {url: ${JSON.stringify(core)}, shortCircuit: true} : next(specifier, context); }`);
const {createServiceQueue} = await import('./remote-service.js');

function serviceQueue() {
  const requests = [];
  const control = {state: {jobs: []}, subscribe: () => () => {}, request: async (method, body) => { requests.push({method, body}); }};
  return {queue: createServiceQueue(control), requests};
}

test('a homebrew app stays marked as homebrew when the background service queues it', () => {
  const {queue, requests} = serviceQueue();
  const app = {id: 'homebrew:overdrive', titleId: 'PPSA99058', title: 'Overdrive', homebrew: {version: '0.9'}};
  queue.enqueue(app, {id: 'homebrew-0.9'}, '/data', {reinstall: true});
  const [game, , , options] = requests[0].body.values;
  assert.equal(Boolean(game.homebrew), true);
  assert.deepEqual(options, {reinstall: true});
});

test('a catalog game is sent to the background service as before', () => {
  const {queue, requests} = serviceQueue();
  queue.enqueue({id: 'PPSA02343', title: 'It Takes Two'}, {id: 'r1'}, '/data');
  assert.deepEqual(requests[0].body.values[0], {id: 'PPSA02343', title: 'It Takes Two'});
});

test('the list stays while the service is silent and follows it again when it answers', () => {
  let listener;
  const control = {state: null, subscribe: next => { listener = next; next(control.state); return () => {}; }};
  const report = state => { control.state = state; listener(state); };
  const queue = createServiceQueue(control), seen = [];
  queue.subscribe(jobs => seen.push(jobs.map(job => job.id)));
  report({awake: true, jobs: [{id: 'a'}, {id: 'b'}]});
  report(null);
  assert.deepEqual(queue.snapshot().map(job => job.id), ['a', 'b']);
  assert.equal(queue.awake, false);
  assert.throws(() => createServiceQueue({state: null, ensure: async () => {}}).enqueue({id: 'g'}, {id: 'r'}, '/data'), /starting/);
  report({awake: true, jobs: [{id: 'b'}]});
  report({awake: false, jobs: []});
  report(null);
  assert.deepEqual(seen, [[], ['a', 'b'], ['a', 'b'], ['b'], [], []]);
});

/** A service whose status the test reports, and whose answers it holds. */
function reporting() {
  const listeners = new Set(), requests = [];
  const control = {
    state: null, subscribe: next => { listeners.add(next); next(control.state); return () => listeners.delete(next); },
    request: (method, body) => new Promise((resolve, reject) => requests.push({method, values: body.values, resolve, reject})),
  };
  const report = state => { control.state = state; for (const listener of listeners) listener(state); };
  return {queue: createServiceQueue(control), requests, report};
}
const page = (id, more = {}) => ({id, state: 'queued', captureState: 'waiting', captureBuiltIn: true, ...more});

test('circle closes the page at once, before the service answers and while it is silent', () => {
  for (const silent of [false, true]) {
    const {queue, requests, report} = reporting(), seen = [];
    report({jobs: [page('a'), page('b')]});
    queue.subscribe(jobs => seen.push(jobs.map(job => Boolean(job.captureState))));
    if (silent) report(null);
    queue.cancelBrowserCapture('a', {hide: true});
    assert.deepEqual(seen.at(-1), [false, true]);
    assert.equal(queue.snapshot()[0].captureBuiltIn, undefined);
    assert.deepEqual(requests.map(({method, values}) => ({method, values})), [{method: 'queue.cancelBrowserCapture', values: ['a', {hide: true}]}]);
    report({jobs: [page('a', {bytes: 1}), page('b')]});
    assert.deepEqual(seen.at(-1), [false, true]);
    report({jobs: [{id: 'a', state: 'queued'}, page('b')]});
    // The service has closed it: the next page is a new one.
    report({jobs: [page('a'), page('b')]});
    assert.deepEqual(seen.at(-1), [true, true]);
  }
});

test('a page closed here shows again once it is asked for', async () => {
  const {queue, requests, report} = reporting();
  report({jobs: [page('a')]});
  queue.cancelBrowserCapture('a', {hide: true}).catch(() => {});
  requests[0].reject(new Error('no answer'));
  const opening = queue.openBrowser('a');
  assert.equal(queue.snapshot()[0].captureState, undefined);
  requests[1].resolve(null);
  await opening;
  await null;
  assert.equal(queue.snapshot()[0].captureState, 'waiting');
});

test('a capture cancelled without being closed stays until the service says otherwise', () => {
  const {queue, requests, report} = reporting();
  report({jobs: [page('a')]});
  queue.cancelBrowserCapture('a');
  assert.equal(queue.snapshot()[0].captureState, 'waiting');
  assert.deepEqual(requests[0].values, ['a']);
});

test('a job that did not change stays the same object', () => {
  const {queue, report} = reporting();
  report({jobs: [{id: 'a', bytes: 1}, {id: 'b', bytes: 1}]});
  const [a, b] = queue.snapshot();
  assert.equal(queue.snapshot(), queue.snapshot());
  report({jobs: [{id: 'b', bytes: 1}, {id: 'a', bytes: 2}]});
  const after = queue.snapshot();
  assert.equal(after[0], b);
  assert.notEqual(after[1], a);
  assert.deepEqual(after[1], {id: 'a', bytes: 2});
});
