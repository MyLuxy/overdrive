import test from 'node:test';
import assert from 'node:assert/strict';
import { createTorrentSearch, magnetFrom, parseApibay, parseTorbt, TRACKERS } from '../lib/sources.mjs';
const hash = 'ab'.repeat(20), source = { id: 'test', name: 'Fixture' };

test('API filtering drops PC results, invalid hashes and wrong categories', () => {
  const row = { name: 'A Game PPSA12345', category: '403', info_hash: hash, size: '32', seeders: '5', leechers: '2' };
  const parsed = parseApibay([row, { ...row, name: 'A Game PPSA12345 PC' }, { ...row, info_hash: 'bad' },
    { ...row, info_hash: '0'.repeat(40) }, { ...row, category: '404' }, { ...row, category: undefined }], source);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], { hash, title: row.name, size: 32, seeds: 5, peers: 2, magnet: magnetFrom(hash, row.name), source: source.id, sourceName: source.name });
});
test('HTML parsing extracts title, size and magnet', () => {
  const [item, ...rest] = parseTorbt(`<a href="/magnet/${hash}">Game &amp; More PPSA12345</a>\n<div class="size">5.3 GB</div><a href="/magnet/${hash}">Game Steam</a><div>1 GB</div>`, source);
  assert.equal(rest.length, 0);
  assert.equal(item.title, 'Game & More PPSA12345');
  assert.equal(item.size, Math.round(5.3 * 1024 ** 3));
  assert.equal(item.magnet, magnetFrom(hash, item.title));
});
test('magnet builder encodes names and includes all trackers', () => {
  const magnet = magnetFrom(hash.toUpperCase(), 'A & B');
  assert.ok(magnet.startsWith(`magnet:?xt=urn:btih:${hash}&dn=A%20%26%20B`));
  assert.deepEqual(new URL(magnet).searchParams.getAll('tr'), TRACKERS);
});
test('search preserves partial results and chooses the most seeds', async () => {
  const { results, errors } = await createTorrentSearch({ sources: [
    { ...source, search: async () => [{ hash, seeds: 2 }, { hash: 'other', seeds: 4 }] },
    { ...source, search: async () => [{ hash, seeds: 9 }] },
    { id: 'down', name: 'Down', search: async () => { throw new Error('Offline'); } },
  ] }).search('game');
  assert.deepEqual(results.map(item => item.seeds), [9, 4]);
  assert.deepEqual(errors, [{ source: 'down', sourceName: 'Down', message: 'Offline' }]);
});
