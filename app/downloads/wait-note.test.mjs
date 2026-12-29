import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('../state/download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {configure, setLocale} = await import('../i18n/core.js');
const {waitNote} = await import('./labels.js');
const read = code => JSON.parse(readFileSync(new URL(`../i18n/locales/${code}.json`, import.meta.url), 'utf8'));

// The background service worded the wait in English under a Spanish interface.
test("a source's wait is worded in the interface's language, not the queue's", () => {
  configure(read, read('en'));
  setLocale('es');
  const now = 1_800_000_000_000;
  const job = left => ({state: 'queued', retryAt: now + left, message: 'Waiting for the provider · about 1 minute left'});
  assert.equal(waitNote(job(600e3), undefined, now), 'Esperando al proveedor · faltan unos 10 minutos');
  assert.equal(waitNote(job(30e3), undefined, now), 'Esperando al proveedor · falta 1 minuto');
  assert.equal(waitNote(job(-1e3), undefined, now), 'Esperando al proveedor · falta 1 minuto');
  assert.equal(waitNote({state: 'queued', message: 'x'}, undefined, now), '');
  assert.equal(waitNote({state: 'paused', retryAt: now}, undefined, now), '');
  assert.equal(waitNote(null), '');
});
