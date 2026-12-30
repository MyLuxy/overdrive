import assert from 'node:assert/strict';
import test from 'node:test';
import {createSourceResolver, sourceKind} from './download-sources.js';
import {pausedFilter, pausedSource} from './paused-hosts.js';

const page = {provider: 'Rootz', url: 'https://www.rootz.so/d/uRzl2'};
const link = 'https://rootz-files.example.r2.cloudflarestorage.com/users/a/1-Game%5B1%5D.rar?X-Amz-Expires=3600&X-Amz-Signature=ab%2Bc';
function resolver(status, body, headers = {}) {
  const asked = [];
  const sources = createSourceResolver({http: {request: async (url, options) => {
    asked.push([url, options.followRedirects]);
    return {ok: status < 300, status, headers, text: async () => JSON.stringify(body)};
  }}});
  return {asked, run: () => sources.resolve(page)};
}

test('Rootz hands its signed link to the app without a page, exactly as it was signed', async () => {
  assert.equal(sourceKind(page), 'rootz');
  assert.equal(pausedSource(page), false);
  assert.equal(pausedFilter('rootz.so'), false);
  const r = resolver(302, {}, {location: link});
  assert.deepEqual(await r.run(), {url: link, rejectHtml: true});
  assert.deepEqual(r.asked, [['https://www.rootz.so/api/files/proxy-download/uRzl2', false]]);
});

test('Rootz asking for its pause between two downloads makes the queue wait that long', async () => {
  for (const status of [200, 429])
    await assert.rejects(resolver(status, {success: false, rateLimitExceeded: true, retryAfter: 118}).run(),
      error => error.name === 'SourceCooldown' && error.seconds === 123 && error.kind === 'rootz');
});

test('a file removed from Rootz is a dead source, an outage is not', async () => {
  for (const [status, error] of [[404, 'File not found'], [200, 'File has been deleted']])
    await assert.rejects(resolver(status, {success: false, error}).run(), /Source unavailable: the file was removed/);
  await assert.rejects(resolver(502, {}).run(), /Provider HTTP 502/);
});

test('an insecure or foreign Rootz address is refused', async () => {
  await assert.rejects(resolver(302, {}, {location: 'http://files.example/a.rar'}).run(), /insecure redirect/);
  const {sources} = {sources: createSourceResolver({http: {request: () => assert.fail('asked')}})};
  await assert.rejects(sources.resolve({url: 'https://www.rootz.so/pricing'}), /not a Rootz file/);
});
