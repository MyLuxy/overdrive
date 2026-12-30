import assert from 'node:assert/strict';
import test from 'node:test';
import { createDebridHosts } from './debrid-hosts.js';

// TorBox's own answer, cut down (2026-12-27).
const LIST = JSON.stringify({ data: [
  { domains: ['vikingfile.com', 'vik1ngfile.site'], status: true, per_link_size_limit: 107374182400 },
  { domains: ['akirabox.to', 'akirabox.com'], status: true, per_link_size_limit: 21474836480 },
  { domains: ['down.example'], status: false, per_link_size_limit: 0 }
] });
const hosts = (answer = { status: 200, text: async () => LIST }) => createDebridHosts({ http: { request: async () => answer } });
const state = async (url, size, answer) => (await hosts(answer).check('torbox', url, size)).state;

test('only a source on a working host and within its limit is offered to TorBox', async () => {
  assert.equal(await state('https://vikingfile.com/f/x', 60e9), 'yes');
  assert.equal(await state('https://akirabox.com/x', 10e9), 'yes');
  assert.equal(await state('https://akirabox.com/x', 60e9), 'size');
  assert.equal(await state('https://filekeeper.net/x', 1e9), 'no');
  assert.equal(await state('https://down.example/x', 1e9), 'offline');
  assert.equal(await state('https://vikingfile.com/f/x', 1e9, { status: 503, text: async () => '' }), 'unknown');
});

test('an archive is not ruled out by the installed game\'s size', async () => {
  const { leastBytes } = await import('./debrid-hosts.js');
  // Spider-Man Remastered on DataNodes: listed as 130 GB, the 7z is 58 GB and the limit 107 GB.
  const spider = { format: 'binary', sizeBytes: 129922760704 };
  assert.equal(await state('https://vikingfile.com/f/x', leastBytes(spider)), 'yes');
  assert.equal(await state('https://vikingfile.com/f/x', leastBytes({ ...spider, format: 'pkg' })), 'size');
  assert.equal(await state('https://akirabox.com/x', leastBytes({ format: 'rar', sizeBytes: 90e9 })), 'size');
  assert.equal(await state('https://akirabox.com/x', leastBytes({ format: 'rar' })), 'yes');
});
