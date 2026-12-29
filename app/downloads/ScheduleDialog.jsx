import { awakeHours } from '../state/awake-hours.js';
import '../assets/Inter-Regular.ttf';
import { useEffect, useRef, useState } from 'react';
import { ValueStepper } from './ValueStepper.jsx';
import { windowText } from './schedule-text.js';
import { formatDate2 } from '../i18n/core.js';
import { useT } from '../i18n/index.js';
import { clockText, isoDateOfDay, localTimeOf } from '../state/console-clock.js';
import { ClockUnits, ScheduleDefaults, ScheduleStates } from '../state/download-schedule.constants.js';
import { defaultScheduleChoice, hasLinkFromBrowser, scheduleChoiceOf, scheduleTimesOf, stepMinute } from '../state/download-schedule.js';
import { downloadQueue } from '../state/downloads.js';
import { serviceAvailable } from '../state/remote-service.js';
import { Button2 } from '../ui/Button.jsx';
import { colors } from '../ui/colors.js';
import { DeviceInfo, FocusScope, Text, View } from '@ps5-react/core';

const { minutesPerHour } = ClockUnits;
const COVER = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 50, alignItems: "center", justifyContent: "center", backgroundColor: "#000000f2" };
const PANEL = { width: 1380, gap: 30, borderRadius: 18, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.surface, padding: 48 };
const TITLE = { fontFamily: "Inter-Regular", fontSize: 36, lineHeight: 48, color: colors.fg };
const BODY = { width: 1260, fontFamily: "Inter-Regular", fontSize: 24, lineHeight: 36, color: colors.muted };
const ROW = { flexDirection: "row", gap: 12 };
// A clock reads left to right in every language: mirrored, 01:00 would read 00:01.
const HOUR_THEN_MINUTE = { flexDirection: "row", direction: "ltr" };

function firstChoiceFor(job) {
  const now = Date.now();
  const choice = job.schedule
    ? scheduleChoiceOf(job.schedule, DeviceInfo.utcOffset)
    : defaultScheduleChoice(now, DeviceInfo.utcOffset);
  return choice;
}

/** The hour and the minutes of one time of day, stepped apart: 01:55 -> "01" and "55". */
function TimeSteppers({ focusKey, label, minute, onChange }) {
  const [hourText, minuteText] = clockText(minute).split(":");
  const changeBy = (minutes) => {
    const changedMinute = stepMinute(minute, minutes);
    onChange(changedMinute);
  };
  const stepHours = (direction) => changeBy(direction * minutesPerHour);
  const stepMinutes = (direction) => changeBy(direction * ScheduleDefaults.minuteStep);
  return (
    <View style={HOUR_THEN_MINUTE}>
      <ValueStepper focusKey={`${focusKey}:hour`} label={label} value={hourText} width={130} onStep={stepHours} />
      <ValueStepper focusKey={`${focusKey}:minute`} label=" " value={minuteText} width={130} onStep={stepMinutes} />
    </View>
  );
}

export function ScheduleDialog({ job, onClose, onSaved }) {
  const t = useT();
  const [choice, setChoice] = useState(() => firstChoiceFor(job));
  const [problem, setProblem] = useState("");
  const [isWaiting, setIsWaiting] = useState(false);
  const isOpen = useRef(true);
  useEffect(() => () => {
    isOpen.current = false;
  }, []);
  const change = (values) => {
    setProblem("");
    setChoice((current) => ({ ...current, ...values }));
  };
  const stepDay = (direction) => {
    const now = Date.now();
    const today = localTimeOf(now, DeviceInfo.utcOffset).day;
    const day = Math.max(today, choice.day + direction);
    change({ day });
  };
  // The background service answers later: its refusal is shown here, and an answer that comes once
  // this dialog is gone must not close the next one.
  const closeWhenAccepted = async (request, close) => {
    if (isWaiting) return;
    setIsWaiting(true);
    let refusal = "";
    try {
      await request();
    } catch (error) {
      refusal = error.message;
    }
    if (!isOpen.current) return;
    setIsWaiting(false);
    setProblem(refusal);
    if (!refusal) close();
  };
  const times = scheduleTimesOf(choice, DeviceInfo.utcOffset);
  const saveSchedule = () => closeWhenAccepted(() => downloadQueue().schedule(job.id, times), onSaved);
  const removeSchedule = () => closeWhenAccepted(() => downloadQueue().clearSchedule(job.id), onClose);
  const goBack = () => {
    onClose();
    return true;
  };
  const isoDate = isoDateOfDay(choice.day);
  const dayText = formatDate2(isoDate);
  const hoursText = windowText(times, DeviceInfo.utcOffset);
  const runsInBackground = serviceAvailable();
  const serviceNote = choice.repeatsNightly ? "downloads.schedule.noteNightly" : "downloads.schedule.noteService";
  const hours = awakeHours();
  const consoleNote = t(runsInBackground ? serviceNote : "downloads.schedule.noteApp", { hours });
  const needsBrowser = job.state === ScheduleStates.awaitingBrowser || hasLinkFromBrowser(job);
  const browserNote = needsBrowser ? t("downloads.schedule.noteBrowser") : "";
  const saveLabel = t(isWaiting ? "downloads.schedule.saving" : "downloads.schedule.save");
  return (
    <FocusScope trap autoFocus onBack={goBack} onAction={() => true}>
      <View style={COVER}>
        <View style={PANEL}>
          <Text style={TITLE}>{t("downloads.schedule.title")}</Text>
          <Text style={{ ...BODY, numberOfLines: 1, ellipsizeMode: "tail" }}>{job.title}</Text>
          <View style={{ flexDirection: "row", gap: 60 }}>
            <ValueStepper focusKey="schedule:day" label={t("downloads.schedule.day")} value={dayText} width={380} onStep={stepDay} />
            <TimeSteppers focusKey="schedule:start" label={t("downloads.schedule.start")} minute={choice.startMinute} onChange={(startMinute) => change({ startMinute })} />
            <TimeSteppers focusKey="schedule:stop" label={t("downloads.schedule.stop")} minute={choice.stopMinute} onChange={(stopMinute) => change({ stopMinute })} />
          </View>
          <View style={ROW}>
            <Button2 focusKey="schedule:once" icon={choice.repeatsNightly ? null : "check"} label={t("downloads.schedule.once")} onPress={() => change({ repeatsNightly: false })} />
            <Button2 focusKey="schedule:nightly" icon={choice.repeatsNightly ? "check" : null} label={t("downloads.schedule.nightly")} onPress={() => change({ repeatsNightly: true })} />
          </View>
          <Text style={{ ...BODY, color: colors.fg }}>{hoursText}</Text>
          <Text style={{ ...BODY, numberOfLines: 3 }}>{problem || consoleNote}</Text>
          {browserNote ? <Text style={{ ...BODY, numberOfLines: 2 }}>{browserNote}</Text> : null}
          <View style={ROW}>
            <Button2 variant="primary" autoFocus focusKey="schedule:save" label={saveLabel} onPress={saveSchedule} />
            {job.schedule ? <Button2 focusKey="schedule:remove" label={t("downloads.schedule.remove")} onPress={removeSchedule} /> : null}
            <Button2 variant="outline" focusKey="schedule:cancel" label={t("urlDialog.cancel")} onPress={onClose} />
          </View>
        </View>
      </View>
    </FocusScope>
  );
}
