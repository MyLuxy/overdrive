import assert from 'node:assert/strict';
import test from 'node:test';
import {Packages} from './native.js';

test('package proxy forwards origin headers only to a capable native host', () => {
  const calls = [];
  globalThis.__ps5ReactNative = {packages: {proxyHeaders: true, proxy: (...args) => {calls.push(args); return {token: 't'};}}};
  try {
    assert.deepEqual(Packages.proxy({url: 'https://cdn.example/game.pkg', total: 4096, headers: {Cookie: 'session=private'}}), {token: 't'});
    assert.deepEqual(calls[0], ['https://cdn.example/game.pkg', 4096, '', '', 0, 'Cookie: session=private\n']);
    globalThis.__ps5ReactNative.packages.proxyHeaders = false;
    assert.throws(() => Packages.proxy({url: 'https://cdn.example/game.pkg', total: 4096, headers: {Cookie: 'private'}}), /cannot forward origin headers/);
    assert.equal(calls.length, 1);
    Packages.proxy({url: 'https://cdn.example/game.pkg', total: 4096});
    assert.equal(calls.length, 2);
  } finally {delete globalThis.__ps5ReactNative;}
});

test('package proxy rejects header injection before crossing the native boundary', () => {
  globalThis.__ps5ReactNative = {packages: {proxyHeaders: true, proxy: () => assert.fail('invalid headers reached the host')}};
  try {
    for (const headers of [{Cookie: 'a\r\nHost: evil'}, {'Cookie\nHost': 'a'}])
      assert.throws(() => Packages.proxy({url: 'https://cdn.example/game.pkg', total: 4096, headers}), /invalid origin header/);
  } finally {delete globalThis.__ps5ReactNative;}
});

test('package proxy serves a file only on a host that advertises it', () => {
  const calls = [];
  globalThis.__ps5ReactNative = {packages: {proxyFiles: true, proxy: (...args) => {calls.push(args); return {token: 't'};}}};
  try {
    assert.equal(Packages.proxyFiles, true);
    Packages.proxy({path: '/mnt/ext1/downloads/game.pkg', total: 4096, file: 'game.pkg'});
    assert.deepEqual(calls[0], ['/mnt/ext1/downloads/game.pkg', 4096, 'game.pkg', '', 0, '']);
    delete globalThis.__ps5ReactNative.packages.proxyFiles;
    assert.equal(Packages.proxyFiles, false);
    assert.throws(() => Packages.proxy({path: '/mnt/ext1/downloads/game.pkg', total: 4096}), /Packages\.proxy: this host cannot serve files/);
    assert.equal(calls.length, 1);
  } finally {delete globalThis.__ps5ReactNative;}
});
