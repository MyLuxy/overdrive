// What a download's schedule reads as on its row and in its dialog.

import { formatDate2, t } from '../i18n/core.js';
import { clockText, isoDateOfDay, localTimeOf } from '../state/console-clock.js';
import { ScheduleOutcomeTexts, ScheduleStates } from '../state/download-schedule.constants.js';
import { findJobProblem } from '../state/download-schedule.js';

/** An instant as the console shows it: { date: "Dec 28, 2026", time: "01:00" }. */
function dateAndTimeOf(time, utcOffset) {
  const { day, minute } = localTimeOf(time, utcOffset);
  const isoDate = isoDateOfDay(day);
  const date = formatDate2(isoDate);
  const clock = clockText(minute);
  return { date, time: clock };
}

/** "Starts Dec 28, 2026, 01:00" while it waits, for its hours or for another try after a failure, "Stops at 07:00" while it runs, or why it is paused. */
export function scheduleNote(job, utcOffset) {
  const { schedule, scheduleOutcome, state } = job;
  const isExplained = state === "paused" && scheduleOutcome in ScheduleOutcomeTexts;
  let note = "";
  if (isExplained) note = t(ScheduleOutcomeTexts[scheduleOutcome]);
  else if (schedule && state === ScheduleStates.scheduled) {
    const nextStartAt = schedule.retryAt || schedule.startsAt;
    const start = dateAndTimeOf(nextStartAt, utcOffset);
    note = t("downloads.schedule.startsAt", start);
  } else if (schedule) {
    const { time } = dateAndTimeOf(schedule.stopsAt, utcOffset);
    note = t("downloads.schedule.stopsAt", { time });
  }
  return note;
}

/** "Dec 28, 2026, 01:00 – Dec 28, 2026, 07:00", under the dialog's values. */
export function windowText({ startsAt, stopsAt }, utcOffset) {
  const start = dateAndTimeOf(startsAt, utcOffset);
  const stop = dateAndTimeOf(stopsAt, utcOffset);
  return `${start.date}, ${start.time} \u2013 ${stop.date}, ${stop.time}`;
}

export function canSchedule(job) {
  const problem = findJobProblem(job);
  return problem === "";
}
