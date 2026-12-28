import { savedChoice } from './saved-choice.js';
import { titleDir } from './state-dir.js';
import { FileSystem, WebBrowser } from '@ps5-react/core';

  // Which browser a source's check opens in: a page inside Overdrive (the console's WebKit drawn by
  // the app), which is the default since 1.2.0, or the PS5's own, with the capture that reads the link
  // out of it. The engine of the first one can only load while Overdrive starts, so choosing the PS5's
  // leaves a file the start can read (native/ps5/web_browser.cpp), and it counts from the next opening.
  // Whenever that engine is not up, the PS5's browser is used.
  var MODES = ["builtin", "console"];
  var choice = savedChoice("browser", MODES);
  var browserMode = choice.get;
  var useBrowserMode = choice.use;
  var folder = () => `${titleDir()}/browser`;
  var consoleMark = () => `${folder()}/console`;
  function mark(mode) {
    try {
      if (mode === "console") {
        FileSystem.mkdir(folder(), { recursive: true });
        FileSystem.writeFile(consoleMark(), "1", { sync: true });
      } else for (const name of ["console", "failed", "starting"])
        if (FileSystem.exists(`${folder()}/${name}`)) FileSystem.remove(`${folder()}/${name}`);
    } catch (error) {
      console.log(`[browser] choice not left for the next start: ${error.message}`);
    }
  }
  // The file follows the setting when one of the two was lost. An engine that failed stays off: only
  // the player's choice clears that.
  try {
    if (browserMode() === "console" && !FileSystem.exists(consoleMark())) mark("console");
    else if (browserMode() === "builtin" && FileSystem.exists(consoleMark())) FileSystem.remove(consoleMark());
  } catch (error) {
    console.log(`[browser] choice not checked: ${error.message}`);
  }
  /** Saves the choice; choosing the built-in one again also gives an engine that failed another try. */
  function setBrowserMode(mode) {
    if (!MODES.includes(mode)) return;
    choice.set(mode);
    mark(mode);
  }
  function engineState() {
    try {
      return WebBrowser.status();
    } catch (error) {
      return { state: "failed", detail: error.message };
    }
  }
  /** Whether a check opens inside Overdrive now. */
  function builtInBrowser() {
    if (browserMode() !== "builtin") return false;
    const { state, detail } = engineState();
    if (state !== "ready") console.log(`[browser] the PS5's browser opens: the built-in one is ${state}${detail ? ` (${detail})` : ""}`);
    return state === "ready";
  }
  /** "ready", "restart" (it starts with the next opening) or "failed" with the step that stopped it. */
  function builtInState() {
    const { state, detail } = engineState();
    if (state === "ready") return { state };
    if (state === "off") return { state: "restart" };
    return { state: "failed", detail: detail || state };
  }

export { MODES, browserMode, builtInBrowser, builtInState, setBrowserMode, useBrowserMode };
