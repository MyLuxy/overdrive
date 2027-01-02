import assert from 'node:assert/strict';
import test from 'node:test';
import {createSourceResolver, FILEKEEPER_FAILED} from './download-sources.js';

const code = 'abc123def456';
const page = `https://datanodes.to/${code}`;
const file = 'https://tunnel5.dlproxy.uk/12345678/abcdefghijklmnopqrstuvwxyz0123456789?sig=abcdefgh';
const html = body => ({ok: true, status: 200, headers: {'content-type': 'text/html'}, text: async () => body});
const redirect = url => ({ok: false, status: 302, headers: {location: url}, text: async () => ''});
const head = {ok: true, status: 200, headers: {'content-type': 'application/octet-stream', 'content-length': '7654321'}};
const form = (extra = '') => `<form action="/download" method="POST"><input name="op" value="download2">
  <input name="id" value="${code}"><input name="rand" value="server&amp;nonce">${extra}</form>`;
function fixture(handler, wait = async () => {}) {
  const calls = [], waits = [];
  const resolver = createSourceResolver({http: {request: async (url, options) => {
    calls.push({url, ...options}); return handler(url, options, calls.length);
  }}, wait: async (ms, signal) => {waits.push(ms); await wait(ms, signal);}});
  return {calls, waits, resolve: (url = page, signal) => resolver.resolve({url}, {signal})};
}

test('DataNodes follows its published form, nonce, countdown and JSON link without opening a browser', async () => {
  const f = fixture((url, options) => {
    if (options.method === 'HEAD') return head;
    if (options.method === 'POST') {
      assert.equal(url, 'https://datanodes.to/download');
      assert.match(options.body, /rand=server%26nonce/);
      assert.equal(options.headers.Origin, 'https://datanodes.to');
      assert.equal(options.headers.Cookie, `lang=english; file_code=${code}`);
      return {ok: true, status: 200, headers: {'content-type': 'application/json'}, text: async () => JSON.stringify({url: file})};
    }
    return html(form());
  });
  const found = await f.resolve();
  assert.equal(found.url, file);
  assert.equal(found.expectedBytes, 7654321);
  assert.equal(found.headers.Referer, page);
  assert.deepEqual(f.waits, [5000]);
  assert.equal(f.calls.length, 3);
});

test('FileKeeper reads the real form fields before waiting and posting', async () => {
  const url = `https://filekeeper.net/${code}`;
  const f = fixture((_, options) => options.method === 'HEAD' ? head :
    options.method === 'POST' ? redirect(file) : html(form('<input name="csrf_token" value="nonce">')));
  assert.equal((await f.resolve(url)).url, file);
  assert.match(f.calls[1].body, /csrf_token=nonce/);
  assert.equal(f.calls[1].url, 'https://filekeeper.net/download');
  assert.equal(f.calls[2].headers.Referer, url);
});

test('real FileKeeper redirect keeps the public file selector and reads its JavaScript button metadata', async () => {
  const origin = 'https://filekeeper.net';
  const source = `${origin}/${code}`;
  const f = fixture((url, options) => {
    if (options.method === 'HEAD') {
      assert.equal(options.headers.Cookie, undefined, 'file-code cookies must not reach a CDN');
      assert.equal(options.headers.Referer, origin + '/download');
      return head;
    }
    assert.equal(options.headers.Cookie, `lang=english; file_code=${code}`);
    if (url === source) return redirect(origin + '/download');
    assert.equal(url, origin + '/download');
    if (options.method === 'POST') {
      assert.match(options.body, /rand=published-nonce/);
      assert.match(options.body, /method_free=Free%20download/);
      assert.match(options.body, /referer=https%3A%2F%2Fexample.org%2F%3Fa%3D1%26b%3D2/);
      assert.equal(options.headers.Referer, origin + '/download');
      return redirect(file);
    }
    return html(`<div id="download-countdown" data-countdown="5" data-code="${code}"
      data-rand="published-nonce" data-referer="https://example.org/?a=1&amp;b=2"
      data-method="" data-has-captcha="false" data-has-password="false"></div>
      <a id="download-link" href="#">click here</a>
      <script>const example = '<div class="cf-turnstile"></div>';</script>`);
  });
  assert.equal((await f.resolve(source)).url, file);
  assert.equal(f.calls.length, 4);
  assert.deepEqual(f.waits, [5000]);
});

