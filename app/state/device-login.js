// Linking the TorBox account with the phone instead of typing its key with the controller: the console
// asks the service for a short code, shows it with a QR code of the service's own approval page, and
// waits while the player signs in on the phone and approves Overdrive. The service then hands the
// console a token, saved like a typed key (download-services.js). TorBox calls
// this its "device flow".
//
// TorBox:      GET  /v1/api/user/auth/device/start?app=Overdrive -> device_code, code, interval,
//                   expires_in, verification_url(_complete), friendly_verification_url
//              POST /v1/api/user/auth/device/token {"device_code"} -> DEVICE_CODE_NOT_USED until
//                   approved, then the token (answers checked against the live API, 2026-10-25)

  var TORBOX = "https://api.torbox.app/v1/api/user/auth/device";
  var APP = "Overdrive";

  class Expired extends Error {}

  async function json(response) {
    const text = await response.text();
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  }

  // "https://tor.box/link" reads better on a TV without its scheme.
  var bare = (url) => String(url || "").replace(/^https?:\/\//, "").replace(/\/$/, "");

  function createDeviceLogin({ http, service, now = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    if (service !== "torbox") throw new Error(`${service} has no phone login.`);
    const request = (url, options = {}) => http.request(url, { maxBytes: 64 * 1024, ...options });

    /** Asks for a code: { code, qr, page, expiresAt, interval, device }. */
    async function start({ signal } = {}) {
      const response = await request(`${TORBOX}/start?app=${APP}`, { signal });
      const body = await json(response);
      const data = body?.data;
      if (!body?.success || !data?.device_code || !data.code) throw new Error(body?.detail || `TorBox answered HTTP ${response.status}.`);
      return {
        code: String(data.code),
        qr: data.verification_url_complete || data.verification_url,
        page: bare(data.friendly_verification_url || data.verification_url),
        expiresAt: now() + (Number(data.expires_in) || 600) * 1e3,
        interval: Math.max(2, Number(data.interval) || 5) * 1e3,
        device: data.device_code
      };
    }

    // One look: null while the player has not approved yet, the credentials once they have.
    async function check(session, { signal } = {}) {
      const response = await request(`${TORBOX}/token`, {
        method: "POST", signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device_code: session.device })
      });
      const body = await json(response);
      if (body?.success) {
        const data = body.data;
        // The field is not documented: the usual names first, then any value shaped like a TorBox
        // key (a UUID), so a renamed field still links the account.
        const named = typeof data === "string" ? data : data?.access_token ?? data?.token ?? data?.api_key ?? data?.apikey;
        const token = named ?? Object.values(data || {}).find((value) => typeof value === "string" && /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(value));
        if (!named) console.log(`[device-login] torbox: approved, fields ${Object.keys(data || {}).join(", ")}`);
        if (typeof token !== "string" || !token) throw new Error("TorBox approved the console but sent no key.");
        return { torbox: token.trim() };
      }
      const error = String(body?.error || "");
      if (error === "ITEM_NOT_FOUND" || /EXPIRED/i.test(error)) throw new Expired(body?.detail || "The code expired.");
      if (error && error !== "DEVICE_CODE_NOT_USED") console.log(`[device-login] torbox: ${error} ${String(body?.detail || "").slice(0, 120)}`);
      return null;
    }

    /** Waits until the player approves; throws Expired when the code runs out first. */
    async function approved(session, { signal } = {}) {
      for (;;) {
        if (signal?.aborted) throw new Error("Cancelled.");
        if (now() >= session.expiresAt) throw new Expired("The code expired.");
        await wait(session.interval);
        if (signal?.aborted) throw new Error("Cancelled.");
        let result = null;
        try {
          result = await check(session, { signal });
        } catch (error) {
          if (error instanceof Expired) throw error;
          // A network hiccup is not a refusal: the next look may well get through.
          console.log(`[device-login] ${service}: ${error.message}`);
        }
        if (result) return result;
      }
    }

    return { start, approved, check };
  }

  // An email shown on a TV that may be streamed: enough of it to recognise, not to copy.
  var masked = (name) => String(name || "").replace(/^([^@]{0,2})[^@]*(@.*)$/, "$1***$2");

  // Who the key belongs to, for the setup to say so; null when the service does not answer.
  async function accountOf({ http, service, key, signal }) {
    try {
      const response = await http.request("https://api.torbox.app/v1/api/user/me?settings=false", { signal, maxBytes: 256 * 1024, headers: { Authorization: `Bearer ${key}` } });
      const data = (await json(response))?.data;
      if (response.status >= 400 || !data) return null;
      const plans = ["Free", "Essential", "Pro", "Standard"];
      return { name: masked(data.email || data.username), plan: plans[Number(data.plan)] ?? "", until: String(data.premium_expires_at || "").slice(0, 10) };
    } catch {
    }
    return null;
  }

export { Expired, accountOf, createDeviceLogin };
