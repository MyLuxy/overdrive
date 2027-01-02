import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';
register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {BrowserRequired} = await import('./download-sources.js');
const {createPageCapture} = await import('./page-capture.js');
const {barText, holdsWindows, needsWebAssembly, popupAction, stayOn} = await import('./browser-popups.js');

const vikingPage = 'https://vikingfile.com/f/Ab01234567';
const vikingFile = 'https://vikingfile.com/d/Zz98765432/PPSA99900.bin';
const nodesPage = 'https://datanodes.to/abc123def456';
const nodesFile = 'https://node1.datanodes.to/files/PPSA99900.bin';
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
async function until(predicate) {
  for (let i = 0; i < 100; i++) { if (predicate()) return; await settle(); }
  throw new Error('Queue condition timed out');
}
function fixture(sourceUrl) {
  const files = new Map(), directories = new Set(['/data']), opened = [], consoleCaptures = [], downloads = [];
  const queue = createDownloadQueue({
    fs: {exists: p => files.has(p) || directories.has(p), stat: p => directories.has(p) ? {isDirectory: true, device: 1, inode: 1} : null,
      mkdir: p => directories.add(p), writeFile: (p, text) => files.set(p, text), readFile: p => files.get(p) ?? '', readDir: () => [],
      rename: (from, to) => {files.set(to, files.get(from)); files.delete(from);}, remove: p => files.delete(p), diskUsage: () => ({free: 1024 ** 4})},
    dataDir: '/data', platform: 'desktop',
    formats: {artifact: (release, root) => ({directory: root + '/downloads', destination: root + '/downloads/' + release.filename, nextAction: 'downloaded'})},
    sources: {resolve: async () => {throw new BrowserRequired(sourceUrl);}},
    http: {request: async url => url === vikingPage
      ? {ok: true, status: 200, headers: {}, text: async () => '<span id="filename">PPSA99900.bin</span><span id="size">4 KB</span>'}
      : {ok: true, status: 206, headers: {'content-range': 'bytes 0-0/4096', 'content-length': '1', 'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="PPSA99900.bin"', etag: '"fixture"'}, text: async () => 'x'}},
    archives: {streams: false, supportsAsyncInspection: false, inspect: () => ({kind: null})},
    notifications: {show() {}}, power: {keepAwake() {}},
    linking: {openURL(url) {opened.push(url); return true;}},
    browserCapture: {capture(options) {consoleCaptures.push(options); return {done: new Promise(() => {}), cancel() {}, subscribe(listener) {listener({state: 'capturing'}); return () => {};}};}},
    downloads: {enqueue(options) {downloads.push(options); return {done: new Promise(() => {}), snapshot: {state: 'downloading'}, subscribe: () => () => {}, cancel() {}};}},
  });
  const id = queue.enqueue({id: 'PPSA99900', title: 'Fixture'}, {id: 'source', format: 'binary', filename: 'Game.bin', url: sourceUrl}, '/data');
  return {queue, id, opened, consoleCaptures, downloads, job: () => queue.snapshot()[0]};
}

for (const [name, sourceUrl, file] of [['VikingFile', vikingPage, vikingFile], ['Datanodes', nodesPage, nodesFile]])
  test(`${name}: a check in the built-in browser downloads the link its page went through`, async () => {
    const f = fixture(sourceUrl);
    await until(() => f.job()?.state === 'awaiting-browser');
    f.queue.openBrowser(f.id, {builtIn: true});
    // Handed over before the queue has read the file's page: kept until it asks.
    f.queue.browserCaptured(f.id, {links: ['https://ads.example/win.zip', file]});
    assert.equal(f.job().captureBuiltIn, true);
    await until(() => f.downloads.length === 1);
    assert.equal(f.downloads[0].url, file);
    assert.deepEqual([f.opened, f.consoleCaptures], [[], []], 'the PS5 browser and its capture stay out of it');
    assert.equal(f.job().captureState, undefined);
    assert.equal(f.job().captureBuiltIn, undefined);
  });

