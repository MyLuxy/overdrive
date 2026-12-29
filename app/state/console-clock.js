// Local time as plain numbers: a day counted from 1970-01-01 and a minute of that day. The runtime has
// no local Date, only `utcOffset(time)`, the console's minutes east of UTC at an instant (DeviceInfo).

import { ClockUnits } from './download-schedule.constants.js';

/** 2026-12-27T23:05Z two hours east of UTC -> { day: 20815, minute: 65 }, which is December 28, 01:05. */
export function localTimeOf(time, utcOffset) {
  const localMs = time + utcOffset(time) * ClockUnits.minuteMs;
  const day = Math.floor(localMs / ClockUnits.dayMs);
  const minute = Math.floor((localMs - day * ClockUnits.dayMs) / ClockUnits.minuteMs);
  return { day, minute };
}

/**
 * The reverse: { day: 20815, minute: 65 } -> 2026-12-27T23:05Z. A time the summer change skips (00:30
 * when the clock goes from 00:00 to 01:00) gives the same moment counted on the clock before it: 01:30.
 */
export function instantOfLocalTime(day, minute, utcOffset) {
  const localMs = day * ClockUnits.dayMs + minute * ClockUnits.minuteMs;
  const offsetNearby = utcOffset(localMs);
  const nearby = localMs - offsetNearby * ClockUnits.minuteMs;
  const offsetThen = utcOffset(nearby);
  const instant = localMs - offsetThen * ClockUnits.minuteMs;
  const found = localTimeOf(instant, utcOffset);
  const isSkipped = found.day !== day || found.minute !== minute;
  const afterSkippedHour = Math.max(instant, nearby);
  return isSkipped ? afterSkippedHour : instant;
}

/** 20815 -> "2026-12-28", the form formatDate2 takes. Civil-from-days, with years that begin in March. */
export function isoDateOfDay(day) {
  const daysPerEra = 146097;
  const shifted = day + 719468;
  const era = Math.floor(shifted / daysPerEra);
  const dayOfEra = shifted - era * daysPerEra;
  const leapDays = Math.floor(dayOfEra / 1460) - Math.floor(dayOfEra / 36524) + Math.floor(dayOfEra / 146096);
  const yearOfEra = Math.floor((dayOfEra - leapDays) / 365);
  const daysBeforeYear = 365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100);
  const dayOfYear = dayOfEra - daysBeforeYear;
  const monthFromMarch = Math.floor((5 * dayOfYear + 2) / 153);
  const dayOfMonth = dayOfYear - Math.floor((153 * monthFromMarch + 2) / 5) + 1;
  const month = monthFromMarch < 10 ? monthFromMarch + 3 : monthFromMarch - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  const monthText = twoDigits(month);
  const dayText = twoDigits(dayOfMonth);
  return `${year}-${monthText}-${dayText}`;
}

/** 65 -> "01:05". */
export function clockText(minute) {
  const hours = Math.floor(minute / ClockUnits.minutesPerHour);
  const hourText = twoDigits(hours);
  const minuteText = twoDigits(minute % ClockUnits.minutesPerHour);
  return `${hourText}:${minuteText}`;
}

/** 7 -> "07". */
function twoDigits(number) {
  const digits = String(number);
  const paddedDigits = digits.padStart(2, "0");
  return paddedDigits;
}
