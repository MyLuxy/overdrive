import assert from 'node:assert/strict';
import test from 'node:test';
import {PROVIDER_ENABLED, pausedFilter, pausedSource} from './paused-hosts.js';
import {createReleaseCache} from './release-cache.js';

test('FileKeeper is available', () => {
  assert.equal(PROVIDER_ENABLED.filekeeper, true);
  for (const provider of ['filekeeper', 'filekeeper.net', 'FileKeeper']) assert.equal(pausedFilter(provider), false, provider);
  for (const url of ['https://filekeeper.net/abcdefghijkl', 'https://link-vault.org/c/example#FileKeeper'])
    assert.equal(pausedSource({url}), false, url);
});

// Both off, whatever the shipped values are: the switch itself is what these tests check.
function withPaused(run) {
  const shipped = {...PROVIDER_ENABLED};
  Object.assign(PROVIDER_ENABLED, {filekeeper: false, datanodes: false});
  try { run(); } finally { Object.assign(PROVIDER_ENABLED, shipped); }
}

test('FileKeeper and both DataNodes domains are paused by one provider setting', () => withPaused(() => {
  for (const provider of ['filekeeper', 'filekeeper.net', 'FileKeeper', 'DataNodes', 'datanodes.to', 'datanodes.co'])
    assert.equal(pausedFilter(provider), true, provider);
  for (const host of ['filekeeper.net', 'www.filekeeper.net', 'datanodes.to', 'datanodes.co', 'dl3.datanodes.to'])
    assert.equal(pausedSource({url: `https://${host}/abcdefghijkl`}), true, host);
  assert.equal(pausedSource({provider: 'FileKeeper', url: 'https://edge01.fetchio.cc/f/token?sig=example'}), true);
  assert.equal(pausedSource({manifestUrl: 'https://filekeeper.net/manifest.json'}), true);
  for (const mirror of ['DataNodes', 'FileKeeper', 'Filek'])
    assert.equal(pausedSource({url: `https://link-vault.org/c/example#${mirror}`}), true);
  assert.equal(pausedSource({url: 'https://link-vault.org/c/example', label: 'Dump - Filek'}), true);
  assert.equal(pausedSource({url: 'https://filekeeper.net.evil.example/Game.7z'}), false);
}));

test('VikingFile and AkiraBox remain selectable', () => {
  for (const provider of ['vikingfile', 'akirabox']) assert.equal(pausedFilter(provider), false);
  for (const url of ['https://vikingfile.com/f/Ab01234567', 'https://vik1ngf1le.online/f/Ab01234567',
    'https://akirabox.com/abcdefghijkl/file', 'https://akirabox.to/abcdefghijkl/file'])
    assert.equal(pausedSource({url}), false, url);
});

test('provider switches restore the preserved source records and archive passwords', () => withPaused(() => {
  const records = [
    {id: 'filekeeper', provider: 'FileKeeper', format: '7z', url: 'https://filekeeper.net/abcdefghijkl', archivePassword: 'Exact-Pass!'},
    {id: 'datanodes', provider: 'DataNodes', format: '7z', url: 'https://datanodes.to/abcdefghijkl'},
    {id: 'viking', provider: 'VikingFile', format: '7z', url: 'https://vikingfile.com/f/Ab01234567'},
  ];
  const text = JSON.stringify(records);
  const path = 'data/releases/PPSA99900.json';
  assert.deepEqual(createReleaseCache(() => text)(path).map(r => r.id), ['viking']);
  try {
    PROVIDER_ENABLED.filekeeper = true;
    PROVIDER_ENABLED.datanodes = true;
    const restored = createReleaseCache(() => text)(path);
    assert.deepEqual(restored.map(r => r.id), ['filekeeper', 'datanodes', 'viking']);
    assert.equal(restored[0].archivePassword, 'Exact-Pass!');
    assert.equal(pausedFilter('datanodes'), false);
    assert.equal(pausedFilter('filekeeper'), false);
  } finally {
    PROVIDER_ENABLED.filekeeper = false;
    PROVIDER_ENABLED.datanodes = false;
  }
  assert.equal(JSON.stringify(records), text);
}));

test('Archive.org is off in the catalog, whatever its record calls it', () => {
  assert.equal(pausedFilter('archive.org'), true);
  for (const release of [
    {provider: 'archive.org', format: 'pkg', url: 'https://archive.org/download/item/game.pkg'},
    {provider: 'Archive.org', format: '7z', url: 'https://dn123.ca.archive.org/0/items/item/game.7z'},
    {provider: 'Archive.org'},
  ]) assert.equal(pausedSource(release), true, JSON.stringify(release));
  assert.equal(pausedSource({format: 'pkg', url: 'https://notarchive.org/game.pkg'}), false);
  assert.equal(pausedSource({format: 'pkg', url: 'https://archive.org.example.com/game.pkg'}), false);
});
