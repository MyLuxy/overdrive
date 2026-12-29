// The schedule's lines in app.log, or in service.log when the background service runs the queue. Times
// are the console's own, so a line can be compared with the clock on the TV.

import { clockText, isoDateOfDay, localTimeOf } from './console-clock.js';
import { ClockUnits, PastedLink } from './download-schedule.constants.js';

export function logSchedule(message) {
  console.log(`[download-schedule] ${message}`);
}

/** `"Demo" (PPSA28000/source-1): message`; a pasted link by its id only: its title is a file name. */
export function logJobSchedule(job, message) {
  const name = job.gameId === PastedLink.gameId ? job.id : `"${job.title}" (${job.id})`;
  logSchedule(`${name}: ${message}`);
}

/** 2026-12-27T23:00Z, two hours east -> "2026-12-28 01:00". */
export function localTimeText(time, utcOffset) {
  const { day, minute } = localTimeOf(time, utcOffset);
  const date = isoDateOfDay(day);
  const clock = clockText(minute);
  return `${date} ${clock}`;
}

/** "from 2026-12-28 01:00 to 2026-12-28 07:00". */
export function hoursText(schedule, utcOffset) {
  const start = localTimeText(schedule.startsAt, utcOffset);
  const stop = localTimeText(schedule.stopsAt, utcOffset);
  return `from ${start} to ${stop}`;
}

export function repetitionText(schedule) {
  return schedule.repeatsNightly ? "every night until finished" : "once";
}

/** " (2 min late)" when the console was off or asleep at the start time, else nothing. */
export function delayText(schedule, now) {
  const minutesLate = Math.floor((now - schedule.startsAt) / ClockUnits.minuteMs);
  return minutesLate > 0 ? ` (${minutesLate} min late)` : "";
}
