// VikingFile account (issue #224): a premium account gets its file straight from the page, with no
// check. The site's sign-in has a human check, so the player signs in on VikingFile's own page in the
// browser inside Overdrive (viking-sign-in.js), and Overdrive asks for the file with that session. The
// method, and the signs a page gives of a session, are Orbit Store 1.9.7's (viking_session.c, GPL-3.0).
//
// The session's cookies are saved in settings.json, where the background service reads them too: the
// engine forgets them when it closes. They are never logged, and go to VikingFile alone, over HTTPS.
//
// VikingFile drops a session nobody uses: alive after 21 minutes, gone after 40, and still alive after 50
// with a request every 10 (measured 2027-01-01, without signing in). So
// the background service asks for the home page now and then (keepAlive), and the hash the player typed is
// saved too: once the session is gone, the sign-in page comes back with it filled in. A download that
// finds the session gone says so with a notice, once, since it then shows the check the player thought
// they had left behind.
//
// Where the engine keeps them to itself, the session only lives in its pages (`here`) until Overdrive
// closes: a premium account's page then gives its file as soon as it opens. Whatever does not
// work out here returns null, and the source goes on exactly as without an account: a page that
// still asks for its check gets it in the browser.

import { useEffect, useState } from "react";
import { sourceKind, webURL } from "./download-sources.js";
import { publicHost } from "./viking-capture.js";
import { loadList, saveList } from "./saved.js";
import { t } from "../i18n/core.js";
import { Http, Notifications } from "@ps5-react/core";

  var SETTINGS = "settings.json";
  var FIELD = "vikingSession";
  var HASH = "vikingHash";
  // What 1.2.0 and 1.2.1 saved: the console user whose PS5 browser had the session.
  var OLD_FIELD = "vikingUser";
  var ORIGIN = "https://vikingfile.com";
  var VIKING_LOGIN = `${ORIGIN}/login`;
  var PAGE_HOSTS = ["vikingfile.com", "www.vikingfile.com", "vik1ngfile.site", "vik1ngf1le.online"];
  // One request header value is at most 2048 bytes (docs/NETWORKING.md).
  var MAX_COOKIE = 2000;
  var REDIRECTS = [301, 302, 303, 307, 308];

  var attribute = (tag, key) => new RegExp(`\\s${key}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
  /** "in", "out" or "unknown", from any of the site's pages: its hidden account field and its links. */
  function vikingPageState(html) {
    const users = (html.match(/<input\s[^>]*>/gi) || []).filter((tag) =>
      attribute(tag, "id") === "user" && attribute(tag, "name") === "user" && /^hidden$/i.test(attribute(tag, "type") || ""));
    const links = (html.match(/<a\s[^>]*>/gi) || []).map((tag) => (attribute(tag, "href") || "").replace(ORIGIN, ""));
    if (users.length !== 1) return "unknown";
    const hash = attribute(users[0], "value");
    if (hash === "" && links.includes("/login")) return "out";
    return /^[\w-]{8,256}$/.test(hash || "") && !links.includes("/login") ? "in" : "unknown";
  }
  /** The Cookie header of a request, by each cookie's own domain and path; "" when none applies. */
  function cookieHeader(cookies, url) {
    const { host, path } = webURL(url);
    if (!url.startsWith("https://")) return "";
    const target = path.split(/[?#]/)[0];
    const sent = cookies.filter((cookie) => {
      const domain = cookie.domain.replace(/^\./, "");
      const at = cookie.path;
      return (host === domain || cookie.domain.startsWith(".") && host.endsWith(`.${domain}`))
        && (target === at || target.startsWith(at) && (at.endsWith("/") || target[at.length] === "/"));
    });
    // The session goes first: it is the one that must fit.
    sent.sort((a, b) => (b.name === "PHPSESSID") - (a.name === "PHPSESSID"));
    let header = "";
    for (const { name, value } of sent) {
      const next = `${header}${header ? "; " : ""}${name}=${value}`;
      if (next.length <= MAX_COOKIE) header = next;
    }
    return header;
  }
  // Where the page may send for the file: VikingFile's own links and servers, or storage it is known to
  // rent; anywhere else could be an advertisement. Its own link may then lead to any public server.
  var KNOWN_SERVERS = /\.(?:vikingfile\.com|vik1ngfile\.site|vik1ngf1le\.online|io\.cloud\.ovh\.net|r2\.cloudflarestorage\.com)$/;
  function fileHost(url, fromPage) {
    if (!url.startsWith("https://")) return false;
    const { host, origin, path } = webURL(url);
    if (origin.toLowerCase() !== `https://${host}`) return false;
    if (PAGE_HOSTS.includes(host)) return /^\/d\/[^/?#]/.test(path);
    return fromPage ? KNOWN_SERVERS.test(host) : publicHost(host);
  }
  function fileLink(html) {
    const text = html.replace(/\\\//g, "/").replace(/&amp;/g, "&");
    return /https:\/\/(?:vikingfile\.com|vik1ngfile\.site|vik1ngf1le\.online)\/d\/[a-z0-9]{10}\/[^\s"'<>\\]+/i.exec(text)?.[0] || "";
  }

  var REST = 10 * 60e3;
  // A page that wants its human check: Cloudflare's until 2026-12-30, Cap since.
  var CHECK = /cf-turnstile|cap-widget|captcha-download|\/cdn-cgi\/challenge-platform\//i;
  const absolute = (location, from) => location.startsWith("//") ? `https:${location}` : location.startsWith("/") ? webURL(from).origin + location : location;
  /** The id of a file's page on any of the site's addresses, or "". */
  function filePage(url) {
    if (!url.startsWith("https://")) return "";
    const { host, path } = webURL(url);
    return PAGE_HOSTS.includes(host) && /^\/f\/([a-z0-9]{10})\/?(?:[?#]|$)/i.exec(path)?.[1] || "";
  }

  function createVikingAccount({ http, now = Date.now, read = () => loadList(SETTINGS, "settings"), write = (settings) => saveList(SETTINGS, "settings", settings), notice = () => {}, log = (message) => console.log(message) }) {
    var valid = (cookies) => (Array.isArray(cookies) ? cookies : []).filter((cookie) => cookie && ["name", "value", "domain", "path"].every((key) => typeof cookie[key] === "string") && cookie.name && cookie.domain);
    // The account's only credential, a code without spaces.
    var validHash = (value) => typeof value === "string" && /^\S{8,256}$/.test(value) ? value : "";
    var session = valid(read()?.[FIELD]);
    var hash = validHash(read()?.[HASH]);
    // Signed in inside the engine only, whose cookies could not be read.
    var here = false;
    // "in", "out" or "unknown", as the site last answered; "" before it was asked.
    var state = "";
    // An account whose page still asks for the check has no direct downloads: it is left alone for a
    // while, so that every VikingFile download does not wait for the same answer.
    var restUntil = 0;
    // The player has been told that this session is over.
    var told = false;
    var listeners = /* @__PURE__ */ new Set();

    const snapshot = () => {
      const linked = session.length > 0 || here || hash !== "";
      return { linked, here, state, hash, expired: linked && !here && (!session.length || state === "out") };
    };
    function notify() {
      const value = snapshot();
      for (const listener of listeners) listener(value);
    }
    function set(next) {
      if (next === state) return;
      state = next;
      notify();
    }
    function subscribe(listener) {
      listeners.add(listener);
      listener(snapshot());
      return () => listeners.delete(listener);
    }
    const enabled = () => session.length > 0;
    function use(next, nextHash, inPages = false) {
      session = next;
      hash = nextHash;
      here = inPages;
      restUntil = 0;
      told = false;
      state = inPages ? "in" : "";
      notify();
    }
    function reload() {
      const saved = read();
      const next = valid(saved?.[FIELD]), nextHash = validHash(saved?.[HASH]);
      if (nextHash !== hash || JSON.stringify(next) !== JSON.stringify(session)) use(next, nextHash);
    }
    function save(next, nextHash) {
      const { [FIELD]: _last, [OLD_FIELD]: _old, [HASH]: _hash, ...rest } = read() ?? {};
      write({ ...rest, ...next.length ? { [FIELD]: next } : {}, ...nextHash ? { [HASH]: nextHash } : {} });
    }
    /**
     * Uses the session the player just opened: its cookies, or none when only the engine's pages have it.
     * `typed` is the hash that opened it, when it was typed.
     */
    function signIn(cookies = [], typed = "") {
      const next = valid(cookies), nextHash = validHash(typed) || hash;
      save(next, nextHash);
      use(next, nextHash, !next.length);
    }
    /** Forgets the session and the hash here; the site keeps the session until it expires. */
    function unlink() {
      save([], "");
      use([], "");
    }
    const get = (url, jar, options) => {
      const cookie = jar ? cookieHeader(jar, url) : "";
      return http.request(url, { ...options, method: "GET", headers: { ...options.headers, ...cookie ? { Cookie: cookie } : {} }, followRedirects: false });
    };
    // What the site says of a session: "in", "out" or "unknown".
    async function ask(jar, signal) {
      const response = await get(`${ORIGIN}/`, jar, { signal, maxBytes: 1024 * 1024 });
      const answer = response.status === 200 ? vikingPageState(await response.text()) : "unknown";
      if (answer === "unknown") log(`[viking] the site did not say whether the account is signed in: HTTP ${response.status}`);
      // Another sign-in may have replaced it meanwhile.
      if (jar === session) set(answer);
      return answer;
    }
    /** Asks the site whether the saved session is still signed in. */
    async function check(signal) {
      if (!session.length) return state;
      try {
        await ask(session, signal);
      } catch (error) {
        log(`[viking] sign-in check failed: ${error.name || "Error"}`);
        set("unknown");
      }
      return state;
    }
    /** Uses the session so that the site keeps it; one that is over is not asked about again. */
    async function keepAlive() {
      if (state !== "out") await check();
    }
    // One byte of the file, following the redirects by hand: the cookies go only where they belong.
    async function probe(url, jar, signal) {
      for (let hop = 0; hop <= 5; hop++) {
        if (!fileHost(url, hop === 0)) return { reason: `unexpected host ${webURL(url).host}` };
        const response = await get(url, jar, { signal, maxBytes: 8192, headers: { Range: "bytes=0-0" } });
        const location = response.headers?.location;
        if (REDIRECTS.includes(response.status) && location) {
          url = absolute(location, url);
          continue;
        }
        const bytes = Number(/^bytes 0-0\/(\d+)$/i.exec(response.headers?.["content-range"] || "")?.[1]);
        if (response.status !== 206 || !Number.isSafeInteger(bytes) || bytes <= 0 || /html|json|xml|text\//i.test(response.headers?.["content-type"] || ""))
          return { reason: `HTTP ${response.status} from ${webURL(url).host}` };
        return { url, bytes };
      }
      return { reason: "too many redirects" };
    }
    async function direct(id, signal) {
      const jar = session;
      const answer = await ask(jar, signal);
      if (answer !== "in") {
        if (answer === "out" && jar === session && !told) {
          told = true;
          notice();
        }
        return { reason: "not signed in" };
      }
      let target = `${ORIGIN}/f/${id}`, page;
      // Without an account the page moves to vik1ngf1le.online (2026-12-31), where the session does not go.
      for (let hop = 0; hop < 3 && filePage(target); hop++) {
        const from = target;
        page = await get(from, jar, { signal, maxBytes: 1024 * 1024 });
        target = "";
        if (REDIRECTS.includes(page.status)) target = absolute(page.headers?.location || "", from);
        else if (page.status === 200) {
          const html = await page.text();
          if (CHECK.test(html)) {
            restUntil = now() + REST;
            return { reason: `the page on ${webURL(from).host} asks for its check` };
          }
          target = fileLink(html);
        }
        if (!target) return { reason: `no file link on the page on ${webURL(from).host}, HTTP ${page.status}` };
      }
      const file = await probe(target, jar, signal);
      if (!file.url) return file;
      // The link normally carries its own token. One that also wants the session is marked, and the
      // queue adds the cookies to each transfer instead of keeping them.
      if (cookieHeader(jar, file.url)) {
        const alone = await probe(file.url, null, signal).catch(() => ({}));
        if (alone.url !== file.url) file.session = true;
      }
      return file;
    }
    /** The transfer of a VikingFile page's file, or null when the account cannot get it directly. */
    async function resolve(release, signal) {
      if (!session.length || now() < restUntil) return null;
      const id = filePage(release.browserUrl || release.url || "");
      if (!id) return null;
      try {
        const { url, bytes, session: wanted, reason } = await direct(id, signal);
        if (!url) {
          log(`[viking] no direct download with the account: ${reason}`);
          return null;
        }
        log(`[viking] direct download with the account from ${webURL(url).host}${wanted ? ", with its session" : ""}`);
        return { url, rejectHtml: true, expectedBytes: bytes, ...wanted ? { vikingSession: true } : {} };
      } catch (error) {
        if (signal?.aborted || error.name === "AbortError") throw error;
        // The message may quote the signed link: only the kind of error goes to the log.
        log(`[viking] no direct download with the account: ${error.name || "Error"}`);
        return null;
      }
    }
    /** The headers of a transfer marked `vikingSession`. */
    function headersFor(url) {
      const header = cookieHeader(session, url);
      return header.includes("PHPSESSID=") ? { Cookie: header } : {};
    }
    return { check, enabled, headersFor, keepAlive, reload, resolve, signIn, snapshot, subscribe, unlink };
  }

  /** The sources' own resolver, with the account asked first for a VikingFile page. */
  function withVikingAccount(direct, account) {
    return {
      ...direct,
      async resolve(release, context = {}) {
        const file = !context.directURL && account.enabled() && sourceKind(release) === "vikingfile" ? await account.resolve(release, context.signal) : null;
        return file ?? direct.resolve(release, context);
      }
    };
  }

  var vikingAccount = createVikingAccount({ http: Http, notice: () => Notifications.show("Overdrive", t("add.vikingNotice")) });

  function useVikingAccount() {
    const [value, setValue] = useState(vikingAccount.snapshot);
    useEffect(() => vikingAccount.subscribe(setValue), []);
    return { ...value, check: vikingAccount.check, signIn: vikingAccount.signIn, unlink: vikingAccount.unlink };
  }

export { VIKING_LOGIN, cookieHeader, createVikingAccount, useVikingAccount, vikingAccount, vikingPageState, withVikingAccount };
