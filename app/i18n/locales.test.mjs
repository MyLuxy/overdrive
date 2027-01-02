import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import test from 'node:test';

const {configure, setLocale, t} = await import('./core.js');
const {compile} = await import('./icu.js');

const read = (code) => JSON.parse(readFileSync(new URL(`./locales/${code}.json`, import.meta.url), 'utf8'));
const en = read('en');
const pl = read('pl');

// Polish arrived for issue #121: a language is only added when the file carries every string, and
// Polish counts in one, few and many, which the interface's plurals have to follow.

test('Polish carries every English string', () => {
  assert.deepEqual(Object.keys(en).filter((key) => !(key in pl)), []);
});

// The PS5 cuts a notice that is too long, and nobody has measured where: 60 columns, a Chinese or Japanese
// character taking two, is shorter than the longest notices the app already sends.
test('the notice of an expired VikingFile sign-in is short in every language', () => {
  const columns = (text) => [...text].reduce((sum, char) => sum + (/\p{M}|\p{Cf}/u.test(char) ? 0 : /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(char) ? 2 : 1), 0);
  const codes = readdirSync(new URL('./locales/', import.meta.url)).map((name) => name.replace('.json', ''));
  assert.equal(codes.length, 19);
  const added = Object.keys(en).filter((key) => key.startsWith('add.viking'));
  for (const code of codes) {
    const texts = read(code);
    assert.ok(columns(texts['add.vikingNotice']) <= 60, `${code}: ${texts['add.vikingNotice']}`);
    assert.ok(columns(texts['add.vikingExpired']) <= 24, `${code}: ${texts['add.vikingExpired']}`);
    for (const key of added) assert.doesNotThrow(() => compile(texts[key]), `${code} ${key}`);
  }
});

test('every Polish string is a valid message', () => {
  for (const [key, text] of Object.entries(pl)) {
    assert.doesNotThrow(() => compile(text), key);
  }
});

test('Polish plurals say one, few and many', () => {
  configure((code) => (code === 'pl' ? pl : en), en);
  setLocale('pl');
  assert.equal(t('catalog.gameCount', {count: 1}), '1 gra');
  assert.equal(t('catalog.gameCount', {count: 3}), '3 gry');
  assert.equal(t('catalog.gameCount', {count: 22}), '22 gry', 'a 2 at the end wins over the teens rule');
  assert.equal(t('catalog.gameCount', {count: 5}), '5 gier');
  assert.equal(t('catalog.gameCount', {count: 12}), '12 gier');
  assert.equal(t('catalog.gameCount', {count: 0}), '0 gier');
});
