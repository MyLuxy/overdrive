import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('../state/download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {configure} = await import('../i18n/core.js');
const {STALE_PARTIAL, explainError} = await import('./errors.js');
const en = JSON.parse(readFileSync(new URL('../i18n/locales/en.json', import.meta.url), 'utf8'));
configure(() => en, en);

test('a connection cut halfway resumes; only a partial that cannot go on starts over', () => {
  for (const cut of ['Transferred a partial file', "Downloads.enqueue /data/a.pkg: Transferred a partial file", "could not re-read the partial file's tail from the server"]) {
    assert.ok(!STALE_PARTIAL.test(cut), cut);
    assert.equal(explainError(cut).title, en['errors.noConnection'], cut);
  }
  for (const stale of ['existing partial files require a valid checkpoint', 'open partial file (parent must exist; existing partial files require a valid checkpoint)', 'A partial download from an earlier session'])
    assert.ok(STALE_PARTIAL.test(stale), stale);
});

test('FileKeeper\'s refusal is said in every language, with the way out', async () => {
  const {readdirSync, readFileSync} = await import('node:fs');
  const {configure, setLocale} = await import('../i18n/core.js');
  const {FILEKEEPER_FAILED} = await import('../state/download-sources.js');
  const folder = new URL('../i18n/locales/', import.meta.url);
  const locales = Object.fromEntries(readdirSync(folder).filter(name => name.endsWith('.json'))
    .map(name => [name.slice(0, -5), JSON.parse(readFileSync(new URL(name, folder), 'utf8'))]));
  configure(code => locales[code] ?? locales.en, locales.en);
  const titles = new Set();
  for (const code of Object.keys(locales)) {
    setLocale(code);
    const {title, action} = explainError(FILEKEEPER_FAILED);
    assert.match(title, /FileKeeper/, code);
    assert.equal(action, locales[code]['errors.action.chooseSource'], code);
    titles.add(title);
  }
  assert.equal(titles.size, Object.keys(locales).length, 'no language falls back on another');
  setLocale('en');
});