test('links that are not the file leave the page open, and the PS5 browser can take over', async () => {
  const f = fixture(vikingPage);
  await until(() => f.job()?.state === 'awaiting-browser');
  f.queue.openBrowser(f.id, {builtIn: true});
  await until(() => f.job().captureState === 'capturing');
  f.queue.browserCaptured(f.id, {links: ['https://vikingfile.com/d/Zz98765432/Other.bin', 'http://vikingfile.com/d/Zz98765432/PPSA99900.bin', 7]});
  f.queue.browserCaptured(f.id, {});
  await settle();
  assert.equal(f.job().captureState, 'capturing');
  assert.equal(f.downloads.length, 0);
  f.queue.cancelBrowserCapture(f.id);
  assert.equal(f.job().captureBuiltIn, undefined);
  f.queue.openBrowser(f.id);
  await until(() => f.opened.length === 1);
  assert.deepEqual(f.opened, [vikingPage]);
  assert.equal(f.consoleCaptures.length, 1);
  assert.equal(f.job().captureBuiltIn, undefined);
});

test('a capture passes over refused links and ends when its time does', async () => {
  const page = createPageCapture();
  const options = {prefix: 'https://', suffix: '/PPSA99900', timeoutSeconds: 60};
  page.offer([nodesFile]);
  assert.deepEqual(await page.capture(options).done, {url: nodesFile});
  const second = page.capture({...options, rejected: [nodesFile]});
  const other = 'https://node2.datanodes.to/files/PPSA99900.bin';
  page.offer([nodesFile]);
  page.offer([other]);
  assert.deepEqual(await second.done, {url: other});
  await assert.rejects(page.capture({...options, rejected: [nodesFile, other], timeoutSeconds: 0.01}).done, /ran out of time/);
  const vault = page.capture({prefix: 'https://vikingfile.com/f/', suffix: '/', timeoutSeconds: 60});
  page.offer([vikingPage]);
  assert.deepEqual(await vault.done, {url: vikingPage});
});

test('a window is captured, asked about or blocked by where it leads', () => {
  const page = 'https://datanodes.to/abc123def456';
  assert.equal(popupAction(nodesFile, page, 'PPSA99900'), 'capture');
  assert.equal(popupAction(vikingFile, vikingPage, 'PPSA99900'), 'capture');
  assert.equal(popupAction('https://www.datanodes.to/faq', page, 'PPSA99900'), 'ask');
  assert.equal(popupAction(vikingPage, 'https://link-vault.org/x', 'PPSA99900'), 'ask');
  for (const url of ['https://ads.example/win', 'http://datanodes.to/faq', '', 'about:blank']) assert.equal(popupAction(url, page, 'PPSA99900'), 'block');
});

test('only Buzzheavier keeps its page on the site and its human checks', () => {
  assert.ok(stayOn('https://buzzheavier.com/abc123def456').includes('buzzheavier.com'));
  assert.deepEqual(stayOn('https://datavaults.co/abc123def456'), []);
  assert.ok(stayOn('https://buzzheavier.com/abc123def456').includes('challenges.cloudflare.com'));
  for (const page of ['https://vikingfile.com/f/Ab01234567', 'https://akirabox.com/abcdefghijkl/file',
    'https://datanodes.to/abc123def456', 'https://datavaults.co.evil.example/', 'not a url']) assert.deepEqual(stayOn(page), [], page);
});

test('only VikingFile gets the WebAssembly its human check computes with', () => {
  for (const page of ['https://vikingfile.com/f/Ab01234567', 'https://www.vikingfile.com/f/a', 'https://vik1ngfile.site/f/Ab01234567', 'https://vik1ngf1le.online/f/a']) assert.equal(needsWebAssembly(page), true, page);
  for (const page of ['https://akirabox.com/abcdefghijkl/file', 'https://datanodes.to/abc123def456', 'https://buzzheavier.com/abc123def456',
    'https://datavaults.co/a', 'https://vikingfile.com.evil.example/f/a', '', 'not a url']) assert.equal(needsWebAssembly(page), false, page);
});

test('nothing in the bar covers the line about the link being checked', () => {
  for (const failed of [false, true]) for (const working of [false, true])
    assert.equal(barText({checking: true, failed, working}), 'capture.validating');
  assert.equal(barText({checking: false, failed: true, working: true}), 'browser.failed');
  assert.equal(barText({checking: false, failed: false, working: true}), 'browser.working');
  assert.equal(barText({checking: false, failed: false, working: false}), 'browser.help');
});

test('only DataNodes gets the window its Continue button waits for', () => {
  for (const page of ['https://datanodes.to/3uulm13u0r60', 'https://datanodes.co/download?f=a']) assert.equal(holdsWindows(page), true, page);
  for (const page of ['https://vikingfile.com/f/Ab01234567', 'https://akirabox.com/abcdefghijkl/file', 'https://datavaults.co/a',
    'https://datanodes.to.evil.example/', '']) assert.equal(holdsWindows(page), false, page);
});
