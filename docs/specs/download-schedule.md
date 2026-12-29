# Download schedule

A download can be given a start and a stop time, for example 01:00 to 07:00, once or every night until
it is finished. It uses the connection only between them.

Test files: `queue` = `app/state/download-queue-schedule.test.mjs`, `browser` =
`app/state/download-queue-schedule-browser.test.mjs`, `streaming` = `app/state/download-queue-streaming.test.mjs`,
`rules` =
`app/state/download-schedule.test.mjs`, `clock` = `app/state/console-clock.test.mjs`, `text` =
`app/downloads/schedule-text.test.mjs`, `client` = `remote/test/service-client.test.mjs`, `native` =
`remote/test/native-integration.test.mjs`, `power-off` = `remote/test/power-off.test.mjs`, `settings` =
`app/ui/settings-data.test.mjs`.

## Requirements

### Setting a schedule

- **DSCH-1** WHEN a schedule is set on a running download outside its hours, THE queue SHALL stop it, keep its partial file and show it as scheduled.
  Tests: queue › scheduling a running download stops it, keeps its partial file and starts it at the chosen time
- **DSCH-2** WHEN a schedule is set on a running download inside its hours, THE queue SHALL let it run.
  Tests: queue › scheduling a running download inside its window does not interrupt it
- **DSCH-3** WHEN a schedule is set again, THE queue SHALL replace the hours.
  Tests: queue › scheduling again replaces the hours
- **DSCH-4** IF the stop is not after the start, is more than a whole day of local hours after it, or has passed, THEN THE queue SHALL refuse the schedule with a message and change nothing.
  Tests: rules › findScheduleProblem: a window in the past, reversed, too long or not a number is refused; queue › times that make no window are refused and change nothing
- ~~**DSCH-5** IF the download waits for the browser, or its link came from a person, THEN THE queue SHALL refuse the schedule.~~ Removed 2026-12-28: a source's page usually gives its link with nobody touching it, so it can be opened at the start time.
- **DSCH-6** WHEN a download is scheduled, THE queue SHALL download it in Overdrive and not hand it to the PS5's Downloads, which it cannot stop.
  Tests: streaming › a scheduled PKG downloads here, not in the console's downloads; streaming › a PKG scheduled while its first bytes are read is not handed to the console either; queue › a schedule leaves the choice of where to download as the player made it

- **DSCH-32** IF the download only waits for its install, or its partial file can only be started over, THEN THE queue SHALL refuse the schedule and leave its error in place.
  Tests: queue › a download that only waits for its install or needs a restart cannot be scheduled
- **DSCH-33** IF the schedule cannot be saved, THEN THE queue SHALL tell the player and change nothing.
  Tests: queue › a schedule that could not be saved is told to the player; queue › a schedule that could not be saved changes nothing: the transfer runs on without it; queue › new hours that could not be saved leave the old ones; browser › a schedule that could not be saved leaves the open page and its capture alone; browser › scheduling closes the open page: nothing counts as busy until the start time
- **DSCH-44** THE schedule SHALL keep the hours as the player chose them, also on the night summer time begins and where the service reads another time zone.
  Tests: rules › createSchedule: the hours stay as chosen when the service reads another time zone; rules › createSchedule: a first night on the summer time change keeps the chosen hours for later nights; rules › createSchedule: hours that are no minutes of a day are worked out from the times; rules › nextNightOf: later nights keep the local hours when the service reads another time zone; rules › createSchedule: a zone that is none is ignored

### Starting

- **DSCH-7** WHEN the start time comes, THE queue SHALL queue the download and ask its source for a new link, unless the link came from the browser.
  Tests: queue › a part whose link its source gave is asked for anew, whatever the part before it needed; queue › a scheduled start asks the source for a new link, since the last one may have expired; native › real headless engine: HTTPS pairing, catalogue, pause/resume and native transfer without a TV process
- **DSCH-8** WHEN the queue is first able to run inside the hours, THE queue SHALL start late.
  Tests: queue › a console that wakes inside the window starts late
- **DSCH-9** IF the hours pass without a start, THEN THE queue SHALL notify the player once and log it.
  Tests: queue › a missed window is announced once and pauses a download scheduled once

- **DSCH-34** WHILE the drive of a download is missing, THE queue SHALL keep it scheduled and start it when the drive is back, as long as its hours last.
  Tests: queue › a drive that is not there yet keeps its download scheduled until it is back
- **DSCH-35** IF the hours pass while the download waits for its turn behind another, THEN THE queue SHALL announce it as missed.
  Tests: queue › a scheduled download that never got its turn is announced as missed

### Sources whose link comes from the browser

