import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSchedule, defaultScheduleChoice, findFailureKind, findJobProblem, findScheduleProblem, isIntactSchedule, isWindowOpen, keepsConsoleAwake,
  nextNightOf, scheduleChoiceOf, scheduleTimesOf, stepMinute
} from './download-schedule.js';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const utc = () => 0;
const START = Date.UTC(2026, 11, 28, 1);
const STOP = Date.UTC(2026, 11, 28, 7);
const nightly = {startsAt: START, stopsAt: STOP, repeatsNightly: true};

test('findScheduleProblem: a window still ahead or already open is accepted', () => {
  assert.equal(findScheduleProblem(nightly, START - HOUR), '');
  assert.equal(findScheduleProblem(nightly, START + HOUR), '');
});

test('findScheduleProblem: a window in the past, reversed, too long or not a number is refused', () => {
  const refused = [
    [nightly, STOP],
    [{startsAt: STOP, stopsAt: START}, START - DAY],
    [{startsAt: START, stopsAt: START + 25 * HOUR + 1}, START],
    [{startsAt: Number.NaN, stopsAt: STOP}, START],
    [{startsAt: '1', stopsAt: STOP}, START],
    [undefined, START]
  ];
  for (const [times, now] of refused) assert.notEqual(findScheduleProblem(times, now), '');
});

test('nextNightOf: the same hours on the next day', () => {
  const schedule = createSchedule(nightly, utc);

  const next = nextNightOf(schedule, STOP, utc);

  assert.equal(next.startsAt, START + DAY);
  assert.equal(next.stopsAt, STOP + DAY);
});

test('nextNightOf: a console off for a week goes to the first window that has not ended', () => {
  const schedule = createSchedule(nightly, utc);

  const insideWindow = nextNightOf(schedule, START + 7 * DAY + HOUR, utc);
  const afterWindow = nextNightOf(schedule, STOP + 7 * DAY + HOUR, utc);

  assert.equal(insideWindow.startsAt, START + 7 * DAY);
  assert.equal(afterWindow.startsAt, START + 8 * DAY);
});

test('nextNightOf: a window across midnight keeps its length', () => {
  const schedule = createSchedule({startsAt: START - 2 * HOUR, stopsAt: STOP, repeatsNightly: true}, utc);

  const next = nextNightOf(schedule, STOP, utc);

  assert.equal(next.startsAt, START - 2 * HOUR + DAY);
  assert.equal(next.stopsAt, STOP + DAY);
});

test('nextNightOf: the local hours stay the same across a summer time change', () => {
  const change = START + 12 * HOUR;
  const summerAfterChange = (time) => time >= change ? 60 : 0;
  const schedule = createSchedule(nightly, summerAfterChange);

  const next = nextNightOf(schedule, STOP, summerAfterChange);

  assert.equal(next.startsAt, START + DAY - HOUR);
  assert.equal(next.stopsAt, STOP + DAY - HOUR);
});

test('keepsConsoleAwake: always before the first night, only from two hours ahead for later nights', () => {
  const first = createSchedule(nightly, utc);
  const later = nextNightOf(first, STOP, utc);

  assert.equal(keepsConsoleAwake(first, START - 3 * DAY, 2), true);
  assert.equal(keepsConsoleAwake(later, later.startsAt - 3 * HOUR, 2), false);
  assert.equal(keepsConsoleAwake(later, later.startsAt - 2 * HOUR, 2), true);
});

test('defaultScheduleChoice: the next one to seven in the morning', () => {
  const today = START / DAY - 1 / 24;

  assert.equal(defaultScheduleChoice(START - HOUR, utc).day, today);
  assert.equal(defaultScheduleChoice(START, utc).day, today + 1);
});

