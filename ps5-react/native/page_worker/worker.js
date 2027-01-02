// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.

// What a dedicated worker's script finds in page-worker.elf: WebAssembly on the interpreter, messages,
// timers and the usual small helpers. No network and no storage: page.js only sends here workers that do
// not use them. worker.cpp runs this file, after clone.js, as (native, environment) => the three functions
// its loop calls.
const global = globalThis;
const define = (object, members) => {
  for (const [name, member] of Object.entries(members)) Object.defineProperty(object, name, {value: member, writable: true, enumerable: false, configurable: true});
  return object;
};
const tagged = (type, tag) => Object.defineProperty(type.prototype, Symbol.toStringTag, {value: tag, configurable: true});
const enumerable = (type, ...names) => { for (const name of names) Object.defineProperty(type, name, {enumerable: true}); };

// A memory's buffer must not be taken away from under it, nor a pointer to its bytes be kept.
for (const name of ['transfer', 'transferToFixedLength', 'transferToImmutable']) delete ArrayBuffer.prototype[name];

// ---- WebAssembly ----
{
  const bytesOf = (source, where) => {
    if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    if (source instanceof ArrayBuffer) return new Uint8Array(source);
    throw new TypeError(`${where}: Argument 0 must be a buffer source`);
  };
  // [EnforceRange] unsigned long
  const count = (value, what) => {
    const number = Math.trunc(Number(value));
    if (!(number >= 0 && number <= 0xffffffff)) throw new TypeError(`WebAssembly: ${what} must be a number between 0 and 4294967295`);
    return number + 0;
  };
  const limits = (descriptor, where, most) => {
    if (descriptor === null || (typeof descriptor !== 'object' && typeof descriptor !== 'function')) throw new TypeError(`${where}: Argument 0 must be a descriptor`);
    // Each is read and converted in turn, as a page can tell.
    const {initial} = descriptor;
    if (initial === undefined) throw new TypeError(`${where}: Property 'initial' is required`);
    const least = count(initial, "'initial'"), {maximum} = descriptor, top = maximum === undefined ? undefined : count(maximum, "'maximum'");
    if (least > most || top > most) throw new (most === 65536 ? TypeError : RangeError)(`${where}: the size is above the upper bound`);
    if (top < least) throw new RangeError(`${where}: 'maximum' is lower than 'initial'`);
    return [least, top];
  };
  const isModule = value => native.isModule(value);

  class Module {
    constructor(bytes) { return native.moduleNew(bytesOf(bytes, 'WebAssembly.Module()'), new.target.prototype); }
    static exports(module) { return native.moduleExports(module); }
    static imports(module) { return native.moduleImports(module); }
    static customSections(module, name) {
      if (name === undefined) throw new TypeError('WebAssembly.Module.customSections(): Argument 1 is required');
      return native.moduleSections(module, String(name));
    }
  }
  class Instance {
    #exports;
    constructor(module, imports = undefined) {
      if (!isModule(module)) throw new TypeError('WebAssembly.Instance(): Argument 0 must be a WebAssembly.Module');
      if (imports !== undefined && (imports === null || (typeof imports !== 'object' && typeof imports !== 'function'))) throw new TypeError('WebAssembly.Instance(): Argument 1 must be an object');
      this.#exports = native.instantiate(module, imports);
    }
    get exports() { return this.#exports; }
  }
  class Memory {
    constructor(descriptor) { return native.memoryNew(...limits(descriptor, 'WebAssembly.Memory()', 65536), new.target.prototype); }
    grow(delta) { native.memoryBuffer(this); return native.memoryGrow(this, count(delta, 'the delta')); }
    get buffer() { return native.memoryBuffer(this); }
  }
  class Table {
    // A value left out is not the same as undefined.
    constructor(descriptor, ...value) {
      const element = typeof descriptor === 'object' && descriptor ? String(descriptor.element) : '';
      return native.tableNew(element, ...limits(descriptor, 'WebAssembly.Table()', 0xffffffff), new.target.prototype, ...value);
    }
    get length() { return native.tableLength(this); }
    get(index) { native.tableLength(this); return native.tableGet(this, count(index, 'the index')); }
    set(index, ...value) { native.tableLength(this); return native.tableSet(this, count(index, 'the index'), ...value); }
    grow(delta, ...value) { native.tableLength(this); return native.tableGrow(this, count(delta, 'the delta'), ...value); }
  }
  class Global {
    constructor(descriptor, ...value) {
      if (descriptor === null || typeof descriptor !== 'object') throw new TypeError('WebAssembly.Global(): Argument 0 must be a descriptor');
      const {mutable, value: type} = descriptor;
      return native.globalNew(String(type), Boolean(mutable), new.target.prototype, ...value);
    }
    get value() { return native.globalGet(this); }
    set value(value) { native.globalSet(this, value); }
    valueOf() { return native.globalGet(this); }
  }
  const errors = ['CompileError', 'LinkError', 'RuntimeError'].map(name => {
    const type = {[name]: class extends Error {}}[name];
    define(type.prototype, {name});
    return type;
  });
  native.setup(Memory.prototype, Table.prototype, Global.prototype, ...errors);
  enumerable(Module, 'exports', 'imports', 'customSections');
  enumerable(Instance.prototype, 'exports');
  enumerable(Memory.prototype, 'grow', 'buffer');
  enumerable(Table.prototype, 'length', 'get', 'set', 'grow');
  enumerable(Global.prototype, 'value', 'valueOf');
  for (const type of [Module, Instance, Memory, Table, Global]) tagged(type, `WebAssembly.${type.name}`);

  const WebAssembly = define({}, {
    Module, Instance, Memory, Table, Global, CompileError: errors[0], LinkError: errors[1], RuntimeError: errors[2],
    validate(bytes) {
      const source = bytesOf(bytes, 'WebAssembly.validate()');
      try { new Module(source); return true; } catch { return false; }
    },
    async compile(bytes) { return new Module(bytesOf(bytes, 'WebAssembly.compile()')); },
    async instantiate(source, imports = undefined) {
      if (isModule(source)) return new Instance(source, imports);
      const module = new Module(bytesOf(source, 'WebAssembly.instantiate()'));
      return {module, instance: new Instance(module, imports)};
    },
  });
  Object.defineProperty(WebAssembly, Symbol.toStringTag, {value: 'WebAssembly', configurable: true});
  enumerable(WebAssembly, 'validate', 'compile', 'instantiate');
  define(global, {WebAssembly});
}

// ---- events and messages ----
const {encode, decode} = cloning({
  toBase64: native.toBase64, fromBase64: native.fromBase64, Failure: DOMException,
  moduleBytes: value => native.isModule(value) ? new Uint8Array(native.moduleBytes(value)) : null,
  makeModule: bytes => new WebAssembly.Module(bytes),
});
// A clone, and the buffers handed over emptied.
const hand = (value, given) => {
  const list = Array.isArray(given) ? given : given?.transfer ?? [];
  for (const item of list) if (!(item instanceof ArrayBuffer)) throw new DOMException('Only an ArrayBuffer can be transferred here.', 'DataCloneError');
  const out = encode(value);
  for (const item of list) native.detach(item);
  return out;
};

class Event {
  #type; #cancelable;
  constructor(type, {cancelable = false} = {}) { this.#type = String(type); this.#cancelable = cancelable; this.timeStamp = native.now(); }
  target = null; currentTarget = null; defaultPrevented = false; stopped = false;
  get type() { return this.#type; }
  get cancelable() { return this.#cancelable; }
  preventDefault() { if (this.#cancelable) this.defaultPrevented = true; }
  stopPropagation() {}
  stopImmediatePropagation() { this.stopped = true; }
}
class MessageEvent extends Event {
  constructor(type, {data = null, origin = '', lastEventId = '', source = null, ports = [], ...rest} = {}) { super(type, rest); Object.assign(this, {data, origin, lastEventId, source, ports}); }
}
class ErrorEvent extends Event {
  constructor(type, {message = '', filename = '', lineno = 0, colno = 0, error = null, ...rest} = {}) { super(type, rest); Object.assign(this, {message, filename, lineno, colno, error}); }
}
const listening = new WeakMap();
class EventTarget {
  addEventListener(type, listener, options) {
    if (!listener) return;
    const all = listening.get(this) ?? listening.set(this, []).get(this);
    if (!all.some(item => item.type === type && item.listener === listener)) all.push({type: String(type), listener, once: Boolean(options?.once)});
  }
  removeEventListener(type, listener) {
    const all = listening.get(this) ?? [], at = all.findIndex(item => item.type === type && item.listener === listener);
    if (at >= 0) all.splice(at, 1);
  }
  dispatchEvent(event) {
    event.target = event.currentTarget = this;
    const handler = this[`on${event.type}`];
    const run = call => { try { call(); } catch (error) { if (event.type === 'error') native.log(`error in an error handler: ${error}`); else report(error); } };
    if (typeof handler === 'function') run(() => {
      // The global scope's error handler has a signature of its own.
      const out = this === global && event instanceof ErrorEvent ? handler.call(this, event.message, event.filename, event.lineno, event.colno, event.error) : handler.call(this, event);
      if (out === (event instanceof ErrorEvent)) event.preventDefault();
    });
    for (const item of [...listening.get(this) ?? []]) {
      if (event.stopped) break;
      if (item.type !== event.type) continue;
      if (item.once) this.removeEventListener(item.type, item.listener);
      run(() => typeof item.listener === 'function' ? item.listener.call(this, event) : item.listener.handleEvent(event));
    }
    return !event.defaultPrevented;
  }
}
// An error nobody caught: the worker's own handlers first, then the page's.
function report(error) {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const event = new ErrorEvent('error', {message: `Uncaught ${message}`, filename: environment.location, error, cancelable: true});
  if (dispatch(event)) native.send(JSON.stringify(['error', environment.id, event.message]));
}
const dispatch = event => EventTarget.prototype.dispatchEvent.call(global, event);

const tasks = [];
class MessagePort extends EventTarget {
  #other = null; #open = false; #waiting = []; #onmessage = null; #closed = false;
  static join(one, two) { one.#other = two; two.#other = one; }
  get onmessage() { return this.#onmessage; }
  set onmessage(handler) { this.#onmessage = handler; this.start(); }
  postMessage(value, given) {
    const text = hand(value, given), to = this.#other;
    if (!to || to.#closed) return;
    if (to.#open) to.#deliver(text); else to.#waiting.push(text);
  }
  #deliver(text) { tasks.push(() => { if (!this.#closed) this.dispatchEvent(new MessageEvent('message', {data: decode(text)})); }); }
  start() { if (this.#open) return; this.#open = true; for (const text of this.#waiting.splice(0)) this.#deliver(text); }
  close() { this.#closed = true; }
}
class MessageChannel {
  port1 = new MessagePort(); port2 = new MessagePort();
  constructor() { MessagePort.join(this.port1, this.port2); }
}

// ---- timers ----
const timers = new Map();
let lastTimer = 0;
const timer = again => (handler, delay = 0, ...given) => {
  const wait = Math.max(Number(delay) || 0, again ? 1 : 0), call = typeof handler === 'function' ? () => handler.apply(global, given) : () => (0, eval)(String(handler));
  timers.set(++lastTimer, {at: native.now() + wait, wait, again, call});
  return lastTimer;
};
const clear = id => { timers.delete(Number(id)); };

// ---- the rest of the scope ----
class TextEncoder {
  get encoding() { return 'utf-8'; }
  encode(text = '') { return native.encodeText(String(text).toWellFormed()); }
  encodeInto(text, target) {
    let read = 0, written = 0;
    const whole = String(text).toWellFormed(), bytes = this.encode(whole);
    if (bytes.length <= target.length) { target.set(bytes); return {read: whole.length, written: bytes.length}; }
    for (const letter of whole) {
      const part = this.encode(letter);
      if (written + part.length > target.length) break;
      target.set(part, written);
      written += part.length;
      read += letter.length;
    }
    return {read, written};
  }
}
class TextDecoder {
  #fatal; #ignoreBOM; #held = new Uint8Array(0); #started = false;
  constructor(label = 'utf-8', {fatal = false, ignoreBOM = false} = {}) {
    if (!['utf-8', 'utf8', 'unicode-1-1-utf-8'].includes(String(label).trim().toLowerCase())) throw new RangeError(`TextDecoder: the encoding '${label}' is not supported here`);
    this.#fatal = Boolean(fatal);
    this.#ignoreBOM = Boolean(ignoreBOM);
  }
  get encoding() { return 'utf-8'; }
  get fatal() { return this.#fatal; }
  get ignoreBOM() { return this.#ignoreBOM; }
  decode(source = new Uint8Array(0), {stream = false} = {}) {
    let bytes = ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source);
    if (this.#held.length) { const all = new Uint8Array(this.#held.length + bytes.length); all.set(this.#held); all.set(bytes, this.#held.length); bytes = all; }
    const [text, rest, ok] = native.decodeText(bytes, stream);
    if (!ok && this.#fatal) { this.#held = new Uint8Array(0); this.#started = false; throw new TypeError('The encoded data was not valid.'); }
    this.#held = bytes.slice(bytes.length - rest);
    const out = !this.#started && !this.#ignoreBOM && text.startsWith('\ufeff') ? text.slice(1) : text;
    this.#started = stream && (this.#started || text.length > 0);
    return out;
  }
}
const crypto = define(Object.create(null), {
  getRandomValues(view) {
    if (!ArrayBuffer.isView(view) || /Float|DataView/.test(view[Symbol.toStringTag])) throw new DOMException('The data is not of an integer type.', 'TypeMismatchError');
    if (view.byteLength > 65536) throw new DOMException('More than 65536 bytes were asked for.', 'QuotaExceededError');
    native.random(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    return view;
  },
  randomUUID() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = bytes[6] & 15 | 64;
    bytes[8] = bytes[8] & 63 | 128;
    const text = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
  },
  subtle: define(Object.create(null), {
    async digest(algorithm, data) {
      const name = String(typeof algorithm === 'object' ? algorithm.name : algorithm).toUpperCase();
      if (name !== 'SHA-256') throw new DOMException(`${name} is not supported here.`, 'NotSupportedError');
      return native.sha256(ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)).buffer;
    },
  }),
});
const text = value => {
  try { return typeof value === 'string' ? value : value instanceof Error ? `${value.name}: ${value.message}` : typeof value === 'object' ? JSON.stringify(value) : String(value); } catch { return String(value); }
};
const console = {};
for (const level of ['log', 'info', 'debug', 'warn', 'error']) console[level] = (...given) => native.log(`${level}: ${given.map(text).join(' ').slice(0, 500)}`);
console.trace = console.log;

class WorkerGlobalScope extends EventTarget {}
class DedicatedWorkerGlobalScope extends WorkerGlobalScope {}
tagged(DedicatedWorkerGlobalScope, 'DedicatedWorkerGlobalScope');
Object.setPrototypeOf(global, DedicatedWorkerGlobalScope.prototype);
const started = Date.now();
let closing = false;
define(global, {
  self: global, name: environment.name, onmessage: null, onmessageerror: null, onerror: null, onunhandledrejection: null,
  Event, MessageEvent, ErrorEvent, EventTarget, MessagePort, MessageChannel, WorkerGlobalScope, DedicatedWorkerGlobalScope,
  postMessage(value, given) { const data = hand(value, given); native.send(JSON.stringify(['message', environment.id, data])); },
  close() { closing = true; },
  setTimeout: timer(false), setInterval: timer(true), clearTimeout: clear, clearInterval: clear,
  structuredClone: (value, given) => decode(hand(value, given)),
  performance: define(Object.create(null), {now: () => native.now(), timeOrigin: started}),
  TextEncoder, TextDecoder, crypto, console,
  location: Object.freeze({href: environment.location, origin: environment.origin, protocol: 'blob:', toString: () => environment.location}),
  origin: environment.origin, isSecureContext: true,
  navigator: Object.freeze({...environment.navigator}),
});

// ---- for the loop in worker.cpp ----
return {
  receive(data) {
    let value;
    try { value = decode(data); } catch (error) { native.log(`message lost: ${error}`); dispatch(new MessageEvent('messageerror')); return; }
    dispatch(new MessageEvent('message', {data: value}));
  },
  report,
  // Runs one thing that is due. How long until the next one, in milliseconds; -1: nothing waits; -2: the worker closed itself.
  step() {
    if (closing) return -2;
    let due = null, next = Infinity;
    const now = native.now();
    for (const [id, item] of timers) if (item.at < next) { next = item.at; due = id; }
    // A port's messages do not hold timers back.
    if (tasks.length && !(next <= now && next < now - 4)) { tasks.shift()(); return 0; }
    if (due === null) return -1;
    if (next > now) return next - now;
    const item = timers.get(due);
    if (item.again) item.at = now + item.wait; else timers.delete(due);
    try { item.call(); } catch (error) { report(error); }
    return 0;
  },
};