- **DSCH-38** WHEN such a download starts with a captured or pasted link, THE queue SHALL use that link first.
  Tests: browser › a link captured before the start time is used, without opening the page again; queue › a link the player pasted is kept for the start time
- **DSCH-39** WHILE a scheduled download needs a link within its hours, THE queue SHALL open the source's page by itself, capture the link and go on.
  Tests: browser › at the start time the page opens by itself, its link is captured and the download runs
- **DSCH-53** WHERE the player uses the browser built into Overdrive, THE queue SHALL still open a scheduled page in the console's own browser, which works with Overdrive closed.
  Tests: browser › at the start time the page opens by itself, its link is captured and the download runs
- **DSCH-40** IF a captured link expires halfway, THEN THE queue SHALL open the page again and keep what is downloaded.
  Tests: browser › a captured link refused with 403 halfway opens the page again and keeps what is downloaded; browser › a captured link refused with 404 halfway opens the page again and keeps what is downloaded
- **DSCH-41** IF three pages, five minutes apart, bring no bytes, THEN THE queue SHALL notify the player once and open no more that night.
  Tests: browser › a page that gives no link is tried three times, five minutes apart, then the player is told once; browser › a link that keeps failing does not open the page all night; queue › a source that asks for the browser at night tells the player
- **DSCH-42** WHEN a nightly download goes to its next night, THE queue SHALL close an open capture and start with all its attempts.
  Tests: browser › a night without a link moves a nightly download to the next night, where the page opens again; browser › after a night without a link the next night opens the page again, as often as the first
- **DSCH-45** IF another download keeps the browser for fifteen minutes, THEN THE queue SHALL notify the player once and open the page when it is free.
  Tests: browser › a page kept busy by another download is told to the player once, and opens when it is free
- **DSCH-43** WHEN the player closes the capture, THE queue SHALL drop the schedule. Without a schedule no page opens by itself.
  Tests: browser › a player who closes the capture takes over: no page opens again; browser › without a schedule the page never opens by itself

THE queue opens the page and reads the link. It presses nothing on the page and answers no check.

### Stopping

- **DSCH-10** WHEN the stop time comes, THE queue SHALL pause a download scheduled once and say why.
  Tests: queue › a download scheduled once is paused at its stop time and says why; browser › a download paused at its stop time does not keep the message of its page
- **DSCH-11** WHEN the stop time comes, THE queue SHALL move a nightly download to the same local hours of the next night that has not ended.
  Tests: queue › a nightly download goes back to scheduled for the next night and starts again; rules › nextNightOf: the same hours on the next day; rules › nextNightOf: a console off for a week goes to the first window that has not ended; rules › nextNightOf: a window across midnight keeps its length; rules › nextNightOf: the local hours stay the same across a summer time change; rules › nextNightOf: every night of a year with clock changes is a window the queue itself accepts
- **DSCH-12** WHEN the stop time comes, THE queue SHALL not start another scheduled download whose hours are over.
  Tests: queue › at the stop time no waiting scheduled download takes the place of the one that stops
- **DSCH-13** WHILE a file is being checked, extracted or installed, THE queue SHALL ignore the stop time.
  Tests: queue › checking the finished file goes on past the stop time. Extraction and installation drop the schedule in the same way and have no test of their own.
- **DSCH-14** THE queue SHALL never stop a download without a schedule.
  Tests: queue › a download without a schedule is never stopped by the clock

### The player takes over

- **DSCH-15** WHEN the player resumes a scheduled download, THE queue SHALL start it now and drop the schedule.
  Tests: queue › resuming by hand starts now and drops the schedule
- **DSCH-16** WHEN the player pauses a download inside its hours, THE queue SHALL keep it paused and drop the schedule.
  Tests: queue › pausing by hand inside the window stays paused and drops the schedule
- **DSCH-17** WHEN the player removes a schedule, THE queue SHALL pause a waiting download and let a running one go on.
  Tests: queue › removing the schedule of a waiting download pauses it; queue › removing the schedule of a running download lets it run past the stop time
- **DSCH-18** WHEN the player cancels a scheduled download, THE queue SHALL delete its partial file and forget it.
  Tests: queue › cancelling a scheduled download removes it and its partial file
- **DSCH-46** IF the files of a cancelled download cannot be deleted, THEN THE queue SHALL leave it paused without its schedule.
  Tests: queue › a scheduled download whose files could not be deleted stays paused and does not start at night

### Failures and restarts

- **DSCH-19** WHEN the queue restarts, THE queue SHALL let the schedule, not the restart, decide whether a scheduled download goes on.
  Tests: queue › a restart inside the window goes on; a restart after it does not download; queue › a restart in the middle of stopping keeps the schedule
- **DSCH-20** IF a scheduled download was running in two sessions that were cut, THEN THE queue SHALL leave it paused.
  Tests: queue › a download that crashed the app twice stays paused instead of starting on schedule
