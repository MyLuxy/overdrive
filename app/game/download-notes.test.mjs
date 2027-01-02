import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('../state/download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {notesFor} = await import('./download-notes.js');

const pkg = {titleId: 'PPSA12345', format: 'fpkg', label: 'Base', provider: 'CDN', url: 'https://cdn.example/game.pkg'};
test('PS5 packages carry no format firmware warning while browser instructions remain', () => {
  assert.deepEqual(notesFor(pkg), []);
  for (const [provider, url, key] of [
    ['VikingFile', 'https://vikingfile.com/f/Ab01234567', 'browserPage'],
    ['AkiraBox', 'https://akirabox.to/abcdefghijkl/file', 'browserPage'],
    ['DataNodes', 'https://datanodes.to/abc123def456', 'browserPage'],
    ['Buzzheavier', 'https://buzzheavier.com/x8rnfsgq4xsl', 'browserPage'],
    ['Browser', 'https://example.com/game', 'browserOther'],
  ]) {
    const release = {...pkg, provider, url, requiresBrowser: true};
    assert.deepEqual(notesFor(release).map(note => note.key), [key]);
    assert.deepEqual(notesFor({...pkg, parts: [{sources: [release]}]}).map(note => note.key), [key]);
  }
});

test('real game firmware requirements, DLC and patch notes remain', () => {
  assert.deepEqual(notesFor({...pkg, label: 'USA 10.xx Base'}), [
    {tone: 'info', icon: 'cpu', key: 'firmware', values: {need: '10.xx'}},
  ]);
  assert.deepEqual(notesFor({...pkg, label: 'DLC'}).map(note => note.key), ['dlc']);
  assert.deepEqual(notesFor({...pkg, label: 'Backport files'}).map(note => note.key), ['patch']);
});
