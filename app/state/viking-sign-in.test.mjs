import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {openVikingSignIn} = await import('./viking-sign-in.js');

const LOGIN = 'https://vikingfile.com/login';
const SESSION = {name: 'PHPSESSID', value: 'secret', domain: 'vikingfile.com', path: '/', secure: true};
const IN = '<input type="hidden" id="user" name="user" value="Ab12Cd34Ef"><a href="/logout">';
const OUT = '<input type="hidden" id="user" name="user" value=""><a href="/login">';

function fixture({cookies = () => ({error: '', cookies: [SESSION]}), runs = true, hash = ''} = {}) {
  const f = {opened: [], closed: 0, scripts: [], signedIn: [], hashes: [], fields: [], drawn: [], ends: [], logs: [], timers: []};
  const browser = {open(url, listener, options) {
    f.opened.push({url, options}); f.send = listener;
    return {width: 1280, height: 720, cookies, close: () => { f.closed++; }, run: script => { f.scripts.push(script); return runs; },
      move() {}, press() {}, scroll() {}, back() {}, reload() {}};
  }};
  f.page = openVikingSignIn({browser, account: {snapshot: () => ({hash}), signIn: (found, typed) => { f.signedIn.push(found); f.hashes.push(typed); }}, later: (run, ms) => f.timers.push({run, ms}), log: line => f.logs.push(line),
    onEvent: event => f.drawn.push(event.type), onField: value => f.fields.push(value), onDone: () => f.ends.push('done'), onFailed: () => f.ends.push('failed')});
  f.goTo = url => { f.send({type: 'page', links: [url]}); f.send({type: 'loaded'}); };
  f.home = tags => f.send({type: 'answer', text: JSON.stringify({home: tags})});
  return f;
}

