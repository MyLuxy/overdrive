import { savedChoice } from './saved-choice.js';

  // The most connections a download opens (issue #180), beside the speed limit in Settings. A source that
  // allows fewer keeps its own number (download-connections.js, and the engine's caps). Read when a
  // download starts or resumes: one already running keeps the connections it has.
  var CONNECTIONS = [64, 32, 16, 8];
  var choice = savedChoice("connections", CONNECTIONS);
  var connectionLimit = choice.get;
  var setConnectionLimit = choice.set;
  var useConnectionLimit = choice.use;

export { CONNECTIONS, connectionLimit, setConnectionLimit, useConnectionLimit };