test('FileKeeper metadata requesting a password or CAPTCHA never submits a free form', async () => {
  for (const flag of ['password', 'captcha']) {
    const f = fixture(() => html(`<div id="download-countdown" data-code="${code}" data-has-${flag}="true"></div>`));
    await assert.rejects(f.resolve(`https://filekeeper.net/${code}`), {name: 'Error', message: FILEKEEPER_FAILED});
    assert.equal(f.calls.length, 1);
  }
});

test('the DataNodes Continue button supplies its published form value', async () => {
  const f = fixture((_, options) => {
    if (options.method === 'HEAD') return head;
    if (options.method === 'POST') {
      assert.match(options.body, /method_free=Free%20Download%20%3E%3E/);
      return redirect(file);
    }
    return html(form('<button type="submit" name="method_free" value="Free Download &gt;&gt;">Continue</button>'));
  });
  assert.equal((await f.resolve()).url, file);
});

test('DataNodes submits download1 once and waits for the final download2 form', async () => {
  const f = fixture((_, options) => {
    if (options.method === 'HEAD') return head;
    if (!options.method) return html(form().replace('value="download2"', 'value="download1"'));
    if (options.body.includes('op=download1')) return html(form().replace('server&amp;nonce', 'next-nonce'));
    assert.match(options.body, /rand=next-nonce/);
    return redirect(file);
  });
  assert.equal((await f.resolve()).url, file);
  assert.equal(f.calls.filter(c => c.method === 'POST').length, 2);
  assert.deepEqual(f.waits, [5000]);
});

test('a repeated final form is not resubmitted and an excessive countdown needs the browser', async () => {
  for (const body of [form(), '<div data-countdown="120"></div>' + form()]) {
    const f = fixture(() => html(body));
    await assert.rejects(f.resolve(), {name: 'BrowserRequired'});
    assert.ok(f.calls.filter(c => c.method === 'POST').length <= 1);
  }
});

test('a signed gateway refusing HEAD is checked with an exact bounded range', async () => {
  const f = fixture((url, options) => {
    if (options.method === 'HEAD') return {ok: false, status: 405, headers: {}};
    if (url === file) {
      assert.equal(options.maxBytes, 8192);
      assert.equal(options.headers.Range, 'bytes=0-0');
      return {ok: true, status: 206, headers: {'content-type': 'application/octet-stream', 'content-range': 'bytes 0-0/100'}, text: async () => 'x'};
    }
    return redirect(file);
  });
  assert.equal((await f.resolve()).expectedBytes, 100);
});

test('text responses, false ranges and missing total sizes are never direct downloads', async () => {
  for (const headers of [
    {'content-type': 'text/html', 'content-range': 'bytes 0-0/100'},
    {'content-type': 'application/octet-stream', 'content-range': 'bytes 1-1/100'},
    {'content-type': 'application/octet-stream'},
  ]) {
    const f = fixture((url, options) => options.method === 'HEAD' ? {ok: false, status: 405, headers: {}} :
      url === file ? {ok: true, status: 206, headers, text: async () => 'x'} : redirect(file));
    await assert.rejects(f.resolve(), {name: 'BrowserRequired'});
  }
});

test('both DataNodes domains work and whole-URL encoding is decoded only once', async () => {
  for (const domain of ['datanodes.to', 'datanodes.co']) {
    const signed = file + '%2Btoken';
    const f = fixture((_, options) => options.method === 'HEAD' ? head :
      {ok: true, status: 200, headers: {'content-type': 'application/json'}, text: async () => JSON.stringify({url: encodeURIComponent(signed)})});
    assert.equal((await f.resolve(`https://${domain}/${code}`)).url, signed);
  }
});

test('a challenge and an unavailable file stop before any form submission', async () => {
  for (const response of [html('<div class="cf-turnstile"></div>' + form()),
    {ok: false, status: 404, headers: {}, text: async () => 'File removed'}]) {
    const f = fixture(() => response);
    await assert.rejects(f.resolve(), /Browser verification required|Source unavailable/);
    assert.equal(f.calls.length, 1);
    assert.equal(f.waits.length, 0);
  }
});

test('forms cannot submit tokens to another origin or downgrade HTTPS', async () => {
  for (const action of ['https://ads.example/download', 'http://datanodes.to/download']) {
    const f = fixture(() => html(form().replace('action="/download"', `action="${action}"`)));
    await assert.rejects(f.resolve(), /Browser verification required|insecure redirect/);
    assert.equal(f.calls.length, 1);
  }
});

test('cancelling the countdown prevents the POST', async () => {
  const signal = {aborted: false};
  const f = fixture(() => html(form()), async () => {signal.aborted = true;});
  await assert.rejects(f.resolve(page, signal), /Cancelled/);
  assert.equal(f.calls.length, 1);
});

