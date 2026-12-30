// ../pub-game-store/native/downloads/labels.js
// reconstructed from the esbuild bundle in eboot.bin

import { t } from '../i18n/core.js';
import { COMPLETE } from '../state/download-queue.js';

  var LABELED = /* @__PURE__ */ new Set([
    "awaiting-browser",
    "queued",
    "resolving",
    "connecting",
    "downloading",
    "verifying",
    "pausing",
    "extracting",
    "finishing",
    "extracted",
    "paused",
    "failed",
    "file-downloaded",
    "downloaded",
    "installer-required",
    "installing",
    "installed",
    "streamed",
    "expired",
    "extraction-required",
    "removing"
  ]);
  var WAITING = ["resolving", "connecting", "verifying", "pausing", "finishing", "removing"];
  // A PKG handed to the console's own downloads is done here, but not installed yet.
  var shownState = (job2) => job2.state === "extracting" && job2.phase === "finishing" ? "finishing" : job2.state === "installed" && job2.streamed ? job2.proxy?.expired ? "expired" : "streamed" : job2.state;
  var hasStateLabel = (state) => LABELED.has(state);
  var stateLabel = (state) => t(`downloadState.${state}`);
  var clearAction = (state) => COMPLETE.includes(state) ? "remove" : "cancel";
  // The service that fetched the file, once one did: a converted catalog download keeps the source
  // it was offered as, so the screens have to say where it is really coming from. A multi-part set
  // converts part by part (download-queue.js), so the part in flight answers first.
  var clientOf = (job2) => {
    const source = job2?.parts ? job2.parts[job2.partIndex] : job2;
    if (source?.viaTorbox) return "TorBox";
    return "";
  };
  // What is left of a source's wait (state/retry-policy.js), or "". The queue may run in the background
  // service, which need not know the app's language, so the screens word it themselves.
  var waitNote = (job2, t2 = t, now = Date.now()) => job2?.state === "queued" && job2.retryAt ? t2("downloads.sourceWait", { count: Math.max(1, Math.ceil((job2.retryAt - now) / 6e4)) }) : "";

  // A service (TorBox) still getting the file on its servers, only while the download waits for it: one
  // saved by an app that was closed meanwhile is over.
  var preparingOf = (job2) => job2?.preparing && ["resolving", "connecting"].includes(job2.state) ? job2.preparing : null;
  var preparingLabel = (preparing, t2 = t) => `${t2("add.waitTitle", { service: preparing.service })} \xB7 ${Math.round(preparing.progress * 100)}%`;

export { preparingLabel, preparingOf, WAITING, clearAction, clientOf, hasStateLabel, shownState, stateLabel, waitNote };