- **DSCH-21** IF a scheduled download fails for a reason that does not pass by itself (disk full, drive gone, damaged or changed file), THEN THE queue SHALL drop the schedule and wait for the player.
  Tests: queue › a failure that cannot pass (…) waits for the player (four messages); rules › findFailureKind: tells what can pass, what needs a new link, and what needs the player
- **DSCH-47** IF it fails for a reason that can pass (server busy, no connection, time out), THEN THE queue SHALL keep what is downloaded and try again with the same link after 2, 4, 8, then every 16 minutes until the stop time. A try that brought bytes starts the waits over. Only a dead link is replaced by a new one from the source.
  Tests: queue › a failure that can pass (…) is tried again two minutes later, with the same link and what is downloaded (five messages); queue › a busy server is asked with the same link every time, and only a dead link is replaced; queue › tries that bring nothing are two, four, eight, then every sixteen minutes apart, until the stop time; queue › a try that brought bytes starts the waits over; queue › a restart during a wait keeps the time of the next try; queue › pausing by hand during a wait ends the tries; browser › a busy server is tried again with the captured link, without opening the page; queue › a download without a schedule that fails is not tried again; text › scheduleNote: a download that failed says when it is tried again
- **DSCH-48** IF its link is dead three times in a row without a byte between them, THEN THE queue SHALL drop the schedule and notify the player.
  Tests: queue › a dead link is asked for anew three times, then the player is told; queue › one dead link after many busy answers does not end the night
- **DSCH-52** IF a source answers "too many requests" when it is asked for the link, THEN THE queue SHALL ask it again as after any failure that can pass, and not open its page.
  Tests: queue › a source that is busy when it is asked for the link is asked again, not opened in the browser; browser › a source page that answers "too many requests" says it is busy, one that forbids does not
- **DSCH-54** WHILE any download has a schedule, THE background service SHALL not turn the console off after downloads finish.
  Tests: power-off › a download waiting for its scheduled time keeps the console on
- **DSCH-61** WHEN the player cancels the scheduled download that held the console on, THE background service SHALL not turn it off for what finished before.
  Tests: power-off › cancelling the scheduled download that held the console on does not turn it off
- **DSCH-55** IF the built-in browser cannot show a page and the console's takes over, THEN THE queue SHALL keep the schedule.
  Tests: browser › the PS5 browser taking over from the built-in one keeps the schedule
- **DSCH-56** WHEN the queue starts inside the hours of a download that waits for its page, THE queue SHALL open that page.
  Tests: browser › a queue that starts inside the hours of a download waiting for its page opens it
- **DSCH-57** IF a package the console downloads itself waits for a new link, THEN THE queue SHALL refuse the schedule.
  Tests: rules › findJobProblem: a package whose console link expired is reconnected, not scheduled
- **DSCH-58** IF a set is found to be incomplete when its page is read, THEN THE queue SHALL drop its schedule.
  Tests: browser › a set found to be incomplete loses its schedule with its failure
- **DSCH-59** IF a try that brought bytes is cut with no time left for another, THEN THE queue SHALL end its hours as stopped, not as failed.
  Tests: queue › a try that brought bytes and is cut just before the stop time is no failure
- **DSCH-60** WHILE a download waits for its start, THE game page SHALL offer Restart, Remove and Other source. Restart and Remove take it out of its schedule. Other source does what it does for a paused download: one with nothing downloaded is replaced; one with bytes stays in the queue, schedule included.
  Tests: queue › a download waiting for its start can be removed from its game page; queue › restarting a download waiting for its start begins it over now, without its schedule. The menu and Other source have no unit test: the menu is checked in the preview.
- **DSCH-49** IF it still fails when its hours end, THEN THE queue SHALL notify the player once, pause a download scheduled once with its error, and move a nightly one to the next night.
  Tests: queue › a download scheduled once that still fails at its stop time is paused with its error, and told; queue › a nightly download that still fails at its stop time is told and tried the next night; queue › a failure with no time left for another try ends the hours at once; queue › a last try that is cut by the stop time before it brought bytes is told as failed; queue › a try that brought bytes until the stop time is no failure
- **DSCH-50** IF the partial files of a waiting download were deleted, THEN THE queue SHALL drop its schedule and pause it.
  Tests: queue › a scheduled download whose partial files were deleted is paused and waits for the player; queue › another drive at the same path does not cost a scheduled download its schedule
- **DSCH-51** A connection cut halfway SHALL not be shown as a damaged partial file, which offers only a restart.
  Tests: text › a connection cut halfway is no damaged partial file: it can be resumed

