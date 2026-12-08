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

test('the torrent wrapper submits only the documented commands and reads progress', () => {
  const calls = [];
  const torrents = [{hash_string: '0123456789000000000000000000000000000000', status: 4, percent_done: .5}];
  globalThis.__ps5ReactNative = {torrent: {
    available: true,
    submit: (...args) => calls.push(args),
    snapshot: () => ({busy: false, error: '', json: JSON.stringify({result: {torrents}})}),
  }};
  try {
    const hash = torrents[0].hash_string;
    const magnet = `magnet:?xt=urn:btih:${hash}`;
    assert.equal(Torrents.available, true);
    Torrents.open();
    Torrents.add(magnet);
    Torrents.pause(hash);
    Torrents.resume(hash);
    assert.deepEqual(calls, [[0], [1, magnet], [2, hash], [3, hash]]);
    assert.deepEqual(Torrents.snapshot(), {busy: false, error: '', torrents});
  } finally {
    delete globalThis.__ps5ReactNative;
  }
});
