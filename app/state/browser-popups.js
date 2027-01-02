import { LINK_PREFIX, hostFamily, knownFileHost, matchingLink } from './browser-links.js';
import { webURL } from './download-sources.js';

  // What to do with a window the verification page wants to open. Nearly all of them are ads, and none
  // opens by itself: the game's file is taken, a page of the same site or of a host Overdrive knows is
  // asked about, and the rest only counts as blocked (as Pegasus DL+ does).
  function pageHost(url) {
    try {
      return webURL(url).host.toLowerCase();
    } catch {
      return "";
    }
  }
  var site = (host) => host.split(".").slice(-2).join(".");
  function popupAction(url, page, anchor) {
    const host = pageHost(url);
    if (!host || !url.startsWith(LINK_PREFIX)) return "block";
    if (matchingLink(url, anchor) || /^https:\/\/(?:vikingfile\.com|vik1ngfile\.site|vik1ngf1le\.online)\/d\//i.test(url)) return "capture";
    const from = pageHost(page);
    if (from && (site(host) === site(from) || hostFamily(host) && hostFamily(host) === hostFamily(from))) return "ask";
    return knownFileHost(host) ? "ask" : "block";
  }

  // Buzzheavier's page opens ads by itself, so there the page and its frames load only the site and the
  // human checks it may show. Every other host's page is
  // left as it was: its checks were confirmed on the console that way.
  var CHECKS = ["challenges.cloudflare.com", "google.com", "gstatic.com", "recaptcha.net", "hcaptcha.com"];
  var STAYS = [["buzzheavier.com"]];
  function stayOn(page) {
    const host = pageHost(page);
    const own = STAYS.find((domains) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`)));
    return own ? [...own, ...CHECKS] : [];
  }

  // DataNodes' Continue button does nothing until the ad's window has opened (110 presses, 2026-12-30).
  function holdsWindows(page) {
    return /(?:^|\.)datanodes\.(?:to|co)$/.test(pageHost(page));
  }

  // VikingFile's human check (Cap) computes with WebAssembly, which the console's engine does not have.
  // Its pages move to vik1ngf1le.online by themselves (2026-12-31).
  function needsWebAssembly(page) {
    return /(?:^|\.)(?:vikingfile\.com|vik1ngfile\.site|vik1ngf1le\.online)$/.test(pageHost(page));
  }

  // The one line under the page's title. That a link is being checked always shows, whatever else goes on.
  function barText({ checking, failed, working }) {
    return checking ? 'capture.validating' : failed ? 'browser.failed' : working ? 'browser.working' : 'browser.help';
  }

export { barText, holdsWindows, needsWebAssembly, pageHost, popupAction, stayOn };
