// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// WebAssembly for a page whose browser has none. web_browser.cpp adds this to the page, when the app asks
// for it, before the page's own scripts (`when` is "start"), and runs it again once the page is there
// ("commit"), for an engine that takes no user scripts. Nothing runs here: a worker made from a Blob that
// uses WebAssembly runs in page-worker.elf instead (worker.js), and every other worker stays with the
// browser. The page's own code runs there as it is, and none of this hides from it.
// The way out is prompt(), which reaches the app synchronously: with the token in front the app takes the
// text for itself (page_workers.cpp), and what it answers is what the workers have sent.
if (typeof WebAssembly !== 'undefined' || typeof Worker !== 'function' || !/^http/.test(location.protocol)) return;
const {prompt, XMLHttpRequest, setTimeout, MessageChannel, MessageEvent, ErrorEvent, EventTarget, DOMException, Promise, navigator} = window;
const RealWorker = window.Worker;

const toBase64 = bytes => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
// Says something to the app: the text goes after its length, so that one cut on the way is noticed ("short")
// and said again in pieces.
const kPiece = 4000;
function say(text) {
  const call = message => prompt.call(window, token + message) || '';
  const answer = call(`${text.length}:${text}`);
  if (answer !== 'short') return answer;
  for (let i = 0; i < text.length; i += kPiece) call(`+${text.slice(i, i + kPiece)}`);
  return call(`${text.length}:`);
}
// A line for the app's log.
const tell = text => setTimeout(() => say(`L${text}`), 0);
const fromBase64 = text => Uint8Array.from(atob(text), letter => letter.charCodeAt(0));

// ---- WebAssembly, as far as a page needs it to prepare a module for its workers ----
const modules = new WeakMap();
const bytesOf = source => {
  if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice();
  if (source instanceof ArrayBuffer) return new Uint8Array(source).slice();
  throw new TypeError('WebAssembly: the first argument must be a buffer source');
};
const errors = {};
for (const name of ['CompileError', 'LinkError', 'RuntimeError']) {
  errors[name] = {[name]: class extends Error {}}[name];
  Object.defineProperty(errors[name].prototype, 'name', {value: name, writable: true, configurable: true});
}
// What is wrong with a module, or nothing. The workers' own engine says, unless it is not there yet.
const wrong = bytes => {
  if ([0, 97, 115, 109, 1, 0, 0, 0].some((byte, i) => bytes[i] !== byte)) return 'expected magic word 00 61 73 6d and version 1';
  return say(`?${toBase64(bytes)}`);
};
class Module {
  constructor(source) {
    const bytes = bytesOf(source), problem = wrong(bytes);
    if (problem) throw new errors.CompileError(`WebAssembly.Module(): ${problem}`);
    modules.set(this, bytes);
  }
}
const onlyInWorkers = name => ({[name]: class { constructor() { throw new errors.LinkError(`WebAssembly.${name}(): this browser runs WebAssembly only in workers`); } }}[name]);
const Instance = onlyInWorkers('Instance');
window.WebAssembly = Object.assign(Object.create(Object.prototype, {[Symbol.toStringTag]: {value: 'WebAssembly', configurable: true}}), {
  Module, Instance, Memory: onlyInWorkers('Memory'), Table: onlyInWorkers('Table'), Global: onlyInWorkers('Global'), ...errors,
  validate(source) { return !wrong(bytesOf(source)); },
  async compile(source) { return new Module(source); },
  async instantiate(source, imports) { return new Instance(modules.has(source) ? source : new Module(source), imports); },
});
Object.defineProperty(window, 'WebAssembly', {enumerable: false});
for (const type of [Module, Instance]) Object.defineProperty(type.prototype, Symbol.toStringTag, {value: `WebAssembly.${type.name}`, configurable: true});

// ---- the workers that run in the app ----
const {encode, decode} = cloning({
  toBase64, fromBase64, Failure: DOMException,
  moduleBytes: value => modules.get(value) || null,
  makeModule: bytes => { const module = Object.create(Module.prototype); modules.set(module, bytes); return module; },
});
const kFast = 40, kSlow = 250, kQuiet = 50; // milliseconds between two looks; looks without news before the slow pace
const live = new Map(), page = Array.from(crypto.getRandomValues(new Uint32Array(2)), part => part.toString(36)).join('');
let waiting = [['hello']], planned = false, looking = false, quiet = 0, made = 0;