test('scheduleTimesOf: a stop at or before the start belongs to the next day', () => {
  const day = START / DAY - 1 / 24;

  const sameDay = scheduleTimesOf({day, startMinute: 60, stopMinute: 420, repeatsNightly: false}, utc);
  const overMidnight = scheduleTimesOf({day, startMinute: 1380, stopMinute: 420, repeatsNightly: false}, utc);

  assert.deepEqual(sameDay, {startsAt: START, stopsAt: STOP, startMinute: 60, stopMinute: 420, minutesEast: 0, repeatsNightly: false});
  assert.equal(overMidnight.stopsAt, STOP + DAY);
});

test('findScheduleProblem: a window of exactly 24 hours is accepted', () => {
  assert.equal(findScheduleProblem({startsAt: START, stopsAt: START + DAY}, START), '');
});

test('isIntactSchedule: minutes from the first to the last of the day, and nothing else', () => {
  const schedule = createSchedule(nightly, utc);

  for (const minute of [0, 1439]) assert.equal(isIntactSchedule({...schedule, startMinute: minute, stopMinute: minute}), true);
  for (const minute of [-1, 1440, 1.5, '60', undefined]) {
    assert.equal(isIntactSchedule({...schedule, startMinute: minute}), false);
    assert.equal(isIntactSchedule({...schedule, stopMinute: minute}), false);
  }
});

test('isWindowOpen: from the start to just before the stop', () => {
  const schedule = createSchedule(nightly, utc);

  assert.equal(isWindowOpen(schedule, START - 1), false);
  assert.equal(isWindowOpen(schedule, START), true);
  assert.equal(isWindowOpen(schedule, STOP - 1), true);
  assert.equal(isWindowOpen(schedule, STOP), false);
});

test('scheduleChoiceOf: the dialog opens with the day and hours a download already has', () => {
  const choice = {day: Math.floor(START / DAY), startMinute: 1380, stopMinute: 420, repeatsNightly: true};
  const times = scheduleTimesOf(choice, utc);
  const schedule = createSchedule(times, utc);

  assert.deepEqual(scheduleChoiceOf(schedule, utc), choice);
  assert.equal(defaultScheduleChoice(START, utc).repeatsNightly, false);
});

test('stepMinute: goes round at both ends of the day', () => {
  assert.equal(stepMinute(1435, 5), 0);
  assert.equal(stepMinute(0, -5), 1435);
  assert.equal(stepMinute(60, 60), 120);
});

test('scheduleTimesOf: the same start and stop time make a whole day', () => {
  const day = Math.floor(START / DAY);

  const times = scheduleTimesOf({day, startMinute: 60, stopMinute: 60, repeatsNightly: false}, utc);

  assert.equal(times.stopsAt - times.startsAt, DAY);
});

test('nextNightOf: every night of a year with clock changes is a window the queue itself accepts', () => {
  const SUMMER_BEGINS = Date.UTC(2027, 2, 28, 1);
  const SUMMER_ENDS = Date.UTC(2027, 9, 31, 1);
  const berlinOffset = (time) => time >= SUMMER_BEGINS && time < SUMMER_ENDS ? 120 : 60;
  const hours = [[420, 420], [150, 180], [60, 420], [120, 130], [1380, 150]];
  for (const [startMinute, stopMinute] of hours) {
    const choice = {day: Date.UTC(2027, 0, 1) / DAY, startMinute, stopMinute, repeatsNightly: true};
    const times = scheduleTimesOf(choice, berlinOffset);
    let schedule = createSchedule(times, berlinOffset);
    for (let night = 0; night < 365; night++) {
      schedule = nextNightOf(schedule, schedule.stopsAt, berlinOffset);
      const date = new Date(schedule.startsAt).toISOString();
      assert.equal(isIntactSchedule(schedule), true, `${startMinute}-${stopMinute} on ${date}`);
      assert.equal(schedule.startMinute, startMinute);
    }
  }
});

