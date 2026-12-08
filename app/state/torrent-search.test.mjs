import assert from 'node:assert/strict';
import test from 'node:test';

const {TRACKERS, createApibaySource, createTorrentSearch, magnetFrom, speedClass} = await import('./torrent-search.js');

// Nothing here talks to a tracker: the HTTP answers are replayed, so the console test is the one
// that proves the real mirror.

const DEBIAN = {id: '123', name: 'debian-12.1-amd64-DVD-1.iso', info_hash: '7ACF8FB590B2060DD9C3146EF770169D593433B0', seeders: '120', leechers: '30', size: '3959422976', added: '1700000000'};
const UBUNTU = {id: '456', name: 'ubuntu-22.04.iso', info_hash: '1111111111111111111111111111111111111111', seeders: '5', leechers: '1', size: '1000', added: '1700000001'};
const NO_RESULTS = {id: '0', name: 'No results returned', info_hash: '0'.repeat(40), seeders: '0', leechers: '0', size: '0'};

function fakeHttp(routes) {
  const calls = [];
  return {
    calls,
    async request(url, options = {}) {
      calls.push({url, options});
      const route = routes.find((entry) => entry.match.test(url));
      if (!route) throw new Error('unexpected request: ' + url);
      const answer = typeof route.answer === 'function' ? route.answer(url, options) : route.answer;
      if (answer.error) throw answer.error;
      return {
        status: answer.status ?? 200,
        ok: (answer.status ?? 200) < 400,
        async json() { return answer.body; },
        async text() { return JSON.stringify(answer.body); }
      };
    }
  };
}

test('magnet carries the hash lowercase, the encoded name and every tracker', () => {
  const magnet = magnetFrom('7ACF8FB590B2060DD9C3146EF770169D593433B0', 'debian 12');
  assert.ok(magnet.startsWith('magnet:?xt=urn:btih:7acf8fb590b2060dd9c3146ef770169d593433b0'));
  assert.ok(magnet.includes('&dn=debian%2012'));
  assert.equal(magnet.match(/&tr=/g).length, TRACKERS.length);
  for (const tracker of TRACKERS) assert.ok(magnet.includes(encodeURIComponent(tracker)));
});

test('apibay entries map to results; the no-results sentinel is dropped', async () => {
  const http = fakeHttp([{match: /apibay\.org\/q\.php/, answer: {body: [DEBIAN, UBUNTU, NO_RESULTS]}}]);
  const source = createApibaySource({http});
  const results = await source.search('debian');
  assert.equal(results.length, 2);
  const debian = results[0];
  assert.equal(debian.hash, '7acf8fb590b2060dd9c3146ef770169d593433b0');
  assert.equal(debian.seeds, 120);
  assert.equal(debian.peers, 30);
  assert.equal(debian.size, 3959422976);
  assert.ok(debian.magnet.startsWith('magnet:?xt=urn:btih:' + debian.hash));
  assert.equal(debian.source, 'apibay');
  assert.equal(debian.page, 'https://thepiratebay.org/description.php?id=123');
});

test('a down mirror falls through to the next base URL', async () => {
  const http = fakeHttp([
    {match: /one\.example/, answer: {error: new Error('blocked')}},
    {match: /two\.example/, answer: {body: [DEBIAN]}}
  ]);
  const source = createApibaySource({http, baseUrls: ['https://one.example', 'https://two.example']});
  const results = await source.search('debian');
  assert.equal(results.length, 1);
  assert.equal(http.calls.length, 2);
});

test('a non-200 answer on every mirror rejects the search', async () => {
  const http = fakeHttp([{match: /apibay\.org/, answer: {status: 502, body: []}}]);
  const source = createApibaySource({http});
  await assert.rejects(() => source.search('debian'), /HTTP 502/);
});

test('merged search dedups by hash, keeps the strongest seeds and sorts by them', async () => {
  const stronger = {...DEBIAN, seeders: '200'};
  const first = createApibaySource({http: fakeHttp([{match: /./, answer: {body: [DEBIAN, UBUNTU]}}])});
  const second = {...createApibaySource({http: fakeHttp([{match: /./, answer: {body: [stronger]}}])}), id: 'mirror', name: 'Mirror'};
  const search = createTorrentSearch({sources: [first, second]});
  const {results, errors} = await search.search('linux');
  assert.deepEqual(errors, []);
  assert.equal(results.length, 2);
  assert.equal(results[0].seeds, 200);
  assert.equal(results[0].hash, DEBIAN.info_hash.toLowerCase());
  assert.equal(results[1].seeds, 5);
});

test('a failed source is a reported error, never a failed search', async () => {
  const good = createApibaySource({http: fakeHttp([{match: /./, answer: {body: [UBUNTU]}}])});
  const bad = {
    id: 'dead', name: 'Dead source',
    async search() { throw new Error('DNS says no'); }
  };
  const {results, errors} = await createTorrentSearch({sources: [bad, good]}).search('ubuntu');
  assert.equal(results.length, 1);
  assert.equal(results[0].title, UBUNTU.name);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].source, 'dead');
  assert.match(errors[0].message, /DNS says no/);
});

test('a blank query asks nothing', async () => {
  const http = fakeHttp([{match: /./, answer: {body: [DEBIAN]}}]);
  const search = createTorrentSearch({sources: [createApibaySource({http})]});
  assert.deepEqual(await search.search('   '), {results: [], errors: []});
  assert.equal(http.calls.length, 0);
});

test('speed classes read the swarm size', () => {
  assert.equal(speedClass(200), 'high');
  assert.equal(speedClass(20), 'high');
  assert.equal(speedClass(19), 'medium');
  assert.equal(speedClass(5), 'medium');
  assert.equal(speedClass(4), 'low');
  assert.equal(speedClass(0), 'low');
});
