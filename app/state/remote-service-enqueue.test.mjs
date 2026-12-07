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
