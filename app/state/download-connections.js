import { webURL } from './download-sources.js';

const TORBOX = ['tb-cdn.io', 'tb-cdn.st', 'tb-cdn.cx', 'tb-cdn.earth', 'torbox.app'];
const DEBRID = [...TORBOX, 'real-debrid.com', 'premiumize.me'];

/** The PS5 background service shares the console with the running game, so it keeps few connections. */
const BACKGROUND_CONNECTIONS = 4;
/** One download runs at a time, so a far-away debrid CDN may use the service's whole eight-handle pool. */
const BACKGROUND_DEBRID_CONNECTIONS = 8;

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

export { backgroundConnections, downloadConnections };
