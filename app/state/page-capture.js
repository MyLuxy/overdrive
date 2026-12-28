import { captureAnchor, matchingLink } from './browser-links.js';
import { VIKING_PAGE_PREFIX, VIKING_PREFIX, matchingVikingURL } from './viking-capture.js';

  // The capture of a verification done in the browser inside Overdrive. It takes the same requests as
  // BrowserCapture (the console browser's memory, read by a payload) and answers the same way, so the
  // queue checks both kinds of link alike; only where the link comes from differs: here the app hands
  // over the addresses its own page went through.
  var KEPT = 24;
  function wanted({ prefix, suffix, rejected = [] }) {
    const name = suffix.slice(1);
    return (url) => {
      if (rejected.includes(url)) return false;
      if (prefix === VIKING_PREFIX) return matchingVikingURL(url, name);
      if (prefix === VIKING_PAGE_PREFIX) return /^https:\/\/(?:vikingfile\.com|vik1ngfile\.site|vik1ngf1le\.online)\/f\/[a-z0-9]{10}$/i.test(url);
      return matchingLink(url, captureAnchor(name));
    };
  }
  function createPageCapture() {
    // What arrived before the queue asked for it: the page is up while the file's metadata is still read.
    let offered = [];
    let waiting = null;
    const look = () => {
      const url = waiting && offered.find(waiting.wanted);
      if (url) waiting.finish(url);
    };
    return {
      capture(options) {
        waiting?.cancel();
        let settle, refuse;
        const done = new Promise((resolve, reject) => {
          settle = resolve;
          refuse = reject;
        });
        done.catch(() => {});
        const end = (act) => {
          if (waiting !== entry) return;
          clearTimeout(timer);
          waiting = null;
          act();
        };
        const timer = setTimeout(() => entry.fail("The verification ran out of time. Reopen the page and retry."), options.timeoutSeconds * 1e3);
        const entry = {
          wanted: wanted(options),
          finish: (url) => end(() => settle({ url })),
          fail: (message) => end(() => refuse(new Error(message))),
          cancel: () => entry.fail("Cancelled")
        };
        waiting = entry;
        look();
        return {
          done,
          cancel: entry.cancel,
          subscribe(listener) {
            listener({ state: "capturing" });
            return () => {};
          }
        };
      },
      /** Addresses the page went through, the likeliest first. */
      offer(links) {
        if (!Array.isArray(links)) return;
        const fresh = links.filter((url) => typeof url === "string" && url.length <= 8192 && url.startsWith("https://")).slice(0, 16);
        offered = [...fresh, ...offered.filter((url) => !fresh.includes(url))].slice(0, KEPT);
        look();
      }
    };
  }

export { createPageCapture };
