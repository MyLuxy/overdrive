// Starts and stops the queue's downloads at the times chosen for them. The queue owns the jobs and the
// transfers; this decides when, and keeps each job's `schedule` and its "scheduled" state.

import { awakeHours } from './awake-hours.js';
import { t } from '../i18n/core.js';
import { delayText, hoursText, localTimeText, logJobSchedule, logSchedule, repetitionText } from './download-schedule-log.js';
import { FailureKinds, ScheduleLimits, ScheduleOutcomes, ScheduleStates } from './download-schedule.constants.js';
import {
  createSchedule, findFailureKind, findJobProblem, findScheduleProblem, hasLinkFromBrowser, isIntactSchedule, isWindowOpen, isWindowOver,
  keepsConsoleAwake, nextNightOf
} from './download-schedule.js';

/** The console's minutes east of UTC, or 0 when it cannot say: hours in UTC are better than no queue. */
function readOffset(utcOffset, time) {
  let minutesEast = 0;
  try {
    minutesEast = utcOffset(time);
  } catch (error) {
    logSchedule(`console time zone not read, using UTC: ${error.message}`);
  }
  return minutesEast;
}

export class DownloadScheduleService {
  #queue;
  #notifications;
  #now;
  #utcOffset;
  #heldUntil = 0;
  #jobsWithoutDrive = new Set();

  /**
   * `queue` is what the service needs from the download queue: `listJobs()`, `isTransferring(job)`,
   * `stopTransfer(job)`, `isDriveReady(job)`, `saveSchedule()`, which throws when it cannot, and
   * `scheduleChanged()`, which never does. Both tell the screens and start what waits. For a source whose
   * link comes from its web page: `canCaptureLink(job)`, `isCapturing(job)`, `isBrowserBusy()`, `openBrowser(job)`,
   * `stopCapture(job)`.
   */
  constructor({ queue, notifications, now, utcOffset }) {
    this.#queue = queue;
    this.#notifications = notifications;
    this.#now = now;
    this.#utcOffset = (time) => readOffset(utcOffset, time);
  }

  /** Why this download cannot have this schedule, for the player to read; empty when it can. */
  findProblem(job, times) {
    const now = this.#now();
    const jobProblem = findJobProblem(job);
    const timesProblem = findScheduleProblem(times, now);
    const problem = jobProblem || timesProblem;
    if (problem) logJobSchedule(job, `not scheduled: ${problem}`);
    return problem;
  }

  scheduleDownload(job, times) {
    const now = this.#now();
    const { schedule, scheduleOutcome, state, error } = job;
    const isTransferring = this.#queue.isTransferring(job);
    job.schedule = createSchedule(times, this.#utcOffset);
    delete job.scheduleOutcome;
    const isOpen = isWindowOpen(job.schedule, now);
    if (!isTransferring) this.#markAsWaiting(job);
    else if (isOpen) job.schedule.hasStarted = true;
    this.#saveOrUndo(job, { schedule, scheduleOutcome, state, error });
    // Only now: a schedule that was not saved must leave the open page of its source alone.
    this.#closeOpenPage(job);
    this.#logHours(job, "scheduled");
    if (isTransferring && !isOpen) this.#queue.stopTransfer(job);
    this.applySchedules();
  }

  #closeOpenPage(job) {
    if (!this.#queue.isCapturing(job)) return;
    this.#queue.stopCapture(job);
    this.#queue.scheduleChanged();
  }

  /** The player reads "not saved": then nothing may have changed either. */
  #saveOrUndo(job, valuesBefore) {
    try {
      this.#queue.saveSchedule();
    } catch (error) {
      Object.assign(job, valuesBefore);
      this.#queue.scheduleChanged();
      throw error;
    }
  }

  /** Its turn has come and its transfer begins: until then its hours can still be missed. */
  noteTurn(job) {
    if (!job.schedule) return;
    job.schedule.hasStarted = true;
    // What an earlier session left on disk is not this try's doing.
    job.schedule.writtenAtFailure ??= job.written || 0;
    delete job.schedule.retryAt;
  }

  /** Whether this failure is tried again within the hours, so that nobody has to be told yet. */
  canRetryFailure(job) {
    if (!job.schedule) return false;
    const kind = findFailureKind(job.error);
    switch (kind) {
      case FailureKinds.temporary:
        return true;
      case FailureKinds.linkGone:
        // A link that came from a person cannot be asked for anew.
        return !hasLinkFromBrowser(job) && this.#countGoneLinks(job) < ScheduleLimits.goneLinkFailures;
      default:
        return false;
    }
  }

