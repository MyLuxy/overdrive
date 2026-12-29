// The hours a download may use the connection, and the rules on them. A schedule is kept on its job in
// the queue file:
//   startsAt, stopsAt        this night's window, in milliseconds since the epoch
//   startMinute, stopMinute  the same as local minutes of the day, so later nights keep their hours
//                            across a summer time change
//   repeatsNightly           whether an unfinished download goes on the next night
//   hasStarted               whether this window was used: one that ends unused was missed
//   isLaterNight             whether the window follows an earlier one
//   zoneShift                minutes between the app's time zone and the one the queue's process reads
//   retryAt, lastError       after a failure that can pass: when it is tried again, and what it was
//   failures, goneLinks      failures and dead links in a row, for the next wait and the limit
//   writtenAtFailure         the bytes at the last failure: with more of them the count starts over

import { instantOfLocalTime, localTimeOf } from './console-clock.js';
import { ClockUnits, FailureKinds, FailurePatterns, ScheduleDefaults, ScheduleLimits, ScheduleProblems, ScheduleStates } from './download-schedule.constants.js';
import { STALE_PARTIAL, cause } from '../downloads/errors.js';

/** Why this download could not start by itself, whatever the hours; empty when it could. */
export function findJobProblem(job) {
  const error = job.error || "";
  const isPartialUnusable = STALE_PARTIAL.test(error) || FailurePatterns.deletedPartial.test(error);
  // A finished package queued for its install has nothing left to download.
  // A package the console downloads itself, waiting for a new link, is reconnected to it instead.
  const isLeftToConsole = Boolean(job.proxy?.expired);
  const isSchedulable = ScheduleStates.schedulable.includes(job.state) && !job.install && !isLeftToConsole;
  let problem = "";
  if (!isSchedulable) problem = ScheduleProblems.notSchedulable;
  else if (isPartialUnusable) problem = ScheduleProblems.needsRestart;
  return problem;
}

/** Why these times make no schedule, for the player to read; empty when they do. */
export function findScheduleProblem(times, now) {
  const { startsAt, stopsAt } = times ?? {};
  if (!Number.isSafeInteger(startsAt) || !Number.isSafeInteger(stopsAt)) return ScheduleProblems.invalidTimes;
  if (stopsAt <= startsAt) return ScheduleProblems.stopBeforeStart;
  if (stopsAt - startsAt > ScheduleLimits.longestWindowMs) return ScheduleProblems.windowTooLong;
  if (stopsAt <= now) return ScheduleProblems.windowOver;
  return "";
}

/**
 * What a failed download needs: "server answered HTTP 503" -> temporary, "server answered HTTP 404" ->
 * linkGone, "SHA-256 mismatch" -> lasting, as everything that is not known to pass.
 */
export function findFailureKind(error = "") {
  const reason = cause(error);
  const isTemporary = FailurePatterns.temporary.some((pattern) => pattern.test(reason));
  if (isTemporary) return FailureKinds.temporary;
  const isLinkGone = FailurePatterns.linkGone.test(reason);
  return isLinkGone ? FailureKinds.linkGone : FailureKinds.lasting;
}

/**
 * The hours are kept as the player chose them. Worked out from the times they could differ: on the night
 * summer time begins, or where the background service reads another time zone than the app.
 */
export function createSchedule({ startsAt, stopsAt, startMinute, stopMinute, minutesEast, repeatsNightly }, utcOffset) {
  const start = localTimeOf(startsAt, utcOffset);
  const stop = localTimeOf(stopsAt, utcOffset);
  return {
    startsAt,
    stopsAt,
    startMinute: isMinuteOfDay(startMinute) ? startMinute : start.minute,
    stopMinute: isMinuteOfDay(stopMinute) ? stopMinute : stop.minute,
    zoneShift: zoneShiftOf(minutesEast, startsAt, utcOffset),
    repeatsNightly: repeatsNightly === true,
    hasStarted: false,
    isLaterNight: false
  };
}

/** The app two hours east, the background service in UTC -> 120; 0 when the app's zone is not known. */
function zoneShiftOf(minutesEast, time, utcOffset) {
  const shift = minutesEast - utcOffset(time);
  const isZone = Number.isInteger(minutesEast) && Math.abs(shift) <= ScheduleLimits.largestZoneShiftMinutes;
  return isZone ? shift : 0;
}

