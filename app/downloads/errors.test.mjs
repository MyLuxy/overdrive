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