- **DSCH-27** IF a saved schedule is damaged, THEN THE queue SHALL drop it, pause its download and start as usual.
  Tests: queue › a damaged schedule in the queue file pauses its download instead of failing at every launch
- **DSCH-28** IF the queue file cannot be written or the console's time zone cannot be read during a check, THEN THE queue SHALL log it and go on.
  Tests: queue › a full disk at the start time neither throws from the clock check nor keeps the download from starting; queue › a console clock that cannot be read does not stop the queue
- **DSCH-29** WHEN the console's clock is changed by years, THE queue SHALL only change how long a download waits.
  Tests: queue › a console clock set years back or ahead changes nothing but the wait

- **DSCH-36** WHEN the app pauses the background service for an update, THE queue SHALL keep the schedules and start nothing before the service stops.
  Tests: queue › a pause for an update keeps the schedule and starts nothing before the service stops
- ~~**DSCH-37** IF a source asks for the browser at its start time, THEN THE queue SHALL notify the player.~~ Removed 2026-12-28: replaced by DSCH-41.

### Log

- **DSCH-30** THE queue SHALL log the scheduler's start with the console's clock and every waiting download, and each schedule's setting, start, delay, stop, failure, next try, next night, miss, refusal, removal and end, with the game and its local hours.
  Tests: queue › the log tells a scheduled night from start to end, with the game and its hours; queue › the log lists what waits when the scheduler starts, and says why a schedule was refused, missed or dropped; queue › the log tells a failure in the hours and the try after it
- **DSCH-31** THE log SHALL name a pasted link by its id only.
  Tests: queue › the log names a pasted link by its id only, since its title is a file name

### Keeping the console awake

- **DSCH-22** WHILE a download waits for its first night, THE queue SHALL keep the console out of rest mode; for later nights, only from the number of hours before the start that the player chose in Settings (1, 2, 4, 8 or 12; 2 unless changed), and THE dialog SHALL say that number.
  Tests: queue › the console stays awake for the first night, rests after it and is held again from two hours before; queue › a player who chose four hours has the console held that long before a later night; settings › the hours to stay awake before a nightly download are offered from one to twelve; rules › keepsConsoleAwake: always before the first night, only from two hours ahead for later nights
- **DSCH-23** WHILE downloads only wait for their start, THE background service SHALL still accept being stopped for an update.
  Tests: queue › the console stays awake for the first night, rests after it and is held again from two hours before; native › real headless engine: HTTPS pairing, catalogue, pause/resume and native transfer without a TV process

### Screens

- **DSCH-24** THE Downloads page SHALL list scheduled downloads in their own section and say when each starts, stops, or why it is paused, in the console's time and language.
  Tests: text › all; clock › all. The layout is checked by screenshots.
- **DSCH-25** THE dialog SHALL open with the next 01:00 to 07:00, once, or with the download's present schedule.
  Tests: rules › defaultScheduleChoice: the next one to seven in the morning; rules › scheduleTimesOf: a stop at or before the start belongs to the next day
- **DSCH-26** THE app SHALL reach the schedule of the background service's queue.
  Tests: client › TV queue forwards source recovery and completed-row actions instead of throwing not a function

## Not included

- Waking the console from rest mode or turning it off.
- Setting a schedule from the browser companion. It can start, pause or cancel a scheduled download.
- One schedule for every download, and speed limits by hour.
- Starting the background service after the console restarts: Overdrive has to be opened once.

## Open questions

- Whether `Power.keepAwake` holds a real console out of rest mode with Overdrive closed. With Overdrive
  open a PS5 ran through a night's window, but the log of that night stops about 40 minutes before the
  stop time, cause unknown. The service logs `power_tick=` with the system's answer.
- Whether a schedule runs with Overdrive closed, and whether the console opens its browser then, or over
  a game. None of this has been tried on a PS5.

On a PS5 the background service did read the console's local time.

## Changes

- 2026-12-28: first version.
- 2026-12-28: downloads whose link comes from the browser can be scheduled; their page opens by itself.
- 2026-12-28: a failure that can pass is tried again within the hours with the same link, after a real night ended at the first "server is busy" and a retry by hand simply went on.
- 2026-12-28: hours are kept as chosen, a schedule that was not saved changes nothing, and a cancelled or emptied download no longer starts at night.
- 2026-12-29: brought up to Overdrive 1.2.0; scheduled pages keep opening in the console's browser, not the new built-in one.
- 2026-12-29: later nights are held awake from two hours before instead of twelve, so the console rests longer.
- 2026-12-29: the hours before a later night are a setting.
- 2026-12-29: after review: a cancelled schedule no longer leads to a power-off, a page is opened after a restart and kept through a browser fallback, packages the console downloads cannot be scheduled, and a scheduled download's game page has its options.