test('createSchedule: the hours stay as chosen when the service reads another time zone', () => {
  const twoHoursEast = () => 120;
  const choice = {day: Math.floor(START / DAY), startMinute: 60, stopMinute: 420, repeatsNightly: false};
  const times = scheduleTimesOf(choice, twoHoursEast);

  const schedule = createSchedule(times, utc);

  assert.deepEqual(scheduleChoiceOf(schedule, twoHoursEast), choice);
});

test('createSchedule: a first night on the summer time change keeps the chosen hours for later nights', () => {
  const SUMMER_BEGINS = Date.UTC(2027, 2, 28, 1);
  const berlinOffset = (time) => time >= SUMMER_BEGINS ? 120 : 60;
  const choice = {day: Date.UTC(2027, 2, 28) / DAY, startMinute: 150, stopMinute: 420, repeatsNightly: true};
  const times = scheduleTimesOf(choice, berlinOffset);

  const schedule = createSchedule(times, berlinOffset);
  const next = nextNightOf(schedule, schedule.stopsAt, berlinOffset);

  assert.equal(schedule.startMinute, 150);
  assert.equal(next.startsAt, Date.UTC(2027, 2, 29, 0, 30));
});

test('createSchedule: hours that are no minutes of a day are worked out from the times', () => {
  const schedule = createSchedule({...nightly, startMinute: 5000, stopMinute: 'seven'}, utc);

  assert.equal(schedule.startMinute, 60);
  assert.equal(schedule.stopMinute, 420);
});

test('findFailureKind: tells what can pass, what needs a new link, and what needs the player', () => {
  const expected = {
    temporary: [
      'Http.download https://example.com/a: server answered HTTP 503', 'Provider HTTP 429: its server is busy. Try again in a few minutes.',
      'range probe failed (HTTP 0, Could not resolve hostname)', 'Failure when receiving data from the peer', 'Failed sending data to the peer',
      'Server returned nothing (no headers, no data)', 'SSL connect error', 'Error in the HTTP2 framing layer', 'Transferred a partial file',
      "could not re-read the partial file's tail from the server", 'server returned an unexpected range response (HTTP 206)', 'server ignored the byte range (HTTP 200)',
      'server answered HTTP 416', 'Part 3: server answered HTTP 502'
    ],
    linkGone: ['server answered HTTP 404', 'Source unavailable: HTTP 410. Choose another source.'],
    lasting: [
      'write partial file: No space left on device', 'Storage disconnected. Reconnect the selected drive.', 'SHA-256 mismatch', '', undefined,
      'the server\'s file changed since this partial download; restart from zero', 'open partial file: Input/output error'
    ]
  };
  for (const [kind, messages] of Object.entries(expected))
    for (const message of messages) assert.equal(findFailureKind(message), kind, message);
});

test('nextNightOf: later nights keep the local hours when the service reads another time zone', () => {
  for (const minutesEast of [120, -300, 330]) {
    const appZone = () => minutesEast;
    const choice = {day: Math.floor(START / DAY), startMinute: 60, stopMinute: 420, repeatsNightly: true};
    const times = scheduleTimesOf(choice, appZone);
    let schedule = createSchedule(times, utc);
    for (let night = 1; night <= 3; night++) {
      schedule = nextNightOf(schedule, schedule.stopsAt, utc);
      assert.equal(schedule.startsAt, times.startsAt + night * DAY, `${minutesEast}, night ${night}`);
      assert.equal(schedule.stopsAt, times.stopsAt + night * DAY);
    }
  }
});

test('createSchedule: a zone that is none is ignored', () => {
  for (const minutesEast of [undefined, 'east', 5000, -5000, 1.5]) {
    const schedule = createSchedule({...nightly, minutesEast}, utc);
    assert.equal(nextNightOf(schedule, STOP, utc).startsAt, START + DAY, String(minutesEast));
  }
});

test('findJobProblem: a package whose console link expired is reconnected, not scheduled', () => {
  const problem = findJobProblem({state: 'awaiting-browser', proxy: {expired: true}});

  assert.notEqual(problem, '');
});
