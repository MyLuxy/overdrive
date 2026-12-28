import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {cookieHeader, createVikingAccount, vikingPageState, withVikingAccount} = await import('./viking-account.js');

const PAGE = 'https://vikingfile.com/f/Abc123XyZ9';
const FILE = 'https://ar.vikingfile.com/d/Abc123XyZ9/Game.pkg?token=signed';
const SESSION = {name: 'PHPSESSID', value: 'sess', domain: 'vikingfile.com', path: '/', secure: true};
const IN = '<input type="hidden" id="user" name="user" value="Ab12Cd34Ef"><a href="/logout">Log out</a>';
const OUT = '<input type="hidden" id="user" name="user" value=""><a class="x" href="/login">Log in</a>';
const part = (bytes = 5000) => ({status: 206, headers: {'content-range': `bytes 0-0/${bytes}`, 'content-type': 'application/octet-stream'}});
const cookieOf = call => call.options.headers.Cookie || '';

function setup(answer, {jars = [{error: '', cookies: [SESSION]}], settings = {vikingUser: 7, speedLimit: 5}} = {}) {
  const calls = [], logs = [], clock = {at: 0};
  let saved = {...settings};
  const http = {async request(url, options) {
    calls.push({url, options});
    const found = await answer(url, options);
    if (found instanceof Error) throw found;
    return {status: 200, headers: {}, ...found, text: async () => found.text || ''};
  }};
  const account = createVikingAccount({http, cookies: user => typeof jars === 'function' ? jars(user) : jars,
    now: () => clock.at,
    read: () => ({...saved}), write: next => { saved = next; }, log: line => logs.push(line)});
  return {account, calls, logs, clock, saved: () => saved, setSaved: next => { saved = next; }};
}
const site = (page, file = () => part()) => (url, options) =>
  url === 'https://vikingfile.com/' ? {text: IN} : url === PAGE ? page : file(url, options);

test('the page says whether the session is signed in', () => {
  assert.equal(vikingPageState(IN), 'in');
  assert.equal(vikingPageState(OUT), 'out');
  assert.equal(vikingPageState(IN + OUT), 'unknown');
  assert.equal(vikingPageState('<h1>Just a moment...</h1>'), 'unknown');
  assert.equal(vikingPageState(IN.replace('/logout', '/login')), 'unknown');
});

test('a cookie goes only to its own host and path, over HTTPS', () => {
  const wide = {...SESSION, name: 'wide', domain: '.vikingfile.com'};
  const deep = {...SESSION, name: 'deep', path: '/f'};
  const all = [wide, deep, SESSION];
  assert.equal(cookieHeader(all, PAGE), 'PHPSESSID=sess; wide=sess; deep=sess');
  assert.equal(cookieHeader(all, 'https://vikingfile.com/files'), 'PHPSESSID=sess; wide=sess');
  assert.equal(cookieHeader(all, FILE), 'wide=sess');
  assert.equal(cookieHeader(all, 'http://vikingfile.com/f/x'), '');
  assert.equal(cookieHeader(all, 'https://notvikingfile.com/'), '');
  assert.equal(cookieHeader(all, 'https://vikingfile.com.example/'), '');
  const big = {...SESSION, name: 'big', value: 'x'.repeat(1995)};
  assert.equal(cookieHeader([big, SESSION], PAGE), 'PHPSESSID=sess');
});

test('without an account nothing is read or asked, and the source goes on as before', async () => {
  const {account, calls} = setup(() => new Error('no request expected'), {settings: {}, jars: () => { throw new Error('cookies read'); }});
  const direct = {resolve: async () => 'as before'};
  assert.equal(await withVikingAccount(direct, account).resolve({url: PAGE}, {}), 'as before');
  assert.equal(await account.check(), '');
  assert.deepEqual(account.headersFor(PAGE), {});
  assert.equal(calls.length, 0);
});

test('a premium page redirects to the file: no browser, and the storage never sees the session', async () => {
  const storage = 'https://bucket.r2.cloudflarestorage.com/Game.pkg?X-Amz-Signature=secret';
  const {account, calls, logs} = setup(site({status: 302, headers: {location: '/d/Abc123XyZ9/Game.pkg'}},
    url => url.startsWith('https://vikingfile.com/d/') ? {status: 302, headers: {location: storage}} : part(1234)));
  const found = await withVikingAccount({resolve: () => assert.fail('not needed')}, account).resolve({url: PAGE}, {});
  assert.deepEqual(found, {url: storage, rejectHtml: true, expectedBytes: 1234});
  assert.deepEqual(calls.map(cookieOf), ['PHPSESSID=sess', 'PHPSESSID=sess', 'PHPSESSID=sess', '']);
  assert.ok(calls.every(call => call.options.followRedirects === false));
  assert.equal(account.snapshot().state, 'in');
  assert.doesNotMatch(logs.join('\n'), /sess\b|secret|Abc123XyZ9/);
});

test('a page of another VikingFile address is asked on the site the session belongs to', async () => {
  const {account} = setup(site({text: `<script>x="${FILE.replace('ar.', '').replace(/\//g, '\\/')}"</script>`}));
  const found = await account.resolve({browserUrl: 'https://vik1ngfile.site/f/Abc123XyZ9', url: 'x'});
  assert.equal(found.url, 'https://vikingfile.com/d/Abc123XyZ9/Game.pkg?token=signed');
  assert.equal(found.vikingSession, undefined);
});

