import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
register(new URL('../state/download-queue-test-loader.mjs', import.meta.url), import.meta.url);
// The vibration module drives the controller: only its levels matter here.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(specifier, context, next) {
  return specifier === './haptics.js' ? { url: 'data:text/javascript,export const LEVELS = [0, 50];', shortCircuit: true } : next(specifier, context);
}`));
const { GROUPS, ITEMS, currentOf, optionsOf, selectedIndex, sideOf, valueOf } = await import('./settings-data.js');

const t = (key) => key;
const ctx = { values: { limit: 10, connections: 16, powerOff: false, services: {}, drives: [] }, drives: [], system: 'en' };

test('the speed page holds the limit and the connections, each with its own choice', () => {
  const rows = optionsOf('speed', ctx, t);
  assert.deepEqual(rows.filter((row) => row.heading).map((row) => row.heading), ['settings.speedLimit', 'downloads.panel.connections']);
  assert.deepEqual(rows.filter((row) => row.of).map((row) => row.value), [64, 32, 16, 8]);
  const chosen = rows.filter((row) => row.value === currentOf(row.of ?? 'speed', ctx.values)).map((row) => row.key);
  assert.deepEqual(chosen, ['limit:10', 'connections:16']);
  assert.equal(rows[selectedIndex('speed', ctx, t)].key, 'limit:10');
  assert.match(valueOf('speed', ctx, t), /10 MB\/s · downloads\.panel\.connections: 16/);
  assert.equal(sideOf('speed', ctx, rows.at(-1), t).big, '8');
  assert.ok(sideOf('speed', ctx, rows[0], t).rows.some((row) => row.on));
});

test('the browser for checks sits with the other download settings and says when it counts', () => {
  assert.ok(GROUPS.find((group) => group.key === 'downloads').items.includes('browser'));
  const at = (browser, state, detail = '') => ({ ...ctx, values: { ...ctx.values, browser, builtIn: { state, detail } } });
  const rows = optionsOf('browser', at('console', 'restart'), t);
  assert.deepEqual(rows.map((row) => row.value), ['builtin', 'console']);
  assert.equal(rows[selectedIndex('browser', at('console', 'restart'), t)].value, 'console');
  assert.equal(valueOf('browser', at('builtin', 'ready'), t), 'settings.browser.builtin');
  assert.equal(sideOf('browser', at('console', 'restart'), rows[0], t).small, 'settings.browserRestart');
  assert.equal(sideOf('browser', at('builtin', 'ready'), rows[0], t).small, 'settings.browserReady');
  assert.equal(sideOf('browser', at('builtin', 'failed', 'loader'), rows[0], t).small, 'settings.browserFailed');
});

test('turning the console off sits with the other download settings', () => {
  assert.ok(GROUPS.find((group) => group.key === 'downloads').items.includes('poweroff'));
  assert.equal(ITEMS.poweroff.icon, 'power');
  assert.equal(valueOf('poweroff', ctx, t), 'settings.off');
  const rows = optionsOf('poweroff', ctx, t);
  assert.equal(rows[selectedIndex('poweroff', ctx, t)].key, 'off');
  assert.equal(sideOf('poweroff', ctx, rows[0], t).small, 'settings.powerOffSideOn');
});

test('what TorBox downloads do is on the TorBox page, once it is linked', () => {
  assert.deepEqual(GROUPS.find((group) => group.key === 'services').items, ['torbox', 'qbittorrent', 'archive', 'viking']);
  const none = { ...ctx, values: { ...ctx.values, debrid: 'ask' } };
  assert.ok(optionsOf('torbox', none, t).every((row) => row.value === undefined));
  assert.equal(valueOf('torbox', none, t), 'add.serviceNeeds');
  const linked = { ...ctx, values: { ...ctx.values, debrid: 'off', services: { torbox: 'private-1234' } } };
  const rows = optionsOf('torbox', linked, t);
  assert.deepEqual(rows.filter((row) => row.of === 'debrid').map((row) => row.value), ['ask', 'off', 'torbox']);
  assert.deepEqual(rows.filter((row) => row.heading).map((row) => row.heading), ['settings.account', 'settings.debridMode']);
  assert.equal(currentOf('debrid', linked.values), 'off');
  assert.equal(selectedIndex('torbox', linked, t), 0);
  assert.equal(valueOf('torbox', linked, t), '••••1234 · debrid.none.title');
  assert.equal(sideOf('torbox', linked, rows.find((row) => row.value === 'off'), t).small, 'settings.debridOffDetail');
});

test('the Archive.org account is set, signed in and left from its page', () => {
  const at = (archive) => ({ ...ctx, values: { ...ctx.values, archive } });
  const keys = (archive) => optionsOf('archive', at(archive), t).map((row) => row.key);
  const none = { user: '', passwordSet: false, signedIn: false, screenname: '' };
  const ready = { ...none, user: 'someone', passwordSet: true };
  assert.equal(ITEMS.archive.brand, 'archive');
  assert.deepEqual(keys(none), ['user', 'password']);
  assert.deepEqual(keys(ready), ['user', 'password', 'signin', 'signout']);
  assert.deepEqual(keys({ ...ready, signedIn: true }), ['user', 'password', 'signin', 'signout']);
  assert.equal(valueOf('archive', at(none), t), 'add.notSet');
  assert.equal(valueOf('archive', at(ready), t), 'settings.archiveReady');
  assert.equal(valueOf('archive', at({ ...ready, signedIn: true }), t), 'settings.archiveSignedIn');
  assert.equal(sideOf('archive', at({ ...ready, error: 'refused' }), undefined, t).small, 'refused');
});

test('the VikingFile account offers check and unlink only once it is linked', () => {
  const at = (viking) => ({ ...ctx, values: { ...ctx.values, viking } });
  assert.equal(ITEMS.viking.brand, 'viking');
  assert.deepEqual(optionsOf('viking', at({ linked: false }), t).map((row) => row.run), ['vikingSignIn']);
  assert.deepEqual(optionsOf('viking', at({ linked: true }), t).map((row) => row.run), ['vikingSignIn', 'vikingCheck', 'vikingStop']);
  assert.equal(valueOf('viking', at({ linked: true }), t), 'add.vikingLinked');
  const here = at({ linked: true, here: true, state: 'in' });
  assert.deepEqual(optionsOf('viking', here, t).map((row) => row.run), ['vikingSignIn', 'vikingStop']);
});

test('the VikingFile page says where the account stands and what to do about it', () => {
  const side = (viking) => sideOf('viking', { ...ctx, values: { ...ctx.values, viking } }, undefined, t);
  const look = (viking) => { const { big, small, tone, alert } = side(viking); return [big, small, tone, alert]; };
  const hash = 'Ab12Cd34Ef', linked = { linked: true, hash };
  assert.deepEqual(look({ linked: false }), ['add.vikingOut', 'add.vikingNoteOut', '', false]);
  assert.deepEqual(look({ linked: false, failed: 'add.vikingBrowser' }), ['add.vikingOut', 'add.vikingBrowser', '', true]);
  assert.deepEqual(look({ ...linked, state: '' }), ['add.vikingLinked', '', '', false]);
  assert.deepEqual(look({ ...linked, state: '', busy: true }), ['add.vikingChecking', '', '', false]);
  assert.deepEqual(look({ ...linked, state: 'in' }), ['add.vikingIn', 'add.vikingNoteIn', 'ok', false]);
  assert.deepEqual(look({ ...linked, state: 'in', here: true }), ['add.vikingIn', 'add.vikingHere', 'ok', false]);
  assert.deepEqual(look({ ...linked, state: 'unknown' }), ['add.vikingLinked', 'add.vikingUnknown', '', false]);
  const expired = { ...linked, state: 'out', expired: true };
  assert.deepEqual(look(expired), ['add.vikingExpired', 'add.vikingNoteExpired add.vikingNoteHash', 'warn', false]);
  assert.equal(side({ ...expired, hash: '' }).small, 'add.vikingNoteExpired');
  assert.deepEqual(side(expired).rows, [{ label: 'add.vikingHash', value: '••••34Ef' }]);
  const at = (viking) => ({ ...ctx, values: { ...ctx.values, viking } });
  assert.equal(valueOf('viking', at(expired), t), 'add.vikingExpired');
  assert.deepEqual([{ linked: false }, expired].map((viking) => optionsOf('viking', at(viking), t)[0].label), ['add.vikingOpen', 'add.vikingAgain']);
});
