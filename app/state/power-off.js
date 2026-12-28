import { savedChoice } from './saved-choice.js';

  // "Turn off the PS5 when downloads finish" (issue #184). For one time: the background service puts it
  // back to "off" as it turns the console off (remote/service/power-off.js), so a download made weeks
  // later never turns off a console in use.
  var choice = savedChoice("powerOff", ["off", "on"]);
  var powersOff = () => choice.get() === "on";
  var setPowerOff = (on) => choice.set(on ? "on" : "off");
  var usePowerOff = () => choice.use() === "on";

export { powersOff, setPowerOff, usePowerOff };