test('a link that also wants the session is marked, and its cookies are not in the options', async () => {
  const wide = {...SESSION, domain: '.vikingfile.com'};
  const {account} = setup(site({status: 302, headers: {location: FILE}}, (url, options) => options.headers.Cookie ? part() : {status: 403}),
    {jars: [{error: '', cookies: [wide]}]});
  const found = await account.resolve({url: PAGE});
  assert.deepEqual(found, {url: FILE, rejectHtml: true, expectedBytes: 5000, vikingSession: true});
  assert.deepEqual(account.headersFor(FILE), {Cookie: 'PHPSESSID=sess'});
  assert.deepEqual(account.headersFor('https://bucket.r2.cloudflarestorage.com/x'), {});
});

test('whatever does not give a file falls back to the source as before', async () => {
  const link = `<a href="https://vikingfile.com/d/Abc123XyZ9/Game.pkg">`;
  const cases = {
    'signed out': url => url === 'https://vikingfile.com/' ? {text: OUT} : assert.fail('page asked'),
    'site down': () => new Error('network https://vikingfile.com/d/secret'),
    'human check on the page': site({text: `<div class="cf-turnstile"></div>${link}`}),
    'free account, no link': site({text: '<h1>Game.pkg</h1>'}),
    'refused page': site({status: 403}),
    'unknown host': site({status: 302, headers: {location: 'https://ads.example/d/file'}}),
    'plain http': site({status: 302, headers: {location: 'http://ar.vikingfile.com/d/file'}}),
    'back to the page': site({status: 302, headers: {location: '/login'}}),
    'a web page, not a file': site({text: link}, () => ({status: 200, headers: {'content-type': 'text/html'}})),
    'endless redirects': site({text: link}, url => ({status: 302, headers: {location: url}})),
  };
  for (const [name, answer] of Object.entries(cases)) {
    const {account, logs} = setup(answer);
    assert.equal(await withVikingAccount({resolve: async () => 'as before'}, account).resolve({url: PAGE}, {}), 'as before', name);
    assert.equal(logs.length, 1, name);
    assert.doesNotMatch(logs[0], /secret|sess\b/, name);
  }
});

test('a cancelled download is not taken for a failed account', async () => {
  const signal = {aborted: true, addEventListener() {}, removeEventListener() {}};
  const {account} = setup(() => Object.assign(new Error('stopped'), {name: 'AbortError'}));
  await assert.rejects(account.resolve({url: PAGE}, signal), {name: 'AbortError'});
});

test('the captured link and other hosts never go through the account', async () => {
  const {account, calls} = setup(() => assert.fail('no request expected'));
  const sources = withVikingAccount({resolve: async () => 'as before'}, account);
  assert.equal(await sources.resolve({url: PAGE}, {directURL: FILE}), 'as before');
  assert.equal(await sources.resolve({url: 'https://akirabox.com/abcdefgh12/file'}, {}), 'as before');
  assert.equal(await sources.resolve({url: 'https://vikingfile.com/d/Abc123XyZ9/Game.pkg'}, {}), 'as before');
  assert.equal(calls.length, 0);
});

test('the second jar is tried, and an unreadable one says why', async () => {
  const {account, logs} = setup((url, options) => ({text: options.headers.Cookie.includes('good') ? IN : OUT}), {jars: [
    {error: 'errno 13', cookies: []}, {error: '', cookies: [SESSION]}, {error: '', cookies: [{...SESSION, value: 'good'}]}]});
  assert.equal(await account.check(), 'in');
  assert.match(logs[0], /errno 13/);
});

test('linking keeps the other settings, saves no cookie, and the service picks it up', () => {
  const {account, saved, setSaved} = setup(() => assert.fail(), {settings: {speedLimit: 5}});
  const seen = [];
  account.subscribe(value => seen.push(value));
  account.link(42);
  assert.deepEqual(saved(), {speedLimit: 5, vikingUser: 42});
  account.link(0);
  assert.deepEqual(saved(), {speedLimit: 5});
  setSaved({vikingUser: 9});
  account.reload();
  assert.equal(account.enabled(), true);
  assert.deepEqual(seen.map(value => value.linked), [false, true, false, true]);
});

test('an account whose page still asks for the check is not asked again for a while', async () => {
  let premium = false;
  const {account, calls, clock} = setup((url, options) => site(premium ? {status: 302, headers: {location: FILE}} : {text: '<div class="cf-turnstile"></div>'})(url, options));
  assert.equal(await account.resolve({url: PAGE}), null);
  assert.equal(calls.length, 2);
  premium = true;
  assert.equal(await account.resolve({url: PAGE}), null);
  assert.equal(calls.length, 2, 'the browser opens at once');
  clock.at = 11 * 60e3;
  assert.equal((await account.resolve({url: PAGE})).url, FILE);
  assert.equal((await account.resolve({url: PAGE})).url, FILE, 'a premium account is asked every time');
});

test('its own link may lead to a server never seen before, which gets no cookies', async () => {
  const storage = 'https://files.example.net/Game.pkg?sig=secret';
  const {account, calls} = setup(site({status: 302, headers: {location: '/d/Abc123XyZ9/Game.pkg'}},
    url => url.startsWith('https://vikingfile.com/d/') ? {status: 302, headers: {location: storage}} : part(1234)));
  const found = await withVikingAccount({resolve: () => assert.fail('not needed')}, account).resolve({url: PAGE}, {});
  assert.equal(found.url, storage);
  assert.equal(cookieOf(calls.at(-1)), '');
});
