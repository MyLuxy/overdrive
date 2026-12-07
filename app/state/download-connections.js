import { webURL } from './download-sources.js';

const TORBOX = ['tb-cdn.io', 'tb-cdn.st', 'tb-cdn.cx', 'tb-cdn.earth', 'torbox.app'];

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

// 1.1.5 keeps the foreground provider policy while the service runs in the background.
function backgroundConnections(options, viaTorbox = false) {
  return downloadConnections(options, viaTorbox);
}

function freshRangeBytes(options, viaTorbox = false) {
  return viaTorbox || onDomain(options, TORBOX) ? TORBOX_RANGE_BYTES : RANGE_BYTES;
}

export { backgroundConnections, downloadConnections, freshRangeBytes };
