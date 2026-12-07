import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import test from 'node:test';
register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const { createDownloadQueue } = await import('./download-queue.js');
const { createCatalogTorboxResolver } = await import('./catalog-torbox.js');
const { configure } = await import('../i18n/core.js');
configure(() => ({}), JSON.parse(readFileSync(new URL('../i18n/locales/en.json', import.meta.url), 'utf8')));

const HOST = 'datanodes.to';
const ORIGINAL = `https://${HOST}/abc/demo.exfat`;

function fixture({ limit, prepareError, fallbackError, parts = 0 } = {}) {
  const files = new Map(), directories = new Set(['/data']);
  const transport = [], notices = [];
  const fs = {
    exists: path => files.has(path) || directories.has(path),
    stat: path => directories.has(path) ? { isDirectory: true, device: 1, inode: 1, modified: 0 }
      : files.has(path) ? { isFile: true, size: 1234, modified: 0 } : null,
    diskUsage: () => ({ free: 1024 ** 4 }), mkdir: path => directories.add(path),
    writeFile: (path, data) => files.set(path, data), readFile: path => files.get(path) ?? '',
    rename: (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    readDir: () => [], removeAsync: async path => files.delete(path),
  };
  const sources = createCatalogTorboxResolver({
    http: { request: async () => ({ status: 200, text: async () => JSON.stringify({ success: true,
      data: [{ domains: [HOST], status: true, ...(limit ? { per_link_size_limit: limit } : {}) }] }) }) },
    getKey: () => 'test-key', log() {},
    fallback: { resolve: async entry => {
      if (fallbackError) throw fallbackError;
      return { url: entry.url };
    } },
    createClient: () => ({ prepare: async () => {
      if (prepareError) throw prepareError;
      return { url: 'https://download.tb-cdn.st/demo.exfat', sizeBytes: 999 };
    } }),
  });
  const queue = createDownloadQueue({ fs, dataDir: '/data', platform: 'desktop', sources,
    downloads: { enqueue(options) {
      transport.push(options);
      files.set(options.destination, 'file');
      return { done: Promise.resolve({ written: 999 }), subscribe: () => () => {}, cancel() {} };
    } },
    formats: { artifact: (entry, root) => ({ directory: root + '/homebrew',
      destination: root + '/homebrew/' + entry.filename, nextAction: 'shadowmount' }) },
    notifications: { show: (title, body) => notices.push({ title, body }) }, power: { keepAwake() {} },
  });
  const release = { id: 'source', filename: 'demo.exfat', format: 'exfat', url: ORIGINAL, sizeBytes: 999,
    ...(parts ? { parts: Array.from({ length: parts }, (_, n) => ({ number: n + 1, sizeBytes: 999,
      sources: [{ url: `https://${HOST}/abc/part${n + 1}`, sizeBytes: 999 }] })) } : {}) };
  queue.enqueue({ id: 'PPSA99900', title: 'Demo' }, release, '/data');
  return { transport, notices };
}

async function until(predicate) {
  for (let n = 0; n < 200; n++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('Queue did not reach the expected state');
}

const torboxNotices = notices => notices.filter(notice => notice.title.includes('TorBox'));

test('a file over the host limit at TorBox downloads from the host and says why', async () => {
  const f = fixture({ limit: 500 });
  await until(() => f.transport.length);
  assert.equal(f.transport[0].url, ORIGINAL);
  const [notice] = torboxNotices(f.notices);
  assert.ok(notice, 'a notice names the TorBox fallback');
  assert.ok(notice.title.includes(HOST));
  assert.match(notice.title, /limit/);
  assert.equal(notice.body, 'Demo');
});

test('TorBox refusing the file and other conversion failures each say why', async () => {
  const big = fixture({ prepareError: new Error('File size too big.') });
  await until(() => big.transport.length);
  assert.equal(torboxNotices(big.notices).length, 1);
  const failed = fixture({ prepareError: new Error('denied') });
  await until(() => failed.transport.length);
  assert.equal(torboxNotices(failed.notices).length, 1);
  assert.notEqual(torboxNotices(failed.notices)[0].title, torboxNotices(big.notices)[0].title);
});

test('a file TorBox converts shows no fallback notice', async () => {
  const f = fixture({ limit: 5000 });
  await until(() => f.transport.length);
  assert.equal(f.transport[0].url, 'https://download.tb-cdn.st/demo.exfat');
  assert.deepEqual(torboxNotices(f.notices), []);
});

test('a release in parts says it once, not once per part', async () => {
  const f = fixture({ limit: 500, parts: 2 });
  await until(() => f.transport.length >= 2);
  assert.equal(torboxNotices(f.notices).length, 1);
});

test('the notice still shows when the host then asks for its page to be opened in the browser', async () => {
  const f = fixture({ limit: 500, fallbackError: new Error('Browser verification required. Open the source, then enter its final file URL.') });
  await until(() => torboxNotices(f.notices).length);
  assert.match(torboxNotices(f.notices)[0].title, /limit/);
  assert.equal(f.transport.length, 0);
});