  /** The failures in a row, this one included: a try that brought bytes starts the count over. */
  #countFailures(job) {
    const { failures = 0 } = job.schedule;
    return this.#hasNewBytes(job) ? 1 : failures + 1;
  }

  /** The same for dead links only: a busy server between them starts that count over too. */
  #countGoneLinks(job) {
    const kind = findFailureKind(job.error);
    if (kind !== FailureKinds.linkGone) return 0;
    const { goneLinks = 0 } = job.schedule;
    return this.#hasNewBytes(job) ? 1 : goneLinks + 1;
  }

  #hasNewBytes(job) {
    const { writtenAtFailure = 0 } = job.schedule;
    return job.written > writtenAtFailure;
  }

  /** Back to waiting, for minutes instead of a day; with no time left for a try its hours are over. */
  #waitForRetry(job, now) {
    const { schedule, error } = job;
    const waits = ScheduleLimits.failureRetryMs;
    const goneLinks = this.#countGoneLinks(job);
    const failures = this.#countFailures(job);
    Object.assign(schedule, { goneLinks, failures });
    schedule.lastError = error;
    const waitIndex = Math.min(schedule.failures, waits.length) - 1;
    const retryAt = now + waits[waitIndex];
    if (retryAt >= schedule.stopsAt) {
      logJobSchedule(job, `failed: ${error}; no time left for another try`);
      this.#closeWindow(job, now);
      return;
    }
    schedule.writtenAtFailure = job.written;
    schedule.retryAt = retryAt;
    this.#waitForStart(job);
    const retryTime = localTimeText(retryAt, this.#utcOffset);
    logJobSchedule(job, `failed: ${error}; trying again at ${retryTime}`);
  }

  /** Opens the source's page for its link, as the player would. Whether anything changed. */
  #askBrowserForLink(job, now) {
    this.#forgetAttemptsAfterProgress(job);
    const { browserAttempts, nextBrowserAttemptAt, isPlayerTold } = job.schedule;
    const isCapturing = this.#queue.isCapturing(job);
    if (isPlayerTold || isCapturing || now < nextBrowserAttemptAt) return false;
    const isBrowserBusy = this.#queue.isBrowserBusy();
    if (isBrowserBusy) return this.#waitForBrowser(job, now);
    const canCapture = this.#queue.canCaptureLink(job);
    if (!canCapture || browserAttempts >= ScheduleLimits.browserAttempts) this.#tellPlayerToOpenPage(job);
    else this.#openPage(job, now);
    return true;
  }

  /** Another download's page is open. One that asks the player something stays open all night. */
  #waitForBrowser(job, now) {
    const { schedule } = job;
    schedule.browserBusySince ??= now;
    const isTooLong = now - schedule.browserBusySince >= ScheduleLimits.browserBusyMs;
    if (!isTooLong || schedule.isToldBrowserBusy) return false;
    schedule.isToldBrowserBusy = true;
    logJobSchedule(job, "another download keeps the browser; its page opens once that one is finished or cancelled");
    this.#notifyPlayer(job, "downloadState.awaiting-browser");
    return true;
  }

  /** A link that brought bytes was a good one: the next page (another part, an expiry) has all its attempts. */
  #forgetAttemptsAfterProgress(job) {
    const { schedule } = job;
    const isFirst = schedule.browserAttempts === undefined;
    if (!isFirst && job.written <= schedule.writtenAtAttempt) return;
    schedule.browserAttempts = 0;
    schedule.nextBrowserAttemptAt = 0;
    schedule.isPlayerTold = false;
    schedule.writtenAtAttempt = job.written;
  }

  #openPage(job, now) {
    const { schedule } = job;
    schedule.browserAttempts += 1;
    schedule.nextBrowserAttemptAt = now + ScheduleLimits.browserRetryMs;
    delete schedule.browserBusySince;
    logJobSchedule(job, `its source needs the browser: opening its page, attempt ${schedule.browserAttempts} of ${ScheduleLimits.browserAttempts}`);
    try {
      this.#queue.openBrowser(job);
    } catch (error) {
      logJobSchedule(job, `its page could not be opened: ${error.message}`);
    }
  }

  /** Nobody is there at night to see it: the console's notification stays for the morning. */
  #tellPlayerToOpenPage(job) {
    job.schedule.isPlayerTold = true;
    logJobSchedule(job, "no link came from its page; the player has to open it");
    this.#notifyPlayer(job, "downloadState.awaiting-browser");
  }

  #notifyPlayer(job, textKey) {
    const message = t(textKey);
    this.#notifications.show(message, job.title);
  }

  /** An update is about to stop this service: the schedules stay, and open again in the next one. */
  holdForUpdate() {
    const now = this.#now();
    this.#heldUntil = now + ScheduleLimits.updateHoldMs;
    logSchedule("held for an update: no scheduled start until the service has restarted");
  }

  /** The player takes over: a download waiting for its start is paused, a running one runs on. */
  removeSchedule(job) {
    if (job.schedule) logJobSchedule(job, "schedule removed by the player");
    this.#dropSchedule(job);
  }

  /** Nothing is left to go on with: only the player can say whether to start over. */
  dropForDeletedFiles(job) {
    if (job.schedule) logJobSchedule(job, "schedule dropped, its partial files were deleted");
    this.#dropSchedule(job);
  }

  #dropSchedule(job) {
    delete job.schedule;
    delete job.scheduleOutcome;
    if (job.state === ScheduleStates.scheduled) job.state = "paused";
  }

  /** Starts, stops or moves on every schedule whose time has come. */
  applySchedules() {
    const jobs = this.#queue.listJobs();
    let hasChanged = false;
    for (const job of jobs) {
      if (!job.schedule) continue;
      const jobChanged = this.#applySchedule(job);
      hasChanged = hasChanged || jobChanged;
    }
    if (hasChanged) this.#queue.scheduleChanged();
  }

  /** Called when a job stops running, before the queue goes on to the next one. */
  settleAfterRun(job) {
    if (!job.schedule) return;
    const now = this.#now();
    if (job.state === "failed" && this.canRetryFailure(job)) {
      this.#waitForRetry(job, now);
      return;
    }
    if (ScheduleStates.ended.includes(job.state)) this.#endSchedule(job);
    if (job.state !== "paused") return;
    if (isWindowOver(job.schedule, now)) this.#closeWindow(job, now);
    else this.#waitForStart(job);
  }

  /** Called once, when the queue file is read and before anything else reads its schedules. */
  start() {
    this.#discardDamagedSchedules();
    const jobs = this.#queue.listJobs();
    const scheduledJobs = jobs.filter((job) => job.schedule);
    const now = this.#now();
    const clock = localTimeText(now, this.#utcOffset);
    const minutesEast = this.#utcOffset(now);
    const zone = minutesEast < 0 ? `UTC${minutesEast}` : `UTC+${minutesEast}`;
    logSchedule(`scheduler started: console clock ${clock} (${zone} min), ${scheduledJobs.length} downloads scheduled`);
    for (const job of scheduledJobs) this.#logHours(job, "waiting");
  }

  #logHours(job, event) {
    const hours = hoursText(job.schedule, this.#utcOffset);
    const repetition = repetitionText(job.schedule);
    logJobSchedule(job, `${event} ${hours}, ${repetition}`);
  }

  #discardDamagedSchedules() {
    const jobs = this.#queue.listJobs();
    for (const job of jobs) {
      const isExpected = job.schedule !== undefined || job.state === ScheduleStates.scheduled;
      if (!isExpected || isIntactSchedule(job.schedule)) continue;
      const damaged = JSON.stringify(job.schedule);
      logJobSchedule(job, `its saved schedule is damaged and was dropped: ${damaged}`);
      this.#dropSchedule(job);
    }
  }

  /** Its bytes are all here, or it stopped on something only the player can solve. */
  #endSchedule(job) {
    const reason = job.error ? `: ${job.error}` : "";
    logJobSchedule(job, `schedule dropped, the download ended as ${job.state}${reason}`);
    delete job.schedule;
  }

  /** Cut by a restart or paused for an update: its schedule decides when it goes on. */
  waitForSchedule(job) {
    this.#waitForStart(job);
  }

  needsConsoleAwake() {
    const now = this.#now();
    const jobs = this.#queue.listJobs();
    const isWaitingAwake = jobs.some((job) => this.#isWaitingAwake(job, now));
    return isWaitingAwake;
  }

  #isWaitingAwake(job, now) {
    if (!job.schedule) return false;
    if (job.state === ScheduleStates.awaitingBrowser) return !job.schedule.isPlayerTold;
    const hoursBefore = awakeHours();
    return job.state === ScheduleStates.scheduled && keepsConsoleAwake(job.schedule, now, hoursBefore);
  }

  #applySchedule(job) {
    const now = this.#now();
    const isWaiting = job.state === ScheduleStates.scheduled;
    const isAwaitingBrowser = job.state === ScheduleStates.awaitingBrowser;
    const isUsingConnection = ScheduleStates.transferring.includes(job.state);
    const isOver = isWindowOver(job.schedule, now);
    const isOpen = isWindowOpen(job.schedule, now);
    const isWaitingForRetry = now < job.schedule.retryAt;
    const isHeld = now < this.#heldUntil || isWaitingForRetry;
    switch (true) {
      case isWaiting && isOpen && isHeld:
        return false;
      case isWaiting && isOpen:
        return this.#openWindow(job, now);
      case isAwaitingBrowser && isOpen && !isHeld:
        return this.#askBrowserForLink(job, now);
      case (isWaiting || isAwaitingBrowser) && isOver:
        this.#closeWindow(job, now);
        return true;
      case isUsingConnection && isOver:
        this.#stopUsingConnection(job, now);
        return true;
      default:
        return false;
    }
  }

  /** Whether it opened: a drive that is not there yet is waited for as long as the hours last. */
  #openWindow(job, now) {
    const isDriveReady = this.#queue.isDriveReady(job);
    if (!isDriveReady) {
      if (!this.#jobsWithoutDrive.has(job.id)) logJobSchedule(job, `start time reached, waiting for its drive ${job.root}`);
      this.#jobsWithoutDrive.add(job.id);
      return false;
    }
    this.#jobsWithoutDrive.delete(job.id);
    job.state = "queued";
    if (!this.#canReuseLink(job)) this.#forgetLink(job);
    const delay = delayText(job.schedule, now);
    const stop = localTimeText(job.schedule.stopsAt, this.#utcOffset);
    const event = job.schedule.retryAt ? "trying again" : `start time reached${delay}`;
    logJobSchedule(job, `${event}, downloading until ${stop}`);
    return true;
  }

  /** A busy server refused the moment, not the link: the next try goes on with the same one. */
  #canReuseLink(job) {
    const { retryAt, goneLinks } = job.schedule;
    const isTryAfterBusy = Boolean(retryAt) && goneLinks === 0;
    return isTryAfterBusy || hasLinkFromBrowser(job);
  }

  /** It may have expired since the last night; the partial file goes on with a new one. */
  #forgetLink(job) {
    delete job.options;
    delete job.reresolved;
    const part = job.parts?.[job.partIndex];
    if (part && !part.completed) delete part.options;
  }

  #stopUsingConnection(job, now) {
    logJobSchedule(job, `stop time reached, stopping at ${job.written} of ${job.total ?? "unknown"} bytes`);
    // A running transfer ends a moment later, and settleAfterRun closes its window then.
    if (this.#queue.isTransferring(job)) this.#queue.stopTransfer(job);
    else this.#closeWindow(job, now);
  }

  #closeWindow(job, now) {
    const wasMissed = !job.schedule.hasStarted;
    // A last try that brought nothing failed as well, cut by the stop time or not.
    const lastError = this.#hasNewBytes(job) ? "" : job.schedule.lastError || "";
    if (wasMissed) this.#announceMissedWindow(job);
    else if (lastError) this.#notifyPlayer(job, "downloads.notice.failed");
    if (job.schedule.repeatsNightly) {
      job.schedule = nextNightOf(job.schedule, now, this.#utcOffset);
      this.#waitForStart(job);
      const hours = hoursText(job.schedule, this.#utcOffset);
      logJobSchedule(job, `next night ${hours}`);
      return;
    }
    this.#queue.stopCapture(job);
    delete job.schedule;
    job.state = "paused";
    job.error = lastError;
    job.scheduleOutcome = wasMissed ? ScheduleOutcomes.missed : ScheduleOutcomes.stopped;
  }

  #waitForStart(job) {
    this.#queue.stopCapture(job);
    this.#markAsWaiting(job);
  }

  #markAsWaiting(job) {
    job.state = ScheduleStates.scheduled;
    job.error = "";
    job.bytesPerSecond = 0;
  }

  #announceMissedWindow(job) {
    const hours = hoursText(job.schedule, this.#utcOffset);
    logJobSchedule(job, `missed: nothing ran ${hours}`);
    this.#notifyPlayer(job, "downloads.schedule.missed");
  }
}
