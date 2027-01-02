import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';
register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {createDownloadQueue} = await import('./download-queue.js');
const {BrowserRequired, FILEKEEPER_FAILED} = await import('./download-sources.js');

const page = 'https://datanodes.to/abc123def456';
const file = 'https://edge01.fetchio.cc/f/0123456789abcdef?sig=abcdefgh12345678';
async function until(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('Queue condition timed out');
}
function fixture(wait, probe, {sourceUrl=page, armed=true, stallMs, emits, saved}={}) {
  const files = new Map(saved ? [saved] : []), directories = new Set(['/data']);
  const downloads = [], probes = [], opened = [], waits = [], captures = [], cancelled = [];
  const subscribers=new Set();let captureState=armed?'capturing':'queued';
  const linking={openURL(url) {opened.push(url); return true;}};
  let finish;
  const queue = createDownloadQueue({
    fs: {
      exists: p => files.has(p) || directories.has(p),
      stat: p => directories.has(p) ? {isDirectory: true, device: 1, inode: 1} : null,
      mkdir: p => directories.add(p), writeFile: (p, text) => files.set(p, text),
      readFile: p => files.get(p) ?? '', readDir: () => [],
      rename: (from, to) => {files.set(to, files.get(from)); files.delete(from);},
      remove: p => files.delete(p), diskUsage: () => ({free: 1024 ** 4}),
    },
    dataDir: '/data', platform: 'desktop', stallMs,
    formats: {artifact: (release, root) => ({directory: root + '/downloads', destination: root + '/downloads/'+release.filename, nextAction: 'downloaded'})},
    sources: {resolve: async () => {throw new BrowserRequired(sourceUrl);}},
    http: {request: async (url, options) => {
      probes.push({url, options});
      if (probe) return probe(url, options, probes.length);
      if (probes.length === 1) return {ok: false, status: 503, headers: {}, text: async () => ''};
      return {ok: true, status: 206, headers: {'content-range': 'bytes 0-0/4096',
        'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="PPSA99900.bin"'}, text: async () => 'x'};
    }},
    archives: {streams: false, supportsAsyncInspection: false, inspect: () => ({kind: null})},
    notifications: {show() {}}, power: {keepAwake() {}},
    linking,
    browserCapture: {capture(options) {captures.push(options); return {
      done: new Promise(resolve => {finish = resolve;}), cancel() {cancelled.push(options);},
      subscribe(callback) {subscribers.add(callback);callback({state:captureState});return()=>subscribers.delete(callback);},
    };}},
    wait: async ms => {waits.push(ms); await wait?.();},
    downloads: {enqueue(options) {
      downloads.push(options); files.set(options.destination, 'bytes');
      let stop;
      return {done: new Promise((_, reject) => {stop = reject;}), snapshot: {state: 'downloading'}, subscribe: emits ? listener => {const timer = setInterval(() => listener(emits(downloads.length)), 5); return () => clearInterval(timer);} : () => () => {}, cancel() {stop(new Error('Cancelled'));}};
    }},
  });
  const id = queue.enqueue({id: 'PPSA99900', title: 'Fixture'}, {id: 'source', format: 'binary', filename: 'Game.bin', url: sourceUrl}, '/data');
  return {queue, id, files, probes, downloads, opened, waits, captures, cancelled, linking,
    arm(){captureState='capturing';[...subscribers].forEach(callback=>callback({state:captureState}));},
    finish: (url = file) => finish({url})};
}

const binaryProbe=()=>({ok:true,status:206,headers:{'content-range':'bytes 0-0/4096','content-length':'1',
  'content-type':'application/octet-stream','content-disposition':'attachment; filename="PPSA99900.bin"',etag:'"fixture-file"'},text:async()=> 'x'});

