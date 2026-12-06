import { COMPLETE } from '../state/download-queue.js';

/** A download finishing while its page is open is news; one already finished when the page opens or its release is picked is not. */
function finishedNow(previous, current) {
  return previous.job !== void 0 && previous.job === current.job && !COMPLETE.includes(previous.status) && COMPLETE.includes(current.status);
}

export { finishedNow };
