import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import test from 'node:test';

/** Every screen a game page can be opened from: the sections, and any screen under a download toast. */
const SCREENS_UNDER_A_GAME = ['browse', 'search', 'homebrew', 'favorites', 'downloads', 'files', 'settings'];

const directory = new URL('./locales/', import.meta.url);
const locales = readdirSync(directory).filter((name) => name.endsWith('.json'));

for (const name of locales) {
  test(`${name} names every screen a game page goes back to`, () => {
    const strings = JSON.parse(readFileSync(new URL(name, directory), 'utf8'));
    const missing = SCREENS_UNDER_A_GAME.filter((screen) => !strings[`game.back.${screen}`]);
    assert.deepEqual(missing, []);
  });
}
