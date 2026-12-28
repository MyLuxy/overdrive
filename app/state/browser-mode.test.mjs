import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
register('data:text/javascript,' + encodeURIComponent(`const stubs = {
  '@ps5-react/core': 'export const FileSystem = globalThis.stub.fs; export const WebBrowser = { status: () => globalThis.stub.engine };',
  './saved-choice.js': 'export const savedChoice = (key, modes) => { const at = globalThis.stub; return { get: () => at.saved ?? modes[0], set: (next) => { at.saved = next; }, use: () => at.saved ?? modes[0] }; };',
  './state-dir.js': 'export const titleDir = () => "/t";' };
export async function resolve(specifier, context, next) {
  return stubs[specifier] ? { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier] + '//' + (context.parentURL.split('?')[1] ?? '')), shortCircuit: true } : next(specifier, context);
}`));

let count = 0;
async function load({ saved, files = [], engine = { state: 'ready' } } = {}) {
  const there = new Set(files);
  globalThis.stub = { saved, engine, fs: { exists: (path) => there.has(path), remove: (path) => there.delete(path), mkdir() {}, writeFile: (path) => there.add(path) } };
  return { ...await import(`./browser-mode.js?${++count}`), there };
}

test("the browser inside Overdrive is the default, and an engine that is not up leaves the PS5's", async () => {
  const fresh = await load();
  assert.equal(fresh.browserMode(), 'builtin');
  assert.equal(fresh.builtInBrowser(), true);
  assert.deepEqual([...fresh.there], []);
  assert.equal((await load({ engine: { state: 'failed', detail: 'loader' } })).builtInBrowser(), false);
});

test("choosing the PS5's browser leaves the start a file, and choosing back takes it away", async () => {
  const app = await load({ files: ['/t/browser/failed'] });
  assert.ok(app.there.has('/t/browser/failed'), 'a failed engine stays off by itself');
  app.setBrowserMode('console');
  assert.equal(app.builtInBrowser(), false);
  assert.ok(app.there.has('/t/browser/console'));
  app.setBrowserMode('builtin');
  assert.deepEqual([...app.there], []);
});

test('the file follows the saved setting', async () => {
  assert.ok((await load({ saved: 'console' })).there.has('/t/browser/console'));
  assert.equal((await load({ files: ['/t/browser/console'] })).there.size, 0);
});
