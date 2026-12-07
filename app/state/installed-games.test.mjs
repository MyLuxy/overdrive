import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareVersions, gameInstalled, installCheck, knownVersion, installedAppsOn, installedTitles, installedVersion,
  invalidateInstalledTitles, releaseTitleId, versionLabel, watchInstalls,
} from './installed-games.js';

function consoleWith(apps) {
  const reads = {dir: 0};
  const meta = id => `/user/appmeta/${id}/param.json`;
  const fs = {
    exists: path => Object.keys(apps).some(id => meta(id) === path),
    readFile(path) {
      const id = Object.keys(apps).find(key => meta(key) === path);
      if (id === undefined) throw new Error(`readFile ${path}: not found`);
      return apps[id];
    },
    readDir(path) {
      if (path !== '/user/appmeta') throw new Error(`readDir ${path}: not found`);
      reads.dir += 1;
      return [...Object.keys(apps), 'external', 'NPXS40001x'].map(name => ({name}));
    },
  };
  return {fs, reads};
}

const param = contentVersion => JSON.stringify({titleId: 'PPSA02343', contentVersion});
const game = {id: 'PPSA02343', title: 'It Takes Two'};

test('versions compare by their numeric parts, ignoring a leading v and trailing zero parts', () => {
  assert.equal(compareVersions('01.200.000', '01.200'), 0);
  assert.equal(compareVersions('v01.200', '01.200.000'), 0);
  assert.equal(compareVersions('01.500', '01.200'), 1);
  assert.equal(compareVersions('01.200', '01.500.000'), -1);
  assert.equal(compareVersions('01.200.001', '01.200'), 1);
  assert.equal(compareVersions('1.10', '1.09'), 1);
  assert.equal(compareVersions('v2.01', '01.100.000'), 1);
});

test('a missing or unparseable version compares as unknown', () => {
  assert.equal(compareVersions('', '01.200'), null);
  assert.equal(compareVersions('01.200', undefined), null);
  assert.equal(compareVersions('unknown', '01.200'), null);
  assert.equal(compareVersions('01.2a0', '01.200'), null);
});

test('a minor part written in another width under the same major cannot be ordered', () => {
  assert.equal(compareVersions('v1.12', '01.100.000'), null);
  assert.equal(compareVersions('v1.02', '01.020.000'), null);
  assert.equal(compareVersions('1.10', '1.9'), null);
  assert.equal(compareVersions('V1.2', '01.200'), null);
});

test('a version is known only when it has numeric parts', () => {
  assert.equal(knownVersion('v01.200'), true);
  assert.equal(knownVersion('01.200.000'), true);
  assert.equal(knownVersion(''), false);
  assert.equal(knownVersion(undefined), false);
  assert.equal(knownVersion('unknown'), false);
});

test('a version label drops the leading v and trailing zero parts past the second', () => {
  assert.equal(versionLabel('01.200.000'), 'v01.200');
  assert.equal(versionLabel('v01.500'), 'v01.500');
  assert.equal(versionLabel('01.200.001'), 'v01.200.001');
  assert.equal(versionLabel(''), '');
  assert.equal(versionLabel('garbage'), '');
});

test('a release names the title id its filename starts with, else the game\'s', () => {
  assert.equal(releaseTitleId(game, {filename: 'PPSA02424-game-01.500-r36daa4901a3a.binary'}), 'PPSA02424');
  assert.equal(releaseTitleId(game, {filename: 'CUSA00010-game-1.00.pkg'}), 'CUSA00010');
  assert.equal(releaseTitleId(game, {filename: 'It Takes Two.exfat'}), 'PPSA02343');
  assert.equal(releaseTitleId(game, {}), 'PPSA02343');
  assert.equal(releaseTitleId(game, undefined), 'PPSA02343');
});

test('an installed app reports its content version from its param.json', () => {
  const {fs} = consoleWith({PPSA02343: param('01.200.000')});
  assert.deepEqual(installedVersion(fs, 'PPSA02343'), {version: '01.200.000'});
});

test('an app missing from appmeta is not installed', () => {
  const {fs} = consoleWith({});
  assert.equal(installedVersion(fs, 'PPSA02343'), null);
});

test('an installed app whose param.json has no version reports an empty one', () => {
  const {fs} = consoleWith({PPSA02343: JSON.stringify({titleId: 'PPSA02343'})});
  assert.deepEqual(installedVersion(fs, 'PPSA02343'), {version: ''});
});

test('an unreadable param.json counts as not installed', () => {
  const {fs} = consoleWith({PPSA02343: '{not json'});
  assert.equal(installedVersion(fs, 'PPSA02343'), null);
  const throwing = {...fs, readFile() { throw new Error('EACCES'); }};
  assert.equal(installedVersion(throwing, 'PPSA02343'), null);
});

test('the installed titles are the appmeta folders named like title ids', () => {
  invalidateInstalledTitles();
  const {fs} = consoleWith({PPSA02343: param('01.200.000'), CUSA00010: param('01.000.000')});
  assert.deepEqual([...installedTitles(fs, 0)].sort(), ['CUSA00010', 'PPSA02343']);
});