/** Whether a schedule read from the queue file can be trusted: a cut write or an edit may leave anything. */
export function isIntactSchedule(schedule) {
  const problem = findScheduleProblem(schedule, 0);
  const hasMinutes = isMinuteOfDay(schedule?.startMinute) && isMinuteOfDay(schedule?.stopMinute);
  return problem === "" && hasMinutes;
}

/** Whether this download's link comes from its source's web page: temporary, and not to be asked for anew. */
export function hasLinkFromBrowser(job) {
  const isFromBrowser = Boolean(job.capturedLink || job.isLinkFromBrowser);
  return isFromBrowser;
}

function isMinuteOfDay(minute) {
  const isWhole = Number.isInteger(minute);
  return isWhole && minute >= 0 && minute < ClockUnits.minutesPerDay;
}

export function isWindowOpen(schedule, now) {
  return now >= schedule.startsAt && now < schedule.stopsAt;
}

export function isWindowOver(schedule, now) {
  return now >= schedule.stopsAt;
}

/** The first later night whose window has not ended: tomorrow's, or further on after days switched off. */
export function nextNightOf(schedule, now, utcOffset) {
  const zoneShift = schedule.zoneShift || 0;
  const playerOffset = (time) => utcOffset(time) + zoneShift;
  const lastNight = localTimeOf(schedule.startsAt, playerOffset);
  const today = localTimeOf(now, playerOffset);
  // A window across midnight may have begun yesterday and still be open.
  let day = Math.max(lastNight.day + 1, today.day - 1);
  let window = windowOnDay(day, schedule, playerOffset);
  while (isWindowOver(window, now)) {
    day += 1;
    window = windowOnDay(day, schedule, playerOffset);
  }
  // Only the hours go on: failures and what happened to the browser page belong to the night that is over.
  const { startMinute, stopMinute, repeatsNightly } = schedule;
  return { ...window, startMinute, stopMinute, zoneShift, repeatsNightly, hasStarted: false, isLaterNight: true };
}

/**
 * Whether the console has to stay out of rest mode for this start. The player asked for the first one,
 * however far away; between later nights the console may rest as its own settings say.
 */
export function keepsConsoleAwake(schedule, now, hoursBefore) {
  return !schedule.isLaterNight || schedule.startsAt - now <= hoursBefore * ClockUnits.hourMs;
}

/** What the schedule dialog opens with: the next 01:00 to 07:00, once. */
export function defaultScheduleChoice(now, utcOffset) {
  const { day, minute } = localTimeOf(now, utcOffset);
  const { startMinute, stopMinute } = ScheduleDefaults;
  const isStillToday = minute < startMinute;
  return { day: isStillToday ? day : day + 1, startMinute, stopMinute, repeatsNightly: false };
}

/** What the dialog opens with for a download that already has a schedule. */
export function scheduleChoiceOf(schedule, utcOffset) {
  const { day } = localTimeOf(schedule.startsAt, utcOffset);
  const { startMinute, stopMinute, repeatsNightly } = schedule;
  return { day, startMinute, stopMinute, repeatsNightly };
}

/** The dialog's day and hours, with their instants: December 28 from 23:00 to 07:00 stops on December 29. */
export function scheduleTimesOf(choice, utcOffset) {
  const window = windowOnDay(choice.day, choice, utcOffset);
  const { startMinute, stopMinute, repeatsNightly } = choice;
  const minutesEast = utcOffset(window.startsAt);
  return { ...window, startMinute, stopMinute, minutesEast, repeatsNightly };
}

function windowOnDay(day, { startMinute, stopMinute }, utcOffset) {
  const stopDay = stopMinute > startMinute ? day : day + 1;
  const startsAt = instantOfLocalTime(day, startMinute, utcOffset);
  const stopsAt = instantOfLocalTime(stopDay, stopMinute, utcOffset);
  if (stopsAt > startsAt) return { startsAt, stopsAt };
  // The summer change skipped the start, which moved past the stop: the window keeps its length.
  const lengthMs = (stopMinute - startMinute) * ClockUnits.minuteMs;
  return { startsAt, stopsAt: startsAt + lengthMs };
}

/** One step of a dialog value, going round at the ends: minute 1435 plus 5 -> 0. */
export function stepMinute(minute, step) {
  const { minutesPerDay } = ClockUnits;
  return (minute + step + minutesPerDay) % minutesPerDay;
}