for(const provider of ['akirabox','vikingfile'])test(`${provider}: explicit verification retries reopen the browser while reusing the capture and queue entry`,async()=>{
  const sourceUrl=provider==='vikingfile'?'https://vikingfile.com/f/Ab01234567':'https://akirabox.com/abc123def456/file';
  const f=fixture(undefined,(url)=>url===sourceUrl
    ? {ok:true,status:200,headers:{},text:async()=>'<span id="filename">PPSA99900.bin</span><span id="size">4 KB</span>'}
    : binaryProbe(),{sourceUrl});
  await until(()=>f.queue.snapshot()[0]?.state==='awaiting-browser');
  f.queue.openBrowser(f.id);await until(()=>f.opened.length===1);
  f.queue.openBrowser(f.id);f.queue.openBrowser(f.id);
  assert.deepEqual(f.opened,[sourceUrl,sourceUrl,sourceUrl]);
  assert.equal(f.captures.length,1,'reopening must not allocate another native capture');
  assert.equal(f.cancelled.length,0,'the armed session remains intact');
  assert.equal(f.queue.snapshot().length,1);assert.equal(f.queue.snapshot()[0].id,f.id);
  f.finish(provider==='vikingfile'?'https://vikingfile.com/d/Ab01234567/PPSA99900.bin':file);
  await until(()=>f.downloads.length===1);f.queue.pause(f.id);
});

test('a file FileKeeper refuses fails with its own words, opens no browser and can be tried again', async () => {
  const f = fixture(undefined, undefined, {sourceUrl: 'https://filekeeper.net/abc123def456'});
  await until(() => f.queue.snapshot()[0]?.state === 'failed');
  assert.equal(f.queue.snapshot()[0].error, FILEKEEPER_FAILED);
  f.queue.openBrowser(f.id);
  assert.equal(f.opened.length, 0); assert.equal(f.captures.length, 0);
  f.queue.resume(f.id);
  assert.notEqual(f.queue.snapshot()[0].state, 'failed', 'Retry asks the site again');
  await until(() => f.queue.snapshot()[0].state === 'failed');
  assert.equal(f.opened.length, 0);
});

test('a FileKeeper download an older version left waiting for the browser reads as failed', async () => {
  const f = fixture(undefined, undefined, {});
  await until(() => f.queue.snapshot()[0]?.state === 'awaiting-browser');
  const path = [...f.files.keys()].find(name => /downloads\.json$/.test(name));
  const saved = f.files.get(path);
  const again = text => fixture(undefined, undefined, {saved: [path, text]}).queue.snapshot()[0];
  assert.equal(again(saved).state, 'awaiting-browser', 'DataNodes still waits for its browser');
  const old = again(saved.replaceAll(page, 'https://filekeeper.net/abc123def456'));
  assert.equal(old.state, 'failed'); assert.equal(old.error, FILEKEEPER_FAILED);
});

test('repeated clicks during preparation wait for the capture to arm before opening the browser',async()=>{
  const f=fixture(undefined,()=>binaryProbe(),{armed:false});
  await until(()=>f.queue.snapshot()[0]?.state==='awaiting-browser');
  f.queue.openBrowser(f.id);await until(()=>f.captures.length===1);
  f.queue.openBrowser(f.id);assert.equal(f.opened.length,0);assert.equal(f.captures.length,1);
  f.arm();await until(()=>f.opened.length===1);
  f.queue.openBrowser(f.id);assert.equal(f.opened.length,2);
  f.queue.cancelBrowserCapture(f.id);
});

test('a failed browser reopen reports the error and leaves the existing capture available to retry',async()=>{
  const f=fixture(undefined,()=>binaryProbe());
  await until(()=>f.queue.snapshot()[0]?.state==='awaiting-browser');
  f.queue.openBrowser(f.id);await until(()=>f.opened.length===1);
  const open=f.linking.openURL;f.linking.openURL=()=>false;
  assert.throws(()=>f.queue.openBrowser(f.id),/browser could not open/);
  assert.equal(f.captures.length,1);assert.equal(f.cancelled.length,0);
  f.linking.openURL=open;f.queue.openBrowser(f.id);assert.equal(f.opened.length,2);
  f.queue.cancelBrowserCapture(f.id);
});

test('verification clicks do not reopen the browser while a captured file is being validated',async()=>{
  let releaseProbe;
  const f=fixture(undefined,()=>new Promise(resolve=>{releaseProbe=()=>resolve(binaryProbe());}));
  await until(()=>f.queue.snapshot()[0]?.state==='awaiting-browser');
  f.queue.openBrowser(f.id);await until(()=>f.opened.length===1);f.finish();
  await until(()=>releaseProbe);
  assert.equal(f.queue.snapshot()[0].captureState,'validating');
  f.queue.openBrowser(f.id);assert.equal(f.opened.length,1);assert.equal(f.captures.length,1);
  releaseProbe();await until(()=>f.downloads.length===1);f.queue.pause(f.id);
});

