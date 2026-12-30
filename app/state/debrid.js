// What the screens and the background service ask about the debrid services: which are linked here,
// and whether one can fetch a release.
import { Http } from '@ps5-react/core';
import { DEBRID, createDebridHosts, debridURL, leastBytes } from './debrid-hosts.js';
import { debridMode } from './debrid-mode.js';
import { services } from './download-services.js';

  var WAIT = 5e3;
  var hosts = createDebridHosts({ http: Http });
  var linkedDebrid = (saved = services()) => DEBRID.filter((service) => saved[service]);
  /** The saved mode, or "ask" when it names a service that is no longer linked. */
  var activeMode = (mode = debridMode(), saved = services()) => mode === "ask" || mode === "off" || saved[mode] ? mode : "ask";

  /**
   * The linked service that can fetch this very release, or "" when there is none, it is turned off,
   * it does not take the release's host or size, or its list cannot be read in a few seconds: the
   * download is then the normal one, with nothing asked or said.
   */
  async function debridFor(release) {
    const [service] = linkedDebrid();
    const url = debridURL(release);
    if (!service || !url || activeMode() === "off") return "";
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), WAIT);
    });
    try {
      const answer = await Promise.race([hosts.check(service, url, leastBytes(release)), late]);
      return answer?.state === "yes" ? service : "";
    } catch {
      return "";
    } finally {
      clearTimeout(timer);
    }
  }

export { activeMode, debridFor, linkedDebrid };
