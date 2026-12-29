export const ClockUnits = Object.freeze({
  minuteMs: 60e3,
  hourMs: 3600e3,
  dayMs: 24 * 3600e3,
  minutesPerHour: 60,
  minutesPerDay: 24 * 60
});

export const ScheduleLimits = Object.freeze({
  /** How often the queue compares its schedules with the clock. */
  checkIntervalMs: 15e3,
  /** A whole day of local hours, which lasts 25 hours on the night summer time ends. */
  longestWindowMs: 25 * ClockUnits.hourMs,
  /** No time zone is further from another than this. */
  largestZoneShiftMinutes: 26 * ClockUnits.minutesPerHour,
  /** After a pause for an update, no start for this long: the service is about to be stopped. */
  updateHoldMs: ClockUnits.minuteMs,
  /** How often a source's page is opened for its link before the player is told, and how far apart. */
  browserAttempts: 3,
  browserRetryMs: 5 * ClockUnits.minuteMs,
  /** How long another download may keep the browser before the player is told: only a question to them takes longer. */
  browserBusyMs: 15 * ClockUnits.minuteMs,
  /** The waits after a failure that can pass, each twice the one before: the last one repeats until the stop time. */
  failureRetryMs: Object.freeze([2, 4, 8, 16].map((minutes) => minutes * ClockUnits.minuteMs)),
  /** How often in a row a source's link may be dead before the player is told. */
  goneLinkFailures: 3
});

/** The hours offered for holding the console awake before a later night: the first is the default. */
export const AwakeHourChoices = Object.freeze([2, 1, 4, 8, 12]);

export const ScheduleDefaults = Object.freeze({
  startMinute: 1 * ClockUnits.minutesPerHour,
  stopMinute: 7 * ClockUnits.minutesPerHour,
  minuteStep: 5
});

export const ScheduleStates = Object.freeze({
  scheduled: "scheduled",
  awaitingBrowser: "awaiting-browser",
  /** The states that use the connection: the only ones a stop time ends. */
  transferring: Object.freeze(["queued", "resolving", "connecting", "downloading"]),
  /** The states a download can be given a schedule in. */
  schedulable: Object.freeze(["queued", "resolving", "connecting", "downloading", "paused", "failed", "scheduled", "awaiting-browser"]),
  /** What a download that ran can end in with no reason to start again by itself. */
  ended: Object.freeze([
    "failed", "downloaded", "file-downloaded", "installer-required", "installed",
    "extraction-required", "extracted"
  ])
});

/** What a failure within the hours asks for: another try, a new link, or the player. */
export const FailureKinds = Object.freeze({ temporary: "temporary", linkGone: "linkGone", lasting: "lasting" });

/** How the reason of a failure is read, and of a partial that is gone. */
export const FailurePatterns = Object.freeze({
  deletedPartial: /partial files were deleted/i,
  linkGone: /HTTP (?:401|403|404|410)\b/,
  temporary: Object.freeze([
    // The server is up and asks for patience, or answered a range wrongly: "server answered HTTP 503".
    /HTTP (?:408|416|425|429|5\d\d)\b/,
    /server is busy|ignored the byte range|unexpected range response/i,
    // The connection: "Couldn't connect to server", "Could not resolve hostname", "Timeout was reached".
    /could(?:n't| not) (?:connect|resolve)|timeout|timed out|unreachable/i,
    // Cut halfway: "Failure when receiving data from the peer", "Transferred a partial file".
    /(?:receiving|sending) data|returned nothing|SSL connect|HTTP\/?2 framing/i,
    /transferred a partial file|re-read the partial file/i
  ])
});

/** Why a download scheduled once is paused, for the screen to explain. */
export const ScheduleOutcomes = Object.freeze({ stopped: "stopped", missed: "missed" });

/** The text shown for each of those outcomes. */
export const ScheduleOutcomeTexts = Object.freeze({
  [ScheduleOutcomes.missed]: "downloads.schedule.missed",
  [ScheduleOutcomes.stopped]: "downloads.schedule.stopped"
});

/** A pasted link is a download of this game id. */
export const PastedLink = Object.freeze({ gameId: "link" });

export const ScheduleProblems = Object.freeze({
  invalidTimes: "Choose a start and a stop time.",
  stopBeforeStart: "The stop time has to be after the start time.",
  windowTooLong: "A schedule can last 24 hours at most.",
  windowOver: "This stop time has already passed.",
  needsRestart: "Its partial file cannot be continued. Restart this download, then schedule it.",
  notSchedulable: "This download cannot be scheduled now."
});