test('reopening one verification never starts a second capture for another queued game',async()=>{
  const f=fixture(undefined,()=>binaryProbe());
  await until(()=>f.queue.snapshot()[0]?.state==='awaiting-browser');
  f.queue.openBrowser(f.id);await until(()=>f.opened.length===1);
  const other=f.queue.enqueue({id:'PPSA99901',title:'Other fixture'},
    {id:'other-source',format:'binary',filename:'Other.bin',url:page},'/data');
  await until(()=>f.queue.snapshot().find(job=>job.id===other)?.state==='awaiting-browser');
  assert.throws(()=>f.queue.openBrowser(other),/Another download's verification/);
  f.queue.openBrowser(f.id);assert.equal(f.opened.length,2);assert.equal(f.captures.length,1);
  f.queue.cancelBrowserCapture(f.id);
});

test('a verification waiting for file confirmation is not disturbed by another browser click',async()=>{
  const f=fixture(undefined,()=>{const response=binaryProbe();response.headers['content-disposition']='attachment; filename="archive.7z"';return response;});
  await until(()=>f.queue.snapshot()[0]?.state==='awaiting-browser');
  f.queue.openBrowser(f.id);await until(()=>f.opened.length===1);f.finish();
  await until(()=>f.queue.snapshot()[0].captureState==='confirm');
  f.queue.openBrowser(f.id);assert.equal(f.opened.length,1);assert.equal(f.captures.length,1);
  f.queue.confirmCapturedFile(f.id,true);
  await until(()=>f.downloads.length===1);f.queue.pause(f.id);
});

test('DataNodes scans past another provider and an HTML candidate, then downloads only the validated gateway', async () => {
  const f = fixture(undefined, (_, __, count) => count === 1 ?
    {ok: true, status: 200, headers: {'content-type': 'text/html', 'content-length': '30'}, text: async () => '<html>not a file</html>'} :
    {ok: true, status: 206, headers: {'content-range': 'bytes 0-0/4096',
      'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="PPSA99900.7z"'}, text: async () => 'x'});
  await until(() => f.queue.snapshot()[0]?.state === 'awaiting-browser');
  f.queue.openBrowser(f.id);
  await until(() => f.opened.length === 1);
  const other = 'https://vikingfile.com/d/Ab01234567/PPSA99900.7z';
  f.finish(other);
  await until(() => f.captures.length === 2);
  assert.equal(f.probes.length, 0);
  assert.equal(f.captures[1].resume, true);
  assert.deepEqual(f.captures[1].rejected, [other]);
  const html = 'https://dl3.datanodes.to/d/archive/PPSA99900.7z';
  f.finish(html);
  await until(() => f.captures.length === 3);
  assert.equal(f.downloads.length, 0);
  f.finish();
  await until(() => f.downloads.length === 1);
  assert.equal(f.downloads[0].url, file);
  assert.equal(f.downloads[0].headers.Referer, page);
  assert.equal(f.opened.length, 1, 'resuming capture must not reopen the page');
  f.queue.pause(f.id);
});

test('a captured gateway returning 503 is retried after cooldown with the source Referer', async () => {
  const f = fixture();
  await until(() => f.queue.snapshot()[0]?.state === 'awaiting-browser');
  f.queue.openBrowser(f.id);
  await until(() => f.opened.length === 1);
  f.finish();
  await until(() => f.downloads.length === 1);
  assert.equal(f.probes.length, 2);
  assert.deepEqual(f.waits, [8000]);
  assert.equal(f.downloads[0].headers.Referer, page);
  assert.equal(f.downloads[0].url, file);
  f.queue.pause(f.id);
});

test('cancelling during cooldown prevents a second probe and download', async () => {
  let resume;
  const f = fixture(() => new Promise(resolve => {resume = resolve;}));
  await until(() => f.queue.snapshot()[0]?.state === 'awaiting-browser');
  f.queue.openBrowser(f.id);
  await until(() => f.opened.length === 1);
  f.finish();
  await until(() => resume);
  f.queue.cancelBrowserCapture(f.id);
  resume();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(f.probes.length, 1);
  assert.equal(f.downloads.length, 0);
});
