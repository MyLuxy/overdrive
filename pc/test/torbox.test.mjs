import test from 'node:test';
import assert from 'node:assert/strict';
import { createTorbox, ready, pickFile } from '../lib/torbox.mjs';

test('largest file with an ID wins', () => {
  const biggest = { id: 0, size: '500' };
  assert.equal(pickFile([null, { size: 600 }, { id: 2, size: 30 }, biggest]), biggest);
  assert.equal(pickFile([]), null);
});
test('ready states and completion flags', () => {
  for (const state of ['cached', 'completed', 'uploading']) assert.equal(ready({ download_state: state }), true);
  assert.equal(ready({ download_finished: true }), true);
  assert.equal(ready({ download_present: true }), true);
  assert.equal(ready({ progress: 1, size: 10 }), true);
  assert.equal(ready({ progress: 1, size: 0 }), false);
  assert.equal(ready({ download_state: 'downloading' }), false);
  assert.equal(ready(null), false);
});
test('prepares a torrent and requests the selected file', async () => {
  const calls = [];
  const answers = [{ torrent_id: 8 }, [{ id: 8, progress: 0 }], [{ id: 8, download_present: true, files: [{ id: 1, size: 12 }] }], 'https://example.org/game.pkg'];
  const torbox = createTorbox({ key: 'secret', wait: async () => {}, http: async (url, opts) => {
    calls.push([new URL(url), opts]);
    return Response.json({ success: true, data: answers.shift() });
  } });
  assert.deepEqual(await torbox.prepare('magnet:?xt=urn:btih:abc'), { url: 'https://example.org/game.pkg', filename: 'game.pkg', sizeBytes: 12 });
  assert.equal(calls[0][0].pathname, '/v1/api/torrents/createtorrent');
  assert.equal(calls[0][1].body, 'magnet=magnet%3A%3Fxt%3Durn%3Abtih%3Aabc');
  assert.equal(calls[1][0].searchParams.get('id'), '8');
  assert.equal(calls[3][0].searchParams.get('torrent_id'), '8');
  assert.equal(calls[3][0].searchParams.get('file_id'), '1');
});
