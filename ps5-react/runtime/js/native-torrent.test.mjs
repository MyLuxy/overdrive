// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {Torrents} from './native.js';

test('hosts without a torrent engine do not accept jobs', () => {
  globalThis.__ps5ReactNative = {torrent: {available: false}};
  try {
    assert.equal(Torrents.available, false);
    assert.throws(() => Torrents.open(), /not available/);
  } finally {
    delete globalThis.__ps5ReactNative;
  }
});

test('the torrent wrapper submits the documented commands and reads progress and preview', () => {
  const calls = [];
  const torrents = [{hash_string: '0123456789000000000000000000000000000000', status: 4, percent_done: .5}];
  const preview = {status: 'ready', files: [{name: 'test.bin', length: 100}]};
  const state = {busy: false, error: '', json: JSON.stringify({result: {torrents}})};
  globalThis.__ps5ReactNative = {torrent: {
    available: true,
    submit: (...args) => calls.push(args),
    snapshot: () => state,
  }};
  try {
    const hash = torrents[0].hash_string;
    const magnet = `magnet:?xt=urn:btih:${hash}`;
    assert.equal(Torrents.available, true);
    Torrents.open();
    Torrents.add(magnet);
    Torrents.pause(hash);
    Torrents.resume(hash);
    Torrents.preview(magnet);
    Torrents.cancelPreview();
    Torrents.downloadPreview(hash);
    assert.deepEqual(calls, [[0], [1, magnet], [2, hash], [3, hash], [4, magnet], [5], [6, hash]]);
    assert.deepEqual(Torrents.snapshot(), {busy: false, error: '', torrents, preview: null});
    state.preview = JSON.stringify(preview);
    assert.deepEqual(Torrents.snapshot(), {busy: false, error: '', torrents, preview});
  } finally {
    delete globalThis.__ps5ReactNative;
  }
});