test('a directory that cannot be read gives no installed titles', () => {
  invalidateInstalledTitles();
  const fs = {readDir() { throw new Error('EPERM'); }};
  assert.deepEqual([...installedTitles(fs, 0)], []);
});

test('the installed titles are read once for a few seconds, and again once invalidated', () => {
  invalidateInstalledTitles();
  const {fs, reads} = consoleWith({PPSA02343: param('01.200.000')});
  installedTitles(fs, 1000);
  installedTitles(fs, 3000);
  assert.equal(reads.dir, 1);
  installedTitles(fs, 7000);
  assert.equal(reads.dir, 2);
  invalidateInstalledTitles();
  installedTitles(fs, 7001);
  assert.equal(reads.dir, 3);
});

test('another file system is read on its own, not served from the cache', () => {
  invalidateInstalledTitles();
  const first = consoleWith({PPSA02343: param('01.200.000')});
  const second = consoleWith({});
  assert.equal(installedTitles(first.fs, 0).has('PPSA02343'), true);
  assert.equal(installedTitles(second.fs, 1).has('PPSA02343'), false);
});

test('a release newer than the installed version is an update', () => {
  const {fs} = consoleWith({PPSA02343: param('01.200.000')});
  assert.deepEqual(installCheck(fs, game, {filename: 'PPSA02343-game-01.500.binary', version: '01.500'}),
    {state: 'newer', installed: {version: '01.200.000'}});
});

test('a release of the installed version, or an older one, is the same game', () => {
  const {fs} = consoleWith({PPSA02343: param('01.200.000')});
  assert.equal(installCheck(fs, game, {version: 'v01.200'}).state, 'same');
  assert.equal(installCheck(fs, game, {version: '01.100.000'}).state, 'same');
});

test('a release without a version, or an install without one, is unknown', () => {
  const {fs} = consoleWith({PPSA02343: param('01.200.000')});
  assert.deepEqual(installCheck(fs, game, {version: ''}), {state: 'unknown', installed: {version: '01.200.000'}});
  const blank = consoleWith({PPSA02343: JSON.stringify({})}).fs;
  assert.equal(installCheck(blank, game, {version: '01.200'}).state, 'unknown');
});

test('a release whose minor part is written in another width asks instead of refusing', () => {
  const {fs} = consoleWith({PPSA02343: param('01.100.000')});
  assert.equal(installCheck(fs, game, {version: 'v1.12'}).state, 'unknown');
});

test('a release of another region checks that region\'s install', () => {
  const {fs} = consoleWith({PPSA02343: param('01.500.000')});
  const other = {filename: 'PPSA02424-game-01.500-r36daa4901a3a.binary', version: '01.500'};
  assert.deepEqual(installCheck(fs, game, other), {state: 'none'});
});

test('a homebrew app is never refused, since its version is the app\'s own and not the console\'s', () => {
  const {fs} = consoleWith({PPSA99058: param('01.000.000')});
  const app = {id: 'homebrew:overdrive', titleId: 'PPSA99058', homebrew: {version: '0.9'}};
  assert.deepEqual(installCheck(fs, app, {filename: 'PPSA99058-0.9.pkg', version: '0.9'}), {state: 'none'});
});

test('off the PS5 nothing reports installed', () => {
  invalidateInstalledTitles();
  const {fs} = consoleWith({PPSA02343: param('01.200.000')});
  const apps = installedAppsOn('desktop', fs);
  assert.equal(installedVersion(apps, 'PPSA02343'), null);
  assert.deepEqual([...installedTitles(apps, 0)], []);
  assert.deepEqual(installCheck(apps, game, {version: '01.200'}), {state: 'none'});
  assert.equal(installedAppsOn('ps5', fs), fs);
});

/** A queue that hands each listener the jobs it is given, as the download queue does on every change. */
function fakeQueue() {
  const listeners = new Set();
  return {
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    emit: jobs => listeners.forEach(listener => listener(jobs)),
  };
}

test('a job the queue newly reports installed makes the titles read again', () => {
  const {fs, reads} = consoleWith({PPSA02343: param('01.200.000')});
  const queue = fakeQueue();
  let installs = 0;
  watchInstalls(queue, () => installs++);
  queue.emit([{id: 'a', state: 'installed'}, {id: 'b', state: 'downloading'}]);
  installedTitles(fs, 0);
  queue.emit([{id: 'a', state: 'installed'}, {id: 'b', state: 'downloading'}]);
  assert.equal(installs, 0);
  queue.emit([{id: 'a', state: 'installed'}, {id: 'b', state: 'installed'}]);
  assert.equal(installs, 1);
  installedTitles(fs, 1);
  assert.equal(reads.dir, 2);
});

test('a game counts as installed by its title ID, or its ID when it has none, and homebrew never does', () => {
  const titles = new Set(['PPSA02343', 'CUSA00001']);
  assert.equal(gameInstalled(titles, {id: 'it-takes-two', titleId: 'PPSA02343'}), true);
  assert.equal(gameInstalled(titles, {id: 'CUSA00001'}), true);
  assert.equal(gameInstalled(titles, {id: 'PPSA02343', titleId: 'PPSA09999'}), false);
  assert.equal(gameInstalled(titles, {id: 'PPSA02343', homebrew: true}), false);
});