function trade() {
  const sending = waiting;
  waiting = [];
  const answer = say(sending.length ? `X${JSON.stringify(sending)}` : '');
  let news = [];
  try { news = JSON.parse(answer || '[]'); } catch (error) { console.error(error); }
  quiet = news.length || sending.length ? 0 : quiet + 1;
  for (const [what, id, value] of news) {
    if (what === 'gone') for (const worker of [...live.values()]) { live.delete(worker.id); worker.fail('The worker stopped'); }
    const worker = live.get(id);
    if (worker && what === 'message') worker.receive(value);
    if (worker && what === 'error') worker.fail(value);
  }
}
const look = () => { looking = false; trade(); follow(); };
const follow = () => { if (live.size && !looking) { looking = true; setTimeout(look, quiet > kQuiet ? kSlow : kFast); } };
// What one turn of the page sends goes together.
const send = item => {
  waiting.push(item);
  if (planned) return;
  planned = true;
  Promise.resolve().then(() => { planned = false; trade(); follow(); });
};

const handlers = new WeakMap();
class AppWorker extends EventTarget {
  constructor(source, href, options) {
    super();
    this.id = `${page}-${++made}`;
    const {userAgent, appVersion, platform, language, languages, hardwareConcurrency, onLine} = navigator;
    live.set(this.id, this);
    send(['start', this.id, source, JSON.stringify({id: this.id, name: String(options && options.name || ''), location: href, origin: location.origin,
      navigator: {userAgent, appVersion, platform, language, languages, hardwareConcurrency, onLine}})]);
  }
  postMessage(value, given) {
    const list = Array.isArray(given) ? given : given && given.transfer || [];
    if (list.some(item => !(item instanceof ArrayBuffer))) throw new DOMException('Only an ArrayBuffer can be transferred to this worker.', 'DataCloneError');
    const data = encode(value);
    if (list.length) new MessageChannel().port1.postMessage(null, list); // empties them here
    if (live.has(this.id)) send(['post', this.id, data]);
  }
  terminate() { if (live.delete(this.id)) send(['stop', this.id]); }
  receive(data) {
    let event;
    try { event = new MessageEvent('message', {data: decode(data)}); } catch (error) { event = new MessageEvent('messageerror'); }
    this.dispatchEvent(event);
  }
  fail(message) {
    tell(`worker error: ${message}`);
    this.dispatchEvent(new ErrorEvent('error', {message: String(message), cancelable: true}));
  }
}
for (const type of ['message', 'messageerror', 'error']) Object.defineProperty(AppWorker.prototype, `on${type}`, {
  configurable: true, enumerable: true,
  get() { const own = handlers.get(this); return own && own[type] || null; },
  set(handler) {
    const own = handlers.get(this) || {};
    handlers.set(this, own);
    if (!(type in own)) this.addEventListener(type, event => { if (typeof own[type] === 'function') own[type].call(this, event); });
    own[type] = typeof handler === 'function' ? handler : null;
  },
});
Object.setPrototypeOf(AppWorker.prototype, RealWorker.prototype);

// What worker.js does not have: a script that names any of these stays with the browser.
const kOutside = /\b(importScripts|fetch|XMLHttpRequest|WebSocket|WebTransport|EventSource|indexedDB|caches|BroadcastChannel|SharedArrayBuffer|OffscreenCanvas|createImageBitmap|FileReaderSync|new\s+Worker)\b/;
// The script of a worker for the app, or null.
function scriptOf(href, options) {
  if (!href.startsWith('blob:') || options && options.type === 'module') return null;
  try {
    const request = new XMLHttpRequest();
    request.open('GET', href, false);
    request.send();
    const source = request.responseText;
    if (!/\bWebAssembly\b/.test(source)) return null;
    const outside = kOutside.exec(source);
    if (!outside) return source;
    tell(`a worker stays with the browser: it uses ${outside[0]}`);
  } catch (error) { tell(`a worker stays with the browser: ${error.message}`); }
  return null;
}
window.Worker = function Worker(url, options) {
  if (!new.target) throw new TypeError("Constructor Worker requires 'new'");
  const href = String(url), source = scriptOf(href, options);
  return source === null ? Reflect.construct(RealWorker, arguments.length > 1 ? [url, options] : [url], new.target === window.Worker ? RealWorker : new.target) : new AppWorker(source, href, options);
};
window.Worker.prototype = RealWorker.prototype;
Object.defineProperty(window, 'Worker', {enumerable: false});
tell(`WebAssembly added at the page's ${when}, ${navigator.hardwareConcurrency} threads`);
addEventListener('pagehide', () => { if (live.size) { live.clear(); waiting = [['hello']]; trade(); } });
