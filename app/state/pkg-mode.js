import { savedChoice } from './saved-choice.js';

  // Where a PKG downloads: in the background through the PS5's own Downloads, where it keeps going
  // once Overdrive is closed and the console is free for anything else, or in Overdrive as before,
  // with its pause, resume and install at the end. "ask" puts the question before each download; a
  // choice remembered there, or made in Settings, answers it from then on. Kept in settings.json.
  var MODES = ["ask", "overdrive", "console"];
  var choice = savedChoice("pkgMode", MODES);
  var pkgMode = choice.get;
  var setPkgMode = choice.set;
  var usePkgMode = choice.use;

export { MODES, pkgMode, setPkgMode, usePkgMode };
