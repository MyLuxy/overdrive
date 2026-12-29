import { savedChoice } from './saved-choice.js';
import { AwakeHourChoices } from './download-schedule.constants.js';

// How long before a later night's start the console is held out of rest mode (Settings). The app and
// the background service both read it.
const choice = savedChoice("awakeHours", AwakeHourChoices);

export const awakeHours = choice.get;
export const setAwakeHours = choice.set;
export const useAwakeHours = choice.use;
