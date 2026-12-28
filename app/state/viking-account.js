// VikingFile account (issue #224): a premium account gets its file straight from the page, with no
// check. The site's sign-in has a human check, so the player signs in once on VikingFile's own page
// in the console's browser, and Overdrive asks for the file with that session, read from the
// browser's cookies at each use (BrowserCapture.vikingCookies). The method, and the signs a page
// gives of a session, are Orbit Store 1.9.7's (viking_session.c, GPL-3.0).
//
// settings.json holds only which console user signed in: the background service cannot ask for it.
// The cookies are never saved nor logged, and go to VikingFile alone, over HTTPS. Whatever does not
// work out here returns null, and the source goes on exactly as without an account: a page that
// still asks for its check gets it in the browser.

import { useEffect, useState } from "react";
import { sourceKind, webURL } from "./download-sources.js";
import { publicHost } from "./viking-capture.js";
import { loadList, saveList } from "./saved.js";
import { BrowserCapture, Http } from "@ps5-react/core";

  var SETTINGS = "settings.json";
  var FIELD = "vikingUser";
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
    return /^[\w-]{8,256}$/.test(hash || "") && links.includes("/logout") && !links.includes("/login") ? "in" : "unknown";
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

  function createVikingAccount({ http, cookies, now = Date.now, read = () => loadList(SETTINGS, "settings"), write = (settings) => saveList(SETTINGS, "settings", settings), log = (message) => console.log(message) }) {
    var valid = (user) => Number.isSafeInteger(user) && user > 0 ? user : 0;
    var user = valid(read()?.[FIELD]);
    // "in", "out" or "unknown", as the site last answered; "" before it was asked.
    var state = "";
    // An account whose page still asks for the check has no direct downloads: it is left alone for a
    // while, so that every VikingFile download does not wait for the same answer.
    var restUntil = 0;
    var listeners = /* @__PURE__ */ new Set();

    const snapshot = () => ({ linked: Boolean(user), state });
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
    const enabled = () => Boolean(user);
    function reload() {
      const next = valid(read()?.[FIELD]);
      if (next === user) return;
      user = next;
      restUntil = 0;
      state = "";
      notify();
    }
    /** Uses the browser session of this console user from now on; 0 stops using it. */
    function link(next) {
      const { [FIELD]: _old, ...rest } = read() ?? {};
      write(valid(next) ? { ...rest, [FIELD]: next } : rest);
      user = valid(next);
      restUntil = 0;
      state = "";
      notify();
    }
    // The console keeps one jar for the browser and one for the browser window apps open.
    function jars() {
      const found = [];
      for (const jar of cookies(user)) {
        if (jar.error) log(`[viking] the browser's cookies could not be read: ${jar.error}`);
        if (jar.cookies.length) found.push(jar.cookies);
      }
      return found;
    }
    const get = (url, jar, options) => {
      const cookie = jar ? cookieHeader(jar, url) : "";
      return http.request(url, { ...options, method: "GET", headers: { ...options.headers, ...cookie ? { Cookie: cookie } : {} }, followRedirects: false });
    };
    async function signedIn(signal) {
      let answer = "unknown";
      const found = jars();
      if (!found.length) answer = "out";
      for (const jar of found) {
        const response = await get(`${ORIGIN}/`, jar, { signal, maxBytes: 1024 * 1024 });
        const page = response.status === 200 ? vikingPageState(await response.text()) : "unknown";
        if (page === "in") {
          set("in");
          return jar;
        }
        if (page === "unknown") log(`[viking] the site did not say whether the account is signed in: HTTP ${response.status}`);
        else answer = "out";
      }
      set(answer);
      return null;
    }
    /** Asks the site whether the browser's session is signed in. */
    async function check(signal) {
      if (!user) return "";
      try {
        await signedIn(signal);
      } catch (error) {
        log(`[viking] sign-in check failed: ${error.name || "Error"}`);
        set("unknown");
      }
      return state;
    }
    // One byte of the file, following the redirects by hand: the cookies go only where they belong.
    async function probe(url, jar, signal) {
      for (let hop = 0; hop <= 5; hop++) {
        if (!fileHost(url, hop === 0)) return { reason: `unexpected host ${webURL(url).host}` };
        const response = await get(url, jar, { signal, maxBytes: 8192, headers: { Range: "bytes=0-0" } });
        const location = response.headers?.location;
        if (REDIRECTS.includes(response.status) && location) {
          url = location.startsWith("//") ? `https:${location}` : location.startsWith("/") ? webURL(url).origin + location : location;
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
      const jar = await signedIn(signal);
      if (!jar) return { reason: "not signed in" };
      const page = await get(`${ORIGIN}/f/${id}`, jar, { signal, maxBytes: 1024 * 1024 });
      let target = "";
      if (REDIRECTS.includes(page.status)) {
        target = page.headers?.location || "";
        if (target.startsWith("/") && !target.startsWith("//")) target = ORIGIN + target;
      } else if (page.status === 200) {
        const html = await page.text();
        if (/cf-turnstile|captcha-download|\/cdn-cgi\/challenge-platform\//i.test(html)) {
          restUntil = now() + REST;
          return { reason: "the page asks for its check" };
        }
        target = fileLink(html);
      }
      if (!target) return { reason: `no file link on the page, HTTP ${page.status}` };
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
      if (!user || now() < restUntil) return null;
      const page = webURL(release.browserUrl || release.url);
      const id = PAGE_HOSTS.includes(page.host) && /^\/f\/([a-z0-9]{10})\/?(?:[?#]|$)/i.exec(page.path)?.[1];
      if (!id) return null;
      try {
        const { url, bytes, session, reason } = await direct(id, signal);
        if (!url) {
          log(`[viking] no direct download with the account: ${reason}`);
          return null;
        }
        log(`[viking] direct download with the account from ${webURL(url).host}${session ? ", with its session" : ""}`);
        return { url, rejectHtml: true, expectedBytes: bytes, ...session ? { vikingSession: true } : {} };
      } catch (error) {
        if (signal?.aborted || error.name === "AbortError") throw error;
        // The message may quote the signed link: only the kind of error goes to the log.
        log(`[viking] no direct download with the account: ${error.name || "Error"}`);
        return null;
      }
    }
    /** The headers of a transfer marked `vikingSession`. */
    function headersFor(url) {
      if (!user) return {};
      const header = jars().map((jar) => cookieHeader(jar, url)).find((value) => value.includes("PHPSESSID=")) || "";
      return header ? { Cookie: header } : {};
    }
    return { check, enabled, headersFor, link, reload, resolve, snapshot, subscribe };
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

  var vikingAccount = createVikingAccount({ http: Http, cookies: (user) => BrowserCapture.vikingCookies(user) });

  function useVikingAccount() {
    const [value, setValue] = useState(vikingAccount.snapshot);
    useEffect(() => vikingAccount.subscribe(setValue), []);
    return { ...value, check: vikingAccount.check, link: vikingAccount.link };
  }

export { VIKING_LOGIN, cookieHeader, createVikingAccount, useVikingAccount, vikingAccount, vikingPageState, withVikingAccount };
