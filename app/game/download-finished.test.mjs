import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('../state/download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {finishedNow} = await import('./download-finished.js');

test('a download finishing while the page is open counts', () => {
  assert.equal(finishedNow({job: 'a', status: 'downloading'}, {job: 'a', status: 'downloaded'}), true);
  assert.equal(finishedNow({job: 'a', status: 'installing'}, {job: 'a', status: 'installed'}), true);
});

test('a page opened on a finished download does not count', () => {
  assert.equal(finishedNow({job: 'a', status: 'installed'}, {job: 'a', status: 'installed'}), false);
  assert.equal(finishedNow({job: 'a', status: 'downloaded'}, {job: 'a', status: 'installed'}), false);
});

test('switching to another release that is already finished does not count', () => {
  assert.equal(finishedNow({job: undefined, status: 'idle'}, {job: 'b', status: 'downloaded'}), false);
  assert.equal(finishedNow({job: 'a', status: 'downloading'}, {job: 'b', status: 'installed'}), false);
});
