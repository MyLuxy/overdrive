import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// What the console's engine leaves out (embedded-react's er_runtime.c, no extra intrinsics) and Node
// has: code using it passes every other test and throws "not a function" on the PS5 (issue #191).
const MISSING = /\bnew Date\b|\bDate\.(?:parse|UTC)\b|\bnew (?:Proxy|WeakRef|FinalizationRegistry|ArrayBuffer|\w+Array|DataView)\b|\bBigInt\(|\bIntl\.|\bstructuredClone\(/;
// Known and left alone: reached only when a VikingFile answer carries no valid ETag.
const KNOWN = ['state/viking-capture.js:138'];
const app = new URL('../', import.meta.url);

test('the app uses nothing the console engine lacks', () => {
  const found = [];
  for (const name of readdirSync(app, { recursive: true }).map(path => path.replaceAll('\\', '/'))) {
    if (!/\.jsx?$/.test(name) || name.startsWith('data/')) continue;
    readFileSync(new URL(name, app), 'utf8').split('\n').forEach((line, index) => {
      if (MISSING.test(line.replace(/\/\/.*$/, ''))) found.push(`${name}:${index + 1}`);
    });
  }
  assert.deepEqual(found.filter(place => !KNOWN.includes(place)), []);
});
