import test from 'node:test';
import assert from 'node:assert/strict';
import { createTorrentSearch, magnetFrom, parseApibay, parseTorbt, searchProwlarr, TRACKERS } from '../lib/sources.mjs';
const hash = 'ab'.repeat(20), source = { id: 'test', name: 'Fixture' };

test('API filtering drops PC results, invalid hashes and wrong categories', () => {
  const row = { name: 'A Game PPSA12345', category: '403', info_hash: hash, size: '32', seeders: '5', leechers: '2' };
  const parsed = parseApibay([row, { ...row, name: 'A Game PPSA12345 PC' }, { ...row, info_hash: 'bad' },
    { ...row, info_hash: '0'.repeat(40) }, { ...row, category: '404' }, { ...row, category: undefined }], source);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], { hash, title: row.name, size: 32, seeds: 5, peers: 2, magnet: magnetFrom(hash, row.name), source: source.id, sourceName: source.name });
});
test('HTML parsing extracts title, size and magnet', () => {
  const [item, ...rest] = parseTorbt(`<div><a href="/magnet/${hash}">Game &amp; More PPSA12345</a>\n</div>\n<div class="size">5.3 GB</div><div><a href="/magnet/${hash}">Game Steam</a></div><div>1 GB</div>`, source);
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

test('Prowlarr resolves magnets via downloadUrl and returns only PS5 releases', async () => {
  const row = { title: 'A Game ps5', size: 32, seeders: 5, leechers: 2, indexer: 'Fixture Indexer', indexerId: 7, downloadUrl: 'http://localhost:9696/7/download?apikey=test-key&link=abc&file=A+Game' };
  const http = async (url, options) => {
    assert.equal(options.headers['X-Api-Key'], 'test-key');
    if (url.includes('/api/v1/search')) {
      assert.equal(url, 'https://prowlarr.example/api/v1/search?query=A%20%26%20B&categories=1000&categories=1180&categories=8000&limit=50');
      return { ok: true, json: async () => [row, { ...row, title: 'A Game PPSA00000' }, { ...row, title: 'A Game PlayStation 5' },
        { ...row, title: 'A Game PS4', categories: [{ id: 1180 }] }, { ...row, title: 'A Game PC', categories: [{ id: 2000 }] }] };
    }
    assert.equal(url, 'https://prowlarr.example/7/download?apikey=test-key&link=abc&file=A+Game');
    return { headers: new Headers({ location: `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(row.title)}` }), status: 302 };
  };
  const config = { baseUrl: 'https://prowlarr.example/', key: 'test-key' };
  const results = await searchProwlarr({ http, ...config }, 'A & B');
  assert.deepEqual(results.map(item => item.title), [row.title, 'A Game PPSA00000', 'A Game PlayStation 5', 'A Game PS4']);
  assert.deepEqual(results[0], { hash, title: row.title, size: 32, seeds: 5, peers: 2, magnet: `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(row.title)}`, source: 'prowlarr', sourceName: row.indexer });
  const merged = await createTorrentSearch({ http, sources: [{ ...config, type: 'prowlarr' }] }).search(' A & B ');
  assert.deepEqual(merged.errors, []);
  assert.equal(merged.results[0].title, row.title);
});
