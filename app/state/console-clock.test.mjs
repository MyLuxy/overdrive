import assert from 'node:assert/strict';
import test from 'node:test';
import {clockText, instantOfLocalTime, isoDateOfDay, localTimeOf} from './console-clock.js';

const HOUR = 3600e3;
const ONE_AM = 60;
const WINTER_OFFSET = 120;
const SUMMER_OFFSET = 180;
// Beirut, 2027: the clock goes from 00:00 to 01:00 on March 28 and back an hour on October 31.
const SUMMER_BEGINS = Date.UTC(2027, 2, 27, 22);
const SUMMER_ENDS = Date.UTC(2027, 9, 30, 21);
const beirutOffset = (time) => time >= SUMMER_BEGINS && time < SUMMER_ENDS ? SUMMER_OFFSET : WINTER_OFFSET;
const dayOf = (year, month, day) => Date.UTC(year, month - 1, day) / (24 * HOUR);

test('localTimeOf: an evening in UTC belongs to the next local day', () => {
  const time = Date.UTC(2026, 11, 27, 23, 5);

  const local = localTimeOf(time, beirutOffset);

  assert.deepEqual(local, {day: dayOf(2026, 12, 28), minute: 65});
});

test('instantOfLocalTime: one in the morning is found in winter and in summer', () => {
  const winter = instantOfLocalTime(dayOf(2026, 12, 28), ONE_AM, beirutOffset);
  const summer = instantOfLocalTime(dayOf(2027, 7, 10), ONE_AM, beirutOffset);

  assert.equal(winter, Date.UTC(2026, 11, 27, 23));
  assert.equal(summer, Date.UTC(2027, 6, 9, 22));
});

test('instantOfLocalTime: a time the summer change skips becomes the first moment after it, not the day before', () => {
  const skipped = instantOfLocalTime(dayOf(2027, 3, 28), 30, beirutOffset);

  assert.deepEqual(localTimeOf(skipped, beirutOffset), {day: dayOf(2027, 3, 28), minute: 90});
});

test('isoDateOfDay: month and leap-year ends', () => {
  for (const [year, month, day] of [[2026, 12, 31], [2027, 1, 1], [2028, 2, 29], [2028, 3, 1]]) {
    const expected = new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
    assert.equal(isoDateOfDay(dayOf(year, month, day)), expected);
  }
});

test('clockText: always two digits', () => {
  assert.equal(clockText(65), '01:05');
  assert.equal(clockText(0), '00:00');
  assert.equal(clockText(1439), '23:59');
});

test('instantOfLocalTime: west of UTC, a skipped time moves on and the first hour after it stays exact', () => {
  // New York, March 14, 2027: the clock goes from 02:00 to 03:00 at 07:00 UTC.
  const newYorkOffset = (time) => time >= Date.UTC(2027, 2, 14, 7) ? -240 : -300;
  const day = dayOf(2027, 3, 14);

  const skipped = instantOfLocalTime(day, 150, newYorkOffset);
  const firstHour = instantOfLocalTime(day, 180, newYorkOffset);

  assert.deepEqual(localTimeOf(skipped, newYorkOffset), {day, minute: 210});
  assert.equal(firstHour, Date.UTC(2027, 2, 14, 7));
});
