// What a source's temporary refusals mean, for the sources configured here. A source without an entry,
// or a status its entry leaves out, gets no decision (null): the resolver, the queue and the engine then
// go on with the rules they already have.
//
// `wait`: the block is on this client, so no link gets past it; the source is left alone for as long as it
// asked, or `fallback` seconds when it did not say. `relink`: the block is on the link, so a new one helps.
const POLICIES = {
  // Its gateways answer every range 429 with Retry-After 600 after 2-3 GB, and came back 584 to 661 s later
  // whichever link was used (service.log, 2026-12). Their 503 with Retry-After 60 holds the link alone.
  filekeeper: {
    statuses: {
      429: { action: 'wait', fallback: 600 },
      503: { action: 'relink' },
    },
    // Waits in a row that may bring less than `progressBytes` before the download fails.
    maxWaits: 6,
    progressBytes: 32 * 1024 * 1024,
  },
  // One download start every two minutes for each connection; its answer names the seconds left.
  rootz: {
    statuses: { 429: { action: 'wait', fallback: 120 } },
    maxWaits: 6,
    progressBytes: 32 * 1024 * 1024,
  },
};

/** The longest wait sat out in place; a longer one leaves the queue's turn to other downloads. */
const SHORT_WAIT = 60;
const LONGEST_WAIT = 3600;
/** Added to a long wait: asking again right on the second may be refused once more. */
const MARGIN = 5;

const policyFor = (kind) => Object.hasOwn(POLICIES, kind) ? POLICIES[kind] : null;

/** `waits`: how many waits in a row have brought nothing so far. */
function decideRetry(policy, { status, retryAfter = 0, waits = 0 }) {
  const rule = policy?.statuses[status];
  if (!rule) return null;
  if (rule.action !== 'wait') return { action: rule.action, seconds: 0 };
  const asked = retryAfter > 0 ? retryAfter : rule.fallback;
  const seconds = asked > SHORT_WAIT ? Math.min(LONGEST_WAIT, asked) + MARGIN : asked;
  return { action: waits >= policy.maxWaits ? 'fail' : 'wait', seconds };
}

/** The source has to be left alone for `seconds`: the queue holds the download and resumes it by itself. */
class SourceCooldown extends Error {
  constructor({ status, seconds, kind }) {
    super(`Provider HTTP ${status}: its server is busy. Try again in a few minutes.`);
    this.name = 'SourceCooldown';
    this.status = status;
    this.seconds = seconds;
    this.kind = kind;
  }
}

export { LONGEST_WAIT, MARGIN, SHORT_WAIT, SourceCooldown, decideRetry, policyFor };
