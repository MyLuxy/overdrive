import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('../state/download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {describeSource, preferredRelease, sourceSections} = await import('./sources.js');
const {archiveAccount} = await import('../state/archive-account.js');

const release = {
  id: 'r1', filename: 'game.pkg', url: 'https://archive.org/download/item/game.pkg',
  format: 'pkg', provider: 'archive.org',
  unavailableReason: 'Source unavailable: HTTP 401. Choose another source.',
};

const source = (provider, url) => ({id: provider, provider, url, format: '7z', label: 'Base'});
const filekeeper = source('FileKeeper', 'https://filekeeper.net/abcdefghijkl');
const datanodes = source('DataNodes', 'https://datanodes.to/abcdefghijkl');
const viking = source('VikingFile', 'https://vikingfile.com/f/Ab01234567');
const akira = source('AkiraBox', 'https://akirabox.to/abcdefghijkl/file');

test('recommendations replace paused providers with an available VikingFile or AkiraBox source', () => {
  for (const alternative of [viking, akira]) {
    const releases = [filekeeper, datanodes, alternative];
    assert.equal(preferredRelease(releases), 2);
    assert.deepEqual(sourceSections(releases).flatMap(section => section.items.map(item => item.index)), [2]);
  }
});

test('recommendations use another active provider when neither preferred browser host exists', () => {
  const releases = [filekeeper, datanodes, source('Custom CDN', 'https://cdn.example/Game.7z')];
  assert.equal(preferredRelease(releases), 2);
  assert.equal(preferredRelease([filekeeper, datanodes]), -1);
  assert.deepEqual(sourceSections([filekeeper, datanodes]), []);
});

test('without an account an Archive.org refusal keeps the source unavailable', () => {
  assert.equal(describeSource(release).group, 'unavailable');
  assert.equal(describeSource(release).reason, release.unavailableReason);
});

test('with an account the stored refusal no longer hides the source', () => {
  archiveAccount.setField('user', 'alice@example.com');
  archiveAccount.setField('password', 'secret');
  assert.equal(describeSource(release).group, 'direct');
  assert.equal(describeSource(release).reason, null);
});
