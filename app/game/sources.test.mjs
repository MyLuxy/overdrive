import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('../state/download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {describeSource, preferredRelease, sourceSections} = await import('./sources.js');
const {archiveAccount} = await import('../state/archive-account.js');
const {isPackage} = await import('../state/firmware.js');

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

test('PKG and FPKG are recommended before images regardless of host or console', () => {
  const image = {...source('Overdrive CDN', 'https://cdn.example/Game.exfat'), format: 'exfat'};
  for (const titleId of ['PPSA12345', 'CUSA12345']) {
    for (const format of ['pkg', 'fpkg', 'binary', 'archive-set', '7z', 'rar', 'zip']) {
      const pkg = {...akira, titleId, format, label: 'Base Fpkg'};
      assert.equal(preferredRelease([image, pkg]), 1, `${titleId} ${format}`);
      assert.equal(preferredRelease([pkg, image]), 0, `${titleId} ${format} reversed`);
      assert.equal(describeSource(pkg).status, null);
    }
  }
});

test('package priority preserves full-game availability and paused-provider exclusions', () => {
  const image = {...viking, format: 'exfat'};
  for (const pkg of [
    {...filekeeper, format: 'fpkg'},
    {...datanodes, format: 'fpkg'},
    {...akira, format: 'fpkg', unavailableReason: 'File removed'},
    {...akira, format: 'fpkg', label: 'DLC'},
    {...akira, format: 'fpkg', label: 'Backport files'},
  ]) assert.equal(preferredRelease([pkg, image]), 1, JSON.stringify(pkg));
});

test('FFPKG images stay distinct from installable FPKG archives', () => {
  for (const format of ['ffpkg', 'ffpfs', 'ffpfsc', 'exfat']) {
    assert.equal(isPackage({...viking, format, label: 'FPKG'}), false);
  }
  assert.equal(isPackage({...akira, format: 'binary', filename: 'PPSA12345.pkg'}), true);
  assert.equal(isPackage({...akira, format: '7z', label: 'Base'}), false);
  assert.equal(preferredRelease([{...viking, format: 'ffpkg'}, {...akira, format: 'fpkg'}]), 1);
});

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
