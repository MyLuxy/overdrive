import { webURL } from './download-sources.js';

const TORBOX = ['tb-cdn.io', 'tb-cdn.st', 'tb-cdn.cx', 'tb-cdn.earth', 'torbox.app'];
const DEBRID = [...TORBOX, 'real-debrid.com', 'premiumize.me'];

/** The PS5 background service shares the console with the running game, so it keeps few connections. */
const BACKGROUND_CONNECTIONS = 4;
/** One download runs at a time, so a far-away debrid CDN may use the service's whole eight-handle pool. */
const BACKGROUND_DEBRID_CONNECTIONS = 8;
/** A new download's range size; a resumed one keeps the size its checkpoint was written with. */
const RANGE_BYTES = 4 * 1024 * 1024;
/** TorBox's CDN answers HTTP 429 with a five-minute Retry-After after about 550 to 780 requests, so it gets few large ranges. */
const TORBOX_RANGE_BYTES = 128 * 1024 * 1024;

function onDomain(options, domains) {
  try {
    const { host } = webURL(options.url);
    return domains.some(domain => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function downloadConnections(options, viaTorbox = false) {
  return viaTorbox || onDomain(options, TORBOX) ? 16 : 64;
}

function backgroundConnections(options, viaDebrid = false) {
  return viaDebrid || onDomain(options, DEBRID) ? BACKGROUND_DEBRID_CONNECTIONS : BACKGROUND_CONNECTIONS;
}

function freshRangeBytes(options, viaTorbox = false) {
  return viaTorbox || onDomain(options, TORBOX) ? TORBOX_RANGE_BYTES : RANGE_BYTES;
}

export { backgroundConnections, downloadConnections, freshRangeBytes };
