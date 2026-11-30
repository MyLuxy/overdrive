// Where Overdrive keeps what has to outlive the app: the settings, the wishlist, the catalog's
// copy, the update marker and the download queue.
//
// /download0, which FileSystem.dataDir names, is the title's sandbox. The console creates it for
// the run and throws it away when the app closes: app.log shows `data=/mnt/sandbox/<title>/download0`,
// and that folder is empty again once Overdrive is gone. A settings.json written there is written
// successfully and then lost, which is why the TorBox key had to be entered again after every
// restart, with an empty key reaching the API as AUTH_ERROR.
//
// The title's folder on the console's disk is durable and already holds the queue and the image
// cache; the runtime itself falls back to it when /download0 is not writable
// (native/ps5/filesystem_access.cpp). The desktop preview has no console disk, so it keeps the
// sandbox path it used before.
import { FileSystem, Platform } from '@ps5-react/core';

  var TITLE = "PPSA99058";

  /** "/data/ps5-react/PPSA99058" on the console; the app's data folder in the preview. */
  function titleDir(platform = Platform.OS, dataDir = FileSystem.dataDir) {
    return platform === "ps5" ? `/data/ps5-react/${TITLE}` : dataDir;
  }

  /** The folder for the saved lists and the state that used to sit in the sandbox. */
  function stateDir(platform, dataDir) {
    return `${titleDir(platform, dataDir)}/overdrive`;
  }

export { titleDir, stateDir };
