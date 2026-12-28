import { savedChoice } from './saved-choice.js';

  // Whether a game downloads through a debrid service linked on this console: "ask" puts the question
  // before each download, "off" takes the source itself, and a service's name takes that service
  // wherever it supports the source.
  var DEBRID_MODES = ["ask", "off", "torbox"];
  var choice = savedChoice("debridMode", DEBRID_MODES);
  var debridMode = choice.get;
  var setDebridMode = choice.set;
  var useDebridMode = choice.use;

export { DEBRID_MODES, debridMode, setDebridMode, useDebridMode };
