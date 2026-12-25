import assert from 'node:assert/strict';
import test from 'node:test';
import {matchingLink, otherSourceLink, validateCapturedLink} from './browser-links.js';
import {createSourceResolver, sourceKind} from './download-sources.js';

const page = 'https://akirabox.to/dkD3YZ64lzLQ/file';
const file = 'https://akirabox.com/download/dkD3YZ64lzLQ/PPSA02632.7z';
const gateway = 'https://edge01.fetchio.cc/f/0123456789abcdef?sig=abcdefgh12345678';
const metadata = {anchor: 'PPSA02632', sourceUrl: page};
const response = (headers = {}) => ({ok: true, status: 206,
  headers: {'content-type': 'application/octet-stream', 'content-range': 'bytes 0-0/5000000',
    'content-disposition': 'attachment; filename="PPSA02632.7z"', ...headers},
  text: async () => 'x'});

test('Orbit 1.9.7 AkiraBox ready links decode query separators once and preserve the signed path', async () => {
  const expiration = Math.floor(Date.now() / 1000) + 600;
  const ready = file.replace('PPSA02632.7z', 'Game+%2B+PPSA02632.7z') + `?signature=a%2Bb&amp;expiration=${expiration}`;
  let requested;
  await validateCapturedLink({request: async url => {requested = url; return response();}}, ready, metadata);
  assert.equal(requested, ready.replace('&amp;', '&'));
  for (const value of ['1', 'bad', '9999999999999999999999999999']) {
    let requests = 0;
    await assert.rejects(validateCapturedLink({request: async () => {requests++;}}, file + `?expiration=${value}`, metadata), /expired/);
    assert.equal(requests, 0);
  }
  assert.equal(matchingLink(file + `?signature=x&amp;amp;expiration=${expiration}`, metadata.anchor), false);
});

test('a known host cannot turn another game into the selected download', async () => {
  await assert.rejects(validateCapturedLink({request: async () => response({'content-disposition': 'attachment; filename="PPSA99999.7z"'})},
    file, metadata), /different game/);
});

test('a temporarily unavailable gateway is eligible for a bounded cooldown retry', async () => {
  await assert.rejects(validateCapturedLink({request: async () => ({ok: false, status: 503, headers: {}, text: async () => ''})},
    gateway, metadata), error => error.retryable === true);
});

test('captured downloads follow HTTPS relative redirects without changing signed escapes', async () => {
  for (const [location, target] of [
    ['//edge01.fetchio.cc/f/token?sig=a%2Bb', 'https://edge01.fetchio.cc/f/token?sig=a%2Bb'],
    ['?sig=new%2Btoken', file + '?sig=new%2Btoken'],
    ['PPSA02632.7z?sig=a%2Bb', file + '?sig=a%2Bb'],
  ]) {
    const calls = [];
    const found = await validateCapturedLink({request: async url => {
      calls.push(url);
      return calls.length === 1 ? {status: 302, headers: {location}} : response();
    }}, file, metadata);
    assert.equal(found.url, target);
  }
});

test('AkiraBox landing pages are excluded before probing, while file routes still match', () => {
  for (const host of ['akirabox.to', 'akirabox.com', 'www.akirabox.to']) {
    assert.equal(matchingLink(`https://${host}/dkD3YZ64lzLQ/file`, metadata.anchor), false);
    assert.equal(matchingLink(`https://${host}/dkD3YZ64lzLQ/PPSA02632.7z`, metadata.anchor), false);
  }
  assert.equal(matchingLink(file, metadata.anchor), true);
  assert.equal(matchingLink('https://link-vault.org/c/example/PPSA02632.rar', metadata.anchor), false);
});

test('AkiraBox HTML pages enter browser verification without downloading HTML as a range', async () => {
  let calls = 0;
  const resolver = createSourceResolver({http: {request: async () => {calls++; throw Error('HTML must not be probed');}}});
  await assert.rejects(resolver.resolve({url: page}), {name: 'BrowserRequired'});
  assert.equal(calls, 0);
  assert.equal(sourceKind({url: 'https://datanodes.co/abcdefghijkl'}), 'datanodes');
});

test('the shared fetchio gateway is accepted for DataNodes and FileKeeper without mixing provider links', () => {
  assert.equal(matchingLink(gateway, metadata.anchor), true);
  for (const host of ['datanodes.to', 'datanodes.co', 'filekeeper.net'])
    assert.equal(otherSourceLink(gateway, {url: `https://${host}/abcdefghijkl`}), false);
  assert.equal(otherSourceLink('https://vikingfile.com/d/Ab01234567/PPSA02632.rar', {url: 'https://datanodes.to/abcdefghijkl'}), true);
  assert.equal(matchingLink(gateway.replace('fetchio.cc', 'fetchio.cc.evil.test'), metadata.anchor), false);
});

test('the long FileKeeper address with fields after its signature is the file', () => {
  const query = '?sig=u3VeArVyqMBG--NeINCn1_YxtQoaoA&v=2&sp=0&cn=0&ex=1798321672&im=all&sig2=2yxsZSEjnu5TmKv7jkSCXEvd';
  assert.equal(matchingLink(`https://edge01.fetchio.cc/f/${'a'.repeat(683)}${query}`, 'CUSA18182'), true);
  assert.equal(matchingLink(`https://edge01.fetchio.cc/f/${'a'.repeat(683)}?sig=&v=2&sp=0&cn=0`, 'CUSA18182'), false);
  assert.equal(matchingLink(`https://edge01.fetchio.cc/f/${'a'.repeat(1600)}${query}`, 'CUSA18182'), false);
});

test('a chunked one-byte response uses Content-Range and preserves the source Referer', async () => {
  const http = {request: async (url, options) => {
    assert.equal(url, file);
    assert.equal(options.headers.Range, 'bytes=0-0');
    assert.equal(options.headers.Referer, page);
    assert.equal(options.followRedirects, false);
    return response();
  }};
  const result = await validateCapturedLink(http, file, metadata);
  assert.equal(result.expectedBytes, 5000000);
  assert.deepEqual(result.headers, {Referer: page});
});

test('a ranged reply still requires an exact Content-Range and a one-byte body', async () => {
  for (const headers of [
    {'content-range': undefined, 'content-length': '1'},
    {'content-range': 'bytes 1-1/5000000', 'content-length': '1'},
    {'content-range': 'bytes 0-15/5000000', 'content-length': '16'},
    {'content-range': 'bytes 0-0/0'},
    {'content-type': 'text/html'},
    {'content-length': '2'},
  ]) await assert.rejects(validateCapturedLink({request: async () => response(headers)}, file, metadata), /failed validation/);
  await assert.rejects(validateCapturedLink({request: async () => ({...response(), text: async () => 'xx'})}, file, metadata), /failed validation/);
});

test('redirect probes keep the Referer and validate only the final binary response', async () => {
  const seen = [];
  const http = {request: async (url, options) => {
    seen.push(url);
    assert.equal(options.headers.Referer, page);
    return seen.length === 1 ? {status: 302, headers: {location: gateway}} : response({'content-length': '1'});
  }};
  const result = await validateCapturedLink(http, file, metadata);
  assert.deepEqual(seen, [file, gateway]);
  assert.equal(result.url, gateway, 'download the validated final URL when custom headers disable automatic redirects');
  assert.equal(result.expectedBytes, 5000000);
});
