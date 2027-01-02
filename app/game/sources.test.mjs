import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('../state/download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {asksWhere, describeSource, preferredRelease, sourceSections} = await import('./sources.js');
const {orderedReleases} = await import('./sources.js');
const {PROVIDER_ENABLED} = await import('../state/paused-hosts.js');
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

// These tests are about a paused provider, whichever ones the app ships paused.
function withPaused(run) {
  const shipped = {...PROVIDER_ENABLED};
  Object.assign(PROVIDER_ENABLED, {filekeeper: false, datanodes: false});
  try { run(); } finally { Object.assign(PROVIDER_ENABLED, shipped); }
}

test('FileKeeper is offered now that it is back on', () => {
  assert.equal(preferredRelease([filekeeper]), 0);
  assert.deepEqual(sourceSections([filekeeper]).flatMap(section => section.items.map(item => item.index)), [0]);
});

test('VikingFile leads the browser hosts when it has the whole game, else it is not proposed for the game', () => {
  const vk = more => ({...viking, provider: 'Vikingfile', format: 'binary', ...more});
  const pkg = {...akira, format: 'pkg', label: 'USA Base'};
  for (const label of ['EUR Base - Viki', 'USA 01.004 Base exFAT BackPort 4.xx - VikingFile', 'VikingFile', 'Fpkg - VikingFile', 'Fpkg Backport - Viki', 'Game · v01.002 · Backport 4.xx+ - VikingFile'])
    assert.equal(preferredRelease([pkg, filekeeper, vk({label})]), 2, label);
  for (const more of [{label: 'EUR Update v1.12 5.05+ - VikingFile'}, {label: '4.xx BackPort - Viki'}, {label: 'DLC - VikingFile'},
    {label: 'Base', unavailableReason: 'File removed'}])
    assert.equal(preferredRelease([pkg, vk(more)]), 0, JSON.stringify(more));
  assert.equal(preferredRelease([{...filekeeper, format: 'pkg', label: 'USA Base'}, akira]), 1, 'FileKeeper comes after every other host, a PKG too');
});

test('whatever may be a PKG asks where to download, on every host', () => {
  const fk = (label, format = 'binary') => ({provider: 'filekeeper.net', format, label});
  assert.equal(asksWhere(fk('EUR 01.000 Base FPKG BackPort 4.xx+ - FileKeeper')), true);
  assert.equal(asksWhere(fk('Fpkg - Filek')), true);
  assert.equal(asksWhere(fk('GAME - FileKeeper', 'pkg')), true);
  assert.equal(asksWhere({...viking, format: 'pkg'}), true);
  const ps4 = more => ({provider: 'AkiraBox', format: 'binary', platform: 'ps4', label: 'GAME - AkiraBox', url: 'https://akirabox.com/RMKGJOk2m1oP/file', ...more});
  assert.equal(asksWhere(ps4()), true);
  assert.equal(asksWhere(ps4({provider: 'VikingFile', label: 'UPDATE v1.02 - VikingFile', platform: undefined, filename: 'CUSA00001-game-1.binary'})), true);
  assert.equal(asksWhere({...viking, format: 'binary', label: 'Fpkg - VikingFile'}), true);
  assert.equal(asksWhere({...akira, format: 'binary', label: 'EUR 01.000 Base FPKG - AkiraBox'}), true);
  for (const more of [{url: 'https://www.mediafire.com/file/a/Game.rar/file'}, {label: 'exFAT Base - AkiraBox'}, {format: 'rar'}, {parts: []}])
    assert.equal(asksWhere(ps4(more)), false, JSON.stringify(more));
  for (const release of [fk('EUR exFAT 01.002 Base - FileKeeper'), fk('Fpkg - Filek', 'rar'), {...fk('Fpkg'), parts: []},
    {...viking, format: 'binary', label: 'exFAT - VikingFile'}, {provider: 'VikingFile', format: 'binary', platform: 'ps5', label: 'VikingFile'}, null])
    assert.equal(asksWhere(release), false, JSON.stringify(release));
});

test('package priority preserves full-game availability and paused-provider exclusions', () => withPaused(() => {
  const image = {...viking, format: 'exfat'};
  for (const pkg of [
    {...filekeeper, format: 'fpkg'},
    {...datanodes, format: 'fpkg'},
    {...akira, format: 'fpkg', unavailableReason: 'File removed'},
    {...akira, format: 'fpkg', label: 'DLC'},
    {...akira, format: 'fpkg', label: 'Backport files'},
  ]) assert.equal(preferredRelease([pkg, image]), 1, JSON.stringify(pkg));
}));

test('FFPKG images stay distinct from installable FPKG archives', () => {
  for (const format of ['ffpkg', 'ffpfs', 'ffpfsc', 'exfat']) {
    assert.equal(isPackage({...viking, format, label: 'FPKG'}), false);
  }
  assert.equal(isPackage({...akira, format: 'binary', filename: 'PPSA12345.pkg'}), true);
  assert.equal(isPackage({...akira, format: '7z', label: 'Base'}), false);
  assert.equal(preferredRelease([{...akira, format: 'ffpkg'}, {...datanodes, format: 'fpkg'}]), 1);
  assert.equal(preferredRelease([{...akira, format: 'fpkg'}, {...viking, format: 'ffpkg'}]), 1, 'VikingFile goes first in any format');
});

test('recommendations replace paused providers with an available VikingFile or AkiraBox source', () => withPaused(() => {
  for (const alternative of [viking, akira]) {
    const releases = [filekeeper, datanodes, alternative];
    assert.equal(preferredRelease(releases), 2);
    assert.deepEqual(sourceSections(releases).flatMap(section => section.items.map(item => item.index)), [2]);
  }
}));

test('recommendations use another active provider when neither preferred browser host exists', () => withPaused(() => {
  const releases = [filekeeper, datanodes, source('Custom CDN', 'https://cdn.example/Game.7z')];
  assert.equal(preferredRelease(releases), 2);
  assert.equal(preferredRelease([filekeeper, datanodes]), -1);
  assert.deepEqual(sourceSections([filekeeper, datanodes]), []);
}));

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

test('Rootz first, then VikingFile, AkiraBox, DataNodes and Buzzheavier, FileKeeper last, in the list as well', () => {
  const base = (provider, url) => ({...source(provider, url), format: 'binary', label: `USA Base - ${provider}`});
  const v = base('VikingFile', 'https://vikingfile.com/f/Ab01234567'), a = base('AkiraBox', 'https://akirabox.to/abcdefghijkl/file');
  const d = base('DataNodes', 'https://datanodes.to/abc123def456'), b = base('Buzzheavier', 'https://buzzheavier.com/x8rnfsgq4xsl');
  const r = base('Rootz', 'https://www.rootz.so/d/uRzl2'), k = base('filekeeper.net', 'https://filekeeper.net/abc123def456');
  const names = list => list.map(item => item.provider);
  assert.deepEqual(names(orderedReleases([k, b, d, r, a, v])), ['Rootz', 'VikingFile', 'AkiraBox', 'DataNodes', 'Buzzheavier', 'filekeeper.net']);
  assert.deepEqual(names(sourceSections([b, d, a, v]).find(section => section.group === 'browser').items.map(item => item.release)), ['VikingFile', 'AkiraBox', 'DataNodes', 'Buzzheavier']);
  assert.equal(preferredRelease([k, {...r, label: 'EUR Update v1.12 5.05+ - Rootz'}]), 0, 'an update on Rootz does not go before the game');
  assert.equal(preferredRelease([a, {...r, provider: 'www.rootz.so'}]), 1, 'under its other name too');
  assert.equal(preferredRelease([k]), 0, 'still proposed when it is the only one');
  // A patch or an update alone is not the game: FileKeeper's whole game goes before it.
  assert.equal(preferredRelease([{...a, label: 'USA 9.xx BackPort 4.xx - AkiraBox'}, k]), 1);
  assert.equal(preferredRelease([{...a, label: 'USA Update v1.07 - AkiraBox'}, k]), 1);
  assert.equal(preferredRelease([v, {...r, label: 'Game DUMP · Backport 4.xx+ - Rootz'}]), 1);
});

test("Assassin's Creed Odyssey (USA) recommends the USA game, and each file keeps its own title ID (#251)", async () => {
  const { readFileSync } = await import('node:fs');
  const { validateCapturedLink } = await import('../state/browser-links.js');
  const releases = JSON.parse(readFileSync(new URL('../data/releases/CUSA09311.json', import.meta.url), 'utf8'));
  const usa = releases.find((r) => r.url.includes('jJD3VR0ka3a5')), eur = releases.find((r) => r.url.includes('M2BGwkWxpGj4'));
  const shown = releases.filter((r) => r.provider !== 'archive.org');
  assert.equal(shown[preferredRelease(shown)], usa);
  const http = { request: async () => ({ ok: true, status: 206, headers: { 'content-range': `bytes 0-0/${usa.sizeBytes}`, 'content-length': '1', 'content-disposition': 'attachment; filename="CUSA09311_00-A0156-V0100-All-DLC-PS4TOPS5-PHU.pkg"' }, text: async () => 'x' }) };
  const link = 'https://akirabox.com/download/abcdefgh12345678';
  const capture = (r) => validateCapturedLink(http, link, { anchor: r.titleId ?? 'CUSA09311', sizeBytes: r.sizeBytes });
  assert.equal((await capture(usa)).expectedBytes, usa.sizeBytes);
  await assert.rejects(capture(eur), /names a different game/);
  assert.equal(eur.titleId, 'CUSA09303');
  assert.match(eur.label, /EUR Update/);
});
