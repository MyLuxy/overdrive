import assert from 'node:assert/strict';
import test from 'node:test';
import {matchingVikingURL, publicHost, validateVikingCapture} from './viking-capture.js';

const filename = '[SuperPSX]-CASE.Animatronics_CUSA24073_v1.00_[7.50]-PS4.pkg';
const page = `https://vikingfile.com/d/Abc123XyZ9/${encodeURIComponent(filename)}`;
const http = storage => ({request: async url => url === page
  ? {ok: false, status: 302, headers: {location: storage}}
  : {ok: true, status: 206, headers: {'content-range': 'bytes 0-0/1024', 'content-length': '1', 'content-type': 'application/octet-stream', etag: '"same"'}, text: async () => 'x'}});

test('a file is accepted from whichever public server VikingFile uses', async () => {
  for (const host of ['gleaming-lehr.s3.bhs.io.cloud.ovh.net', 'gleaming-lehr.s3.gra.io.cloud.ovh.net', 'a.r2.cloudflarestorage.com', 'ar.vikingfile.com', 'files.example.net'])
    assert.deepEqual(await validateVikingCapture(http(`https://${host}/key?sig=secret`), page, {filename, expectedBytes: 1024}), {url: page, expectedBytes: 1024}, host);
});

test('plain HTTP and addresses of the local network are refused, and the log never carries the signed address', async () => {
  for (const host of ['localhost', '127.0.0.1', '192.168.1.1', '10.0.0.2', 'router.local', 'nas.lan', 'a..b.com', 'ps5'])
    assert.equal(publicHost(host), false, host);
  const lines = [], log = console.log;
  console.log = (...parts) => lines.push(parts.join(' '));
  try {
    for (const url of ['https://192.168.1.1/key?sig=secret', 'http://files.example.net/key?sig=secret'])
      await assert.rejects(validateVikingCapture(http(url), page, {filename, expectedBytes: 1024}), /unsupported download host/);
  } finally { console.log = log; }
  assert.ok(lines.includes('[browser-capture] download host refused: 192.168.1.1'));
  assert.ok(lines.includes('[browser-capture] the file is served by files.example.net'));
  assert.doesNotMatch(lines.join(' '), /secret|https?:/);
});

test('any server still has to serve the file the page named, at its size', async () => {
  const storage = 'https://bucket.s3.gra.io.cloud.ovh.net/key';
  await assert.rejects(validateVikingCapture(http(storage), page, {filename: 'Other.pkg', expectedBytes: 1024}), /does not match/);
  await assert.rejects(validateVikingCapture(http(storage), page, {filename, expectedBytes: 9999}), /failed validation/);
});

test('the Black Ops names of SuperPSX pass the name check, the plus included', () => {
  for (const name of ['[SPSX]-Call.of.Duty.Black.Ops-CUSA57547-USA-GAME-v1.00-9.00.pkg', '[SPSX]-Call.of.Duty.Black.Ops.II-CUSA57548-USA-GAME-v1.00-9.00+.pkg'])
    for (const link of [encodeURIComponent(name), encodeURIComponent(name).replace('%2B', '+')])
      assert.equal(matchingVikingURL(`https://vik1ngf1le.online/d/Abc123XyZ9/${link}`, name), true, link);
});

test('a server too busy for the file is asked again, a minute in all, and any other refusal is final', async () => {
  const storage = 'https://quick-thales.s3.ca-east-tor.io.cloud.ovh.net/key?sig=secret';
  const served = http(storage);
  const busy = (times, status = 503) => {
    let left = times;
    return {request: async url => url === page ? served.request(url) : left-- > 0
      ? {ok: false, status, headers: {'content-type': 'application/xml'}, text: async () => '<Error><Code>SlowDown</Code></Error>'} : served.request(url)};
  };
  const waits = [], wait = async ms => { waits.push(ms); };
  const metadata = {filename, expectedBytes: 1024};
  assert.deepEqual(await validateVikingCapture(busy(3), page, metadata, undefined, wait), {url: page, expectedBytes: 1024});
  assert.deepEqual(waits.splice(0), [5e3, 10e3, 15e3]);
  await assert.rejects(validateVikingCapture(busy(9), page, metadata, undefined, wait), /failed validation/);
  assert.deepEqual(waits.splice(0), [5e3, 10e3, 15e3, 30e3]);
  await assert.rejects(validateVikingCapture(busy(9, 403), page, metadata, undefined, wait), /failed validation/);
  assert.deepEqual(waits, []);
  const signal = {aborted: false};
  await assert.rejects(validateVikingCapture(busy(9), page, metadata, signal, async () => { signal.aborted = true; }), /cancelled/);
});
