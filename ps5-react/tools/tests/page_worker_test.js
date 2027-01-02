// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Runs inside a worker of page-worker (page_worker_test.cpp): what a page's script finds there.
const check = (name, ok) => { if (!ok) { failed++; console.log('FAILED ' + name); } else passed++; };
let passed = 0, failed = 0;
const throws = (fn, type) => { try { fn(); } catch (e) { return e instanceof type || e.name === type.name; } return false; };
(async () => {
  // (module (memory (export "m") 1 3) (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add) (func (export "big") (param i64) (result i64) local.get 0 i64.const 1 i64.add) (func (export "grow") (result i32) i32.const 1 memory.grow) (func (export "boom") unreachable))
  const bytes = Uint8Array.from([0,97,115,109,1,0,0,0, 1,19,4, 96,2,127,127,1,127, 96,1,126,1,126, 96,0,1,127, 96,0,0, 3,5,4,0,1,2,3, 5,4,1,1,1,3, 7,31,5, 1,109,2,0, 3,97,100,100,0,0, 3,98,105,103,0,1, 4,103,114,111,119,0,2, 4,98,111,111,109,0,3, 10,28,4, 7,0,32,0,32,1,106,11, 7,0,32,0,66,1,124,11, 6,0,65,1,64,0,11, 3,0,0,11]);
  check('validate', WebAssembly.validate(bytes)); check('not valid', !WebAssembly.validate(bytes.slice(0, 40)));
  const module = new WebAssembly.Module(bytes), {exports: e} = new WebAssembly.Instance(module);
  check('instanceof', module instanceof WebAssembly.Module && String(module) === '[object WebAssembly.Module]');
  check('add', e.add(2, 3) === 5 && e.add(0x7fffffff, 1) === -0x80000000 && e.add('4', {valueOf: () => 5}) === 9);
  check('big', e.big(41n) === 42n && e.big(-1n) === 0n && throws(() => e.big(1), TypeError));
  check('identity', e.add === e.add && e.add.name === '0' && e.add.length === 2 && e.m === e.m && e.m.buffer === e.m.buffer);
  const before = e.m.buffer, view = new Uint8Array(before); view[5] = 77;
  check('grow', e.grow() === 1 && before.byteLength === 0 && view.length === 0 && e.m.buffer.byteLength === 131072 && new Uint8Array(e.m.buffer)[5] === 77);
  check('grow js', e.m.grow(1) === 2 && throws(() => e.m.grow(1), RangeError) && e.m.buffer.byteLength === 196608);
  check('trap', throws(() => e.boom(), WebAssembly.RuntimeError));
  check('frozen', Object.isFrozen(e) && Object.getPrototypeOf(e) === null && Object.keys(e).join() === 'm,add,big,grow,boom');
  const again = structuredClone({module, list: [1, , 3], u: undefined, nan: NaN, z: -0, b: 5n, d: new Date(5), m: new Map([[1, {a: 1}]]), s: new Set(['x']), t: new Uint16Array([1, 2, 65535]), r: /a+/gi, e: new RangeError('no')});
  check('clone module', again.module !== module && new WebAssembly.Instance(again.module).exports.add(1, 1) === 2);
  check('clone rest', again.list.length === 3 && !(1 in again.list) && 'u' in again && Number.isNaN(again.nan) && Object.is(again.z, -0) && again.b === 5n && again.d.getTime() === 5 && again.m.get(1).a === 1 && again.s.has('x') && again.t[2] === 65535 && again.r.flags === 'gi' && again.e instanceof RangeError);
  const loop = {}; loop.self = loop; check('cycle', (c => c.self === c)(structuredClone(loop)));
  check('no functions', throws(() => structuredClone(() => 1), DOMException));
  const given = new ArrayBuffer(8), moved = structuredClone(given, {transfer: [given]}); check('transfer', given.byteLength === 0 && moved.byteLength === 8);
  const kept = e.m.buffer; check('memory stays', throws(() => structuredClone(kept, {transfer: [kept]}), Error) && kept.byteLength > 0);
  // timers and ports
  const order = []; const {port1, port2} = new MessageChannel(); port1.onmessage = ev => order.push('port ' + ev.data.x); port2.postMessage({x: 1});
  setTimeout(() => order.push('t0')); queueMicrotask(() => order.push('micro')); const gone = setTimeout(() => order.push('never'), 1); clearTimeout(gone);
  const t0 = performance.now(); await new Promise(r => setTimeout(r, 30)); const took = performance.now() - t0;
  check('order ' + order, order[0] === 'micro' && order.length === 3); check('timer ' + took, took >= 29.5 && took < 80);
  let n = 0; await new Promise(r => { const i = setInterval(() => { if (++n === 3) { clearInterval(i); r(); } }, 2); }); check('interval', n === 3);
  const t1 = performance.now(); for (let i = 0; i < 2000; i++) await new Promise(r => { port1.onmessage = r; port2.postMessage(0); }); const each = (performance.now() - t1) / 2000; console.log('a port round trip', (each * 1000).toFixed(1), 'us'); check('ports fast', each < 0.2);
  // text, base64, digests
  check('encode', [...new TextEncoder().encode('aé€😀\ud800')].join() === '97,195,169,226,130,172,240,159,152,128,239,191,189');
  check('decode', new TextDecoder().decode(new TextEncoder().encode('aé€😀')) === 'aé€😀' && new TextDecoder().decode(Uint8Array.of(0xf0, 0x9f, 0x41, 0xff)) === '\ufffdA\ufffd' && throws(() => new TextDecoder('utf-8', {fatal: true}).decode(Uint8Array.of(0xff)), TypeError));
  const d = new TextDecoder(), euro = Uint8Array.of(0xe2, 0x82, 0xac); check('stream', d.decode(euro.subarray(0, 1), {stream: true}) + d.decode(euro.subarray(1), {stream: true}) + d.decode() === '€');
  check('into', (r => r.read === 1 && r.written === 1)(new TextEncoder().encodeInto('a€', new Uint8Array(3))));
  const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
  check('sha', hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('abc'))) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  check('random', new Set(crypto.getRandomValues(new Uint8Array(64))).size > 20 && /^[0-9a-f-]{36}$/.test(crypto.randomUUID()));
  check('atob', atob(btoa('hi\xff')) === 'hi\xff');
  check('scope', self === globalThis && self instanceof WorkerGlobalScope && navigator.hardwareConcurrency === 8 && typeof window === 'undefined' && typeof document === 'undefined');
  // imports
  const imp = Uint8Array.from([0,97,115,109,1,0,0,0, 1,10,2, 96,1,126,1,127, 96,0,1,127, 2,7,1, 1,101,1,102,0,0, 3,2,1,1, 7,5,1, 1,103,0,1, 10,8,1, 6,0,66,7,16,0,11]);
  const im = new WebAssembly.Module(imp); check('imports', JSON.stringify(WebAssembly.Module.imports(im)) === '[{"module":"e","name":"f","kind":"function"}]' && JSON.stringify(WebAssembly.Module.exports(im)) === '[{"name":"g","kind":"function"}]');
  check('call back', new WebAssembly.Instance(im, {e: {f: x => Number(x) * 6}}).exports.g() === 42);
  check('its error', (() => { try { new WebAssembly.Instance(im, {e: {f: () => { throw new Error('mine'); }}}).exports.g(); } catch (x) { return x.message === 'mine'; } })());
  check('link error', throws(() => new WebAssembly.Instance(im, {e: {f: 1}}), WebAssembly.LinkError) && throws(() => new WebAssembly.Instance(im), TypeError));
  let deep = 0; const i2 = new WebAssembly.Instance(im, {e: {f: () => { deep++; return i2.exports.g(); }}}); check('deep recursion', throws(() => i2.exports.g(), RangeError) && deep > 20); console.log('recursion', deep);
  check('compile', (await WebAssembly.compile(bytes)) instanceof WebAssembly.Module && (await WebAssembly.instantiate(bytes)).instance.exports.add(1, 2) === 3 && await WebAssembly.compile(new Uint8Array(3)).catch(x => x instanceof WebAssembly.CompileError));
  // cycles between instances and closures are freed
  for (let i = 0; i < 300; i++) { const box = {}; box.i = new WebAssembly.Instance(im, {e: {f: () => box.i ? 1 : 0}}); box.i.exports.g(); const m = new WebAssembly.Instance(module).exports.m; new Uint8Array(m.buffer)[0] = i; }
  check('table', (t => t.length === 2 && t.get(0) === null && (t.set(0, e.add), t.get(0) === e.add) && t.grow(1) === 2 && throws(() => t.get(9), RangeError) && throws(() => t.set(0, () => 1), TypeError))(new WebAssembly.Table({element: 'anyfunc', initial: 2})));
  check('extern', (t => (t.set(0, 'text'), t.set(1, undefined), t.get(0) === 'text' && t.get(1) === undefined && t.get(2) === null))(new WebAssembly.Table({element: 'externref', initial: 3}, null)));
  check('global', (g => (g.value = 5n, g.value === 5n) && throws(() => { new WebAssembly.Global({value: 'i32'}, 1).value = 2; }, TypeError))(new WebAssembly.Global({value: 'i64', mutable: true}, 1n)));
  console.log(`passed ${passed} failed ${failed}`); postMessage(failed ? 'ALL-BAD' : 'ALL-OK');
})().catch(x => { console.log('stopped', String(x), x.stack); postMessage('ALL-BAD'); });
