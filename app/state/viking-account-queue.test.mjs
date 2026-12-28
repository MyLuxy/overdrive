import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {createVikingAccount, withVikingAccount} = await import('./viking-account.js');
const {BrowserRequired} = await import('./download-sources.js');

const PAGE = 'https://vikingfile.com/f/Abc123XyZ9';
const IN = '<input type="hidden" id="user" name="user" value="Ab12Cd34Ef"><a href="/logout">x</a>';

function fixture({signedIn = true, refuse = 0, parts = false} = {}) {
  const files = new Map(), directories = new Set(['/data']), transport = [];
  let links = 0;
  const fs = {
    exists: path => files.has(path) || directories.has(path),
    stat: path => directories.has(path) ? {isDirectory: true, device: 1, inode: 1, modified: 0} : files.has(path) ? {isFile: true, size: 1234, modified: 0} : null,
    diskUsage: () => ({free: 1024 ** 4}), mkdir: path => directories.add(path),
    writeFile: (path, data) => files.set(path, data), readFile: path => files.get(path) ?? '',
    rename: (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    readDir: () => [], removeAsync: async path => files.delete(path),
  };
  const http = {request: async (url, {headers}) => {
    const answer = found => ({status: 200, headers: {}, ...found, text: async () => found.text || ''});
    if (url === 'https://vikingfile.com/') return answer({text: signedIn ? IN : '<a href="/login">x</a>'});
    if (url === PAGE) return answer({status: 302, headers: {location: `https://ar.vikingfile.com/d/file?link=${++links}`}});
    return answer(headers.Cookie ? {status: 206, headers: {'content-range': 'bytes 0-0/1234'}} : {status: 403});
  }};
  const account = createVikingAccount({http, log() {}, read: () => ({vikingUser: 7}), write() {},
    cookies: () => [{error: '', cookies: [{name: 'PHPSESSID', value: 'private', domain: '.vikingfile.com', path: '/', secure: true}]}]});
  const queue = createDownloadQueue({fs, dataDir: '/data', platform: 'desktop', vikingAuth: account,
    sources: withVikingAccount({resolve: async release => { throw new BrowserRequired(release.url); }}, account),
    downloads: {enqueue(options) {
      transport.push(options);
      if (transport.length <= refuse) return {done: Promise.reject(new Error('HTTP 403; browser verification required')), subscribe: () => () => {}, cancel() {}};
      files.set(options.destination, 'file');
      return {done: Promise.resolve({written: 1234}), subscribe: () => () => {}, cancel() {}};
    }},
    formats: {artifact: (entry, root) => ({directory: root + '/homebrew', destination: root + '/homebrew/' + entry.filename, nextAction: 'shadowmount'})},
    notifications: {show() {}}, power: {keepAwake() {}},
  });
  queue.enqueue({id: 'PPSA99900', title: 'Demo'}, {id: 'source', filename: 'demo.exfat', format: 'exfat', url: PAGE, sizeBytes: 999,
    ...parts ? {parts: [{number: 1, sources: [{url: PAGE}]}]} : {}}, '/data');
  return {queue, transport, saved: () => [...files.values()].join('\n')};
}
async function until(predicate) {
  for (let n = 0; n < 200; n++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('Queue did not reach the expected state');
}

for (const parts of [false, true]) test(`the session goes on the transfer and never into the saved queue${parts ? ' (set)' : ''}`, async () => {
  const f = fixture({parts});
  await until(() => f.transport.length);
  assert.equal(f.transport[0].headers.Cookie, 'PHPSESSID=private');
  assert.equal(f.transport[0].expectedBytes, 1234);
  assert.match(f.saved(), /link=1/);
  assert.doesNotMatch(f.saved() + JSON.stringify(f.queue.snapshot()), /private/);
});

test('an expired link is asked again with the account', async () => {
  const f = fixture({refuse: 1});
  await until(() => f.transport.length === 2);
  assert.match(f.transport[1].url, /link=2$/);
});

test('signed out, the download waits for the browser as before', async () => {
  const f = fixture({signedIn: false});
  await until(() => f.queue.snapshot()[0].state === 'awaiting-browser');
  assert.equal(f.transport.length, 0);
});
