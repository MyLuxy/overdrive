import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('../state/download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {configure, setLocale} = await import('../i18n/core.js');
const {compile} = await import('../i18n/icu.js');
const {canSchedule, scheduleNote, windowText} = await import('./schedule-text.js');
const {explainError, STALE_PARTIAL} = await import('./errors.js');

const localesFolder = new URL('../i18n/locales/', import.meta.url);
const readLocale = (code) => JSON.parse(readFileSync(new URL(`${code}.json`, localesFolder), 'utf8'));
const english = readLocale('en');
const twoHoursEast = () => 120;
const schedule = {startsAt: Date.UTC(2026, 11, 27, 23), stopsAt: Date.UTC(2026, 11, 28, 5)};

configure(readLocale, english);
setLocale('en');

test('scheduleNote: a waiting download says when it starts, in the console\'s time', () => {
  assert.equal(scheduleNote({state: 'scheduled', schedule}, twoHoursEast), 'Starts Dec 28, 2026, 01:00');
});

test('scheduleNote: a running download says when it stops', () => {
  assert.equal(scheduleNote({state: 'downloading', schedule}, twoHoursEast), 'Stops at 07:00');
});

test('scheduleNote: a paused download says what its schedule did, and others say nothing', () => {
  assert.equal(scheduleNote({state: 'paused', scheduleOutcome: 'stopped'}, twoHoursEast), english['downloads.schedule.stopped']);
  assert.equal(scheduleNote({state: 'paused', scheduleOutcome: 'missed'}, twoHoursEast), english['downloads.schedule.missed']);
  assert.equal(scheduleNote({state: 'paused'}, twoHoursEast), '');
});

test('windowText: both ends with their date', () => {
  assert.equal(windowText(schedule, twoHoursEast), 'Dec 28, 2026, 01:00 \u2013 Dec 28, 2026, 07:00');
});

test('canSchedule: not a finished download, nor one that has to be restarted', () => {
  assert.equal(canSchedule({state: 'downloading'}), true);
  assert.equal(canSchedule({state: 'awaiting-browser'}), true);
  assert.equal(canSchedule({state: 'paused', capturedLink: true}), true);
  assert.equal(canSchedule({state: 'queued', install: true}), false);
  assert.equal(canSchedule({state: 'failed', error: 'partial file has no matching durable checkpoint'}), false);
  assert.equal(canSchedule({state: 'failed', error: 'HTTP 500'}), true);
  for (const state of ['extracting', 'installing', 'downloaded', 'removing'])
    assert.equal(canSchedule({state}), false, state);
});

test('every language has every schedule text, as a valid message', () => {
  const isScheduleKey = (key) => key.includes('schedule') || key === 'downloads.action.startNow';
  const keys = Object.keys(english).filter(isScheduleKey);
  assert.ok(keys.length > 10);
  for (const file of readdirSync(localesFolder)) {
    const messages = readLocale(file.replace('.json', ''));
    for (const key of keys) {
      assert.equal(typeof messages[key], 'string', `${file} ${key}`);
      assert.doesNotThrow(() => compile(messages[key]), `${file} ${key}`);
      const placeholders = (text) => [...text.matchAll(/\{(\w+)/g)].map((match) => match[1]).sort();
      assert.deepEqual(placeholders(messages[key]), placeholders(english[key]), `${file} ${key}`);
    }
  }
});

test('scheduleNote: a download that failed says when it is tried again', () => {
  const retrying = {...schedule, retryAt: Date.UTC(2026, 11, 28, 0, 5)};

  assert.equal(scheduleNote({state: 'scheduled', schedule: retrying}, twoHoursEast), 'Starts Dec 28, 2026, 02:05');
});

test('a connection cut halfway is no damaged partial file: it can be resumed', () => {
  for (const message of ['Transferred a partial file', "could not re-read the partial file's tail from the server"]) {
    assert.equal(STALE_PARTIAL.test(message), false, message);
    assert.equal(explainError(message).title, english['errors.noConnection'], message);
  }
  assert.equal(STALE_PARTIAL.test('open partial file: No such file'), true);
});
