import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {titleDir, stateDir} = await import('./state-dir.js');

// The console gives a title /download0 for the run and throws it away when the app closes, so
// settings saved there were gone on the next launch (the TorBox key came back empty). What has
// to outlive the app goes to the title's folder on the console's disk, where the queue and the
// image cache already are.
test('the state lives on the console disk, not in the sandbox', () => {
  assert.equal(titleDir('ps5'), '/data/ps5-react/PPSA99058');
  assert.equal(stateDir('ps5'), '/data/ps5-react/PPSA99058/overdrive');
  assert.notEqual(stateDir('ps5'), '/download0/overdrive');
});

test('the desktop preview keeps its own data folder', () => {
  assert.equal(titleDir('desktop', '/tmp/preview'), '/tmp/preview');
  assert.equal(stateDir('desktop', '/tmp/preview'), '/tmp/preview/overdrive');
});
