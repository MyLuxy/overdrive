import test from 'node:test';
import assert from 'node:assert/strict';
import { decideRoute, hostFor, isDirectFile } from '../lib/route.mjs';

const options = { torboxKey: 'key', hosters: [{ domains: ['files.example'], per_link_size_limit: 100 }] };
test('direct extensions override supported host routing', () => {
  for (const ext of ['pkg', 'ffpkg', 'ffpfs', 'exfat', 'zip', '7z', 'rar', 'tar', 'tar.zst', 'tar.gz', 'tar.xz']) {
    const url = `https://FILES.EXAMPLE/game.${ext.toUpperCase()}?download=1`;
    assert.equal(hostFor(url), 'files.example');
    assert.equal(isDirectFile(url), true);
    assert.equal(decideRoute({ url }, options), 'Direct');
  }
});
test('archive and release asset paths are direct', () => {
  assert.equal(isDirectFile('https://archive.org/download/item/game'), true);
  assert.equal(isDirectFile('https://github.com/org/repo/releases/download/v1/game'), true);
  assert.equal(isDirectFile('https://archive.org/details/file'), false);
  assert.equal(isDirectFile('https://example.org/?name=game.pkg'), false);
});
test('host, known limits and key determine fallback route', () => {
  const url = 'https://sub.files.example/link';
  for (const sizeBytes of [null, 99, 100]) assert.equal(decideRoute({ url, sizeBytes }, options), 'TorBox');
  assert.equal(decideRoute({ url, sizeBytes: 101 }, options), 'Direct');
  assert.equal(decideRoute({ url }, { ...options, torboxKey: '' }), 'Direct');
  assert.equal(decideRoute({ url: 'https://notfiles.example/link' }, options), 'Direct');
});