test('signed in: the session is kept once the site itself says so', () => {
  const f = fixture();
  assert.equal(f.opened[0].url, LOGIN);
  assert.deepEqual([f.opened[0].options.ownCookies, f.opened[0].options.webAssembly], [true, true]);
  assert.ok(f.opened[0].options.stayOn.includes('vikingfile.com'));
  f.goTo(LOGIN);
  f.timers.shift().run();
  assert.equal(f.opened.length, 1);
  assert.equal(f.scripts.length, 0);
  // The site's other pages, with nobody signed in yet.
  f.goTo('https://vikingfile.com/premium');
  assert.match(f.scripts[0], /^fetch\("\/"/);
  f.home(OUT);
  assert.deepEqual([f.signedIn, f.ends], [[], []]);
  f.goTo(LOGIN);
  assert.equal(f.timers.length, 0, 'the cookies are looked for once');
  f.goTo('https://vikingfile.com/files');
  f.home(IN);
  assert.deepEqual(f.signedIn, [[SESSION]]);
  assert.deepEqual([f.ends, f.closed], [['done'], 1]);
  f.home(IN); f.page.close(); f.page.clicked(); f.page.type('x'); f.page.reload();
  assert.deepEqual([f.signedIn.length, f.ends, f.closed], [1, ['done'], 1]);
  assert.doesNotMatch(f.logs.join('\n'), /secret|Ab12Cd34Ef/);
});

test('an engine that writes no cookies down keeps the session in its own pages', () => {
  const f = fixture({cookies: () => ({error: 'the engine wrote none, errno 2', cookies: []})});
  f.goTo(LOGIN);
  f.timers.shift().run();
  assert.equal(f.closed, 1);
  assert.deepEqual(f.opened.map(({url, options}) => [url, options.ownCookies]), [[LOGIN, true], [LOGIN, false]]);
  f.goTo(LOGIN);
  f.goTo('https://vikingfile.com/');
  f.home(IN);
  assert.deepEqual(f.signedIn, [[]]);
  assert.deepEqual(f.ends, ['done']);
  assert.match(f.logs[0], /errno 2/);
});

test('a page closed by the player, a crash and an engine without scripts end it once', () => {
  const closed = fixture();
  closed.goTo(LOGIN);
  closed.page.close();
  closed.timers.shift().run();
  closed.send({type: 'crashed', error: 'late'});
  assert.deepEqual([closed.opened.length, closed.closed, closed.ends], [1, 1, []]);
  const crashed = fixture();
  crashed.send({type: 'crashed', error: 'gone'});
  assert.deepEqual([crashed.ends, crashed.closed], [['failed'], 1]);
  const mute = fixture({runs: false});
  mute.page.clicked();
  assert.deepEqual(mute.ends, [], 'nothing to select before the page is there');
  mute.goTo(LOGIN);
  mute.page.clicked();
  assert.deepEqual(mute.ends, ['failed']);
  const noise = fixture();
  for (const text of ['', '{', 'null', '{"home":1}', '{"field":2}']) noise.send({type: 'answer', text});
  assert.deepEqual([noise.fields, noise.signedIn, noise.ends, noise.drawn], [[], [], [], []]);
});

test('the saved hash is filled in again, only in VikingFile\'s own sign-in form', () => {
  const f = fixture({hash: 'Ab12Cd34Ef'}), written = [];
  f.goTo(LOGIN);
  assert.equal(f.scripts.length, 1);
  class HTMLInputElement {
    tagName = 'INPUT'; #value = '';
    get value() { return this.#value; }
    set value(next) { this.#value = next; written.push(next); }
    dispatchEvent(event) { written.push(event.type); }
  }
  const input = new HTMLInputElement(), location = {origin: 'https://vikingfile.com'};
  const page = vm.createContext({location, document: {getElementById: id => id === 'hash' ? input : null}, Event: class { constructor(type) { this.type = type; } }});
  const run = () => vm.runInContext(`(answer=>{${f.scripts[0]}\n})(()=>{})`, page);
  location.origin = 'https://vik1ngf1le.online';
  run();
  assert.deepEqual(written, []);
  location.origin = 'https://vikingfile.com';
  run();
  run();
  assert.deepEqual(written, ['Ab12Cd34Ef', 'input', 'change'], 'a field with something in it is left alone');
  // What the player types over it is what the next page gets, and what is saved.
  f.page.type('Zz98Yy76Xx');
  f.goTo('https://vikingfile.com/login?error');
  assert.match(f.scripts.at(-1), /Zz98Yy76Xx/);
  f.goTo('https://vikingfile.com/register');
  assert.equal(f.scripts.length, 3);
  f.page.type('not the hash');
  f.goTo('https://vikingfile.com/files');
  f.home(IN);
  assert.deepEqual(f.hashes, ['Zz98Yy76Xx']);
  assert.doesNotMatch(f.logs.join('\n'), /Zz98|Ab12/);
});

// The scripts run in the page, against just enough of one.
test('the field the player selects is read and written as a keyboard would', async () => {
  const f = fixture(), answers = [], heard = [];
  class HTMLInputElement {
    #value = 'old';
    tagName = 'INPUT'; type = 'text'; readOnly = false; disabled = false;
    get value() { return this.#value; }
    set value(next) { this.#value = next; }
    dispatchEvent(event) { heard.push([event.type, event.bubbles]); }
  }
  const input = new HTMLInputElement(), document = {activeElement: input};
  // What a page's own framework may put in front of the field.
  Object.defineProperty(input, 'value', {get: () => 'framework', set() { throw new Error('not through the page'); }, configurable: true});
  const plain = () => { delete input.value; };
  const page = vm.createContext({document, answer: value => answers.push(value), setTimeout: run => run(),
    Event: class { constructor(type, {bubbles}) { this.type = type; this.bubbles = bubbles; } },
    fetch: async url => ({text: async () => `<p>Ab</p>${IN}<script>x</script>`, url})});
  const run = script => vm.runInContext(`(answer=>{${script}\n})(answer)`, page);
  f.goTo(LOGIN);
  f.page.clicked(); f.page.type('a"b\\c\u2028');
  run(f.scripts[1]);
  plain();
  assert.equal(input.value, 'a"b\\c\u2028');
  assert.deepEqual(heard, [['input', true], ['change', true]]);
  run(f.scripts[0]);
  f.send({type: 'answer', text: answers.pop()});
  assert.deepEqual(f.fields, ['a"b\\c\u2028']);
  for (const [name, value] of [['type', 'checkbox'], ['readOnly', true], ['tagName', 'CAP-WIDGET']]) {
    const before = input[name];
    input[name] = value;
    run(f.scripts[0]); run(f.scripts[1]);
    input[name] = before;
  }
  document.activeElement = null;
  run(f.scripts[0]); run(f.scripts[1]);
  assert.deepEqual([answers.length, heard.length], [0, 2]);
  f.goTo('https://vikingfile.com/files');
  run(f.scripts[2]);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(JSON.parse(answers.pop()), {home: IN});
});