test('a busy FileKeeper gateway is asked for a new link instead of sending the player to the browser', async () => {
  let posts = 0;
  const f = fixture((url, options) => {
    if (options.method === 'POST') return redirect(`${file}${++posts}`);
    if (url.startsWith(file)) return url.endsWith('1') && posts === 1 ? {ok: false, status: 503, headers: {'retry-after': '60'}} : head;
    return html(form());
  });
  assert.equal((await f.resolve(`https://filekeeper.net/${code}`)).url, file + '2');
  assert.deepEqual(f.waits, [5000, 5000, 5000]);
});

test('too many requests and a dropped connection are waited out, then named as they are', async () => {
  let first = true;
  const once = fixture((_, options) => {
    if (first) { first = false; return {ok: false, status: 429, headers: {'retry-after': '20'}, text: async () => ''}; }
    return options.method === 'HEAD' ? head : options.method === 'POST' ? redirect(file) : html(form());
  });
  assert.equal((await once.resolve(`https://filekeeper.net/${code}`)).url, file);
  assert.deepEqual(once.waits, [20000, 5000]);
  const always = fixture(() => ({ok: false, status: 429, headers: {}, text: async () => ''}));
  await assert.rejects(always.resolve(`https://filekeeper.net/${code}`), {name: 'Error', message: FILEKEEPER_FAILED});
  assert.deepEqual(always.waits, [5000, 15000, 30000]);
  const full = fixture((url, options) => url.startsWith(file) ? {ok: false, status: 503, headers: {}} : options.method === 'POST' ? redirect(file) : html(form()));
  await assert.rejects(full.resolve(`https://filekeeper.net/${code}`), error => error.name !== 'BrowserRequired' && /503/.test(error.message));
  const offline = fixture(() => { throw new Error('Could not resolve host'); });
  await assert.rejects(offline.resolve(`https://filekeeper.net/${code}`), /Could not resolve host/);
});

test('cancelling while a busy server is waited out stops there', async () => {
  const signal = {aborted: false};
  const f = fixture(() => ({ok: false, status: 503, headers: {}, text: async () => ''}), async () => { signal.aborted = true; });
  await assert.rejects(f.resolve(`https://filekeeper.net/${code}`, signal), /Cancelled/);
  assert.equal(f.calls.length, 1);
});

const gateway = answer => fixture((url, options) =>
  url.startsWith(file) ? answer(options) : options.method === 'POST' ? redirect(file) : html(form()));
const refused = (status, wait) => ({ok: false, status, headers: wait ? {'retry-after': wait} : {}, text: async () => ''});

test("a FileKeeper gateway's 429 hands its ten minutes to the queue, with no other try", async () => {
  const f = gateway(() => refused(429, '600'));
  await assert.rejects(f.resolve(`https://filekeeper.net/${code}`), {name: 'SourceCooldown', status: 429, seconds: 605, kind: 'filekeeper'});
  assert.deepEqual(f.waits, [5000]);
  assert.equal(f.calls.filter(call => call.method === 'POST').length, 1);
});

test('a FileKeeper gateway that names no wait gets the ten minutes too', async () => {
  await assert.rejects(gateway(() => refused(429)).resolve(`https://filekeeper.net/${code}`), {name: 'SourceCooldown', seconds: 605});
});

test('a FileKeeper gateway with under a minute left is waited out in place', async () => {
  let refusals = 0;
  const f = gateway(options => options.method === 'HEAD' ? refusals ? head : refused(429, '52') : (refusals++, refused(429, '52')));
  assert.equal((await f.resolve(`https://filekeeper.net/${code}`)).url, file);
  assert.deepEqual(f.waits, [5000, 52000, 5000]);
  await assert.rejects(gateway(() => refused(429, '52')).resolve(`https://filekeeper.net/${code}`), {name: 'SourceCooldown', seconds: 52});
});

test("filekeeper.net's own long 429 is handed to the queue", async () => {
  await assert.rejects(fixture(() => refused(429, '600')).resolve(`https://filekeeper.net/${code}`), {name: 'SourceCooldown', seconds: 605});
});

test('DataNodes, with no policy, keeps its waits and its error for the same 429', async () => {
  const f = gateway(() => refused(429, '600'));
  await assert.rejects(f.resolve(), error => error.name === 'ProviderBusy' && /HTTP 429/.test(error.message));
  assert.deepEqual(f.waits, [5000, 5000, 5000, 15000, 5000, 30000, 5000]);
});
