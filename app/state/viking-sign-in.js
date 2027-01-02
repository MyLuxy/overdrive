// VikingFile's sign-in page in the browser inside Overdrive (issue #224). The page has a field for the
// account's hash and the site's human check, which only this browser passes on a PS5; the player does both.
// Overdrive only types what they wrote in the field they selected, since the engine has no keyboard, or the
// hash they typed the last time, and once the site says the session is signed in, keeps its cookies and
// that hash (viking-account.js).

import { needsWebAssembly, pageHost } from "./browser-popups.js";
import { webURL } from "./download-sources.js";
import { VIKING_LOGIN, vikingPageState } from "./viking-account.js";

  // The page holds an account's credentials: nothing else may take its place. Cloudflare's for its old check.
  var STAY = ["vikingfile.com", "vik1ngfile.site", "vik1ngf1le.online", "challenges.cloudflare.com"];
  // The sign-in page opens a session as it loads: by then its cookie has been written, or never will be.
  var WRITTEN = 1500;
  var TEXT = `const e=document.activeElement,text=e&&(e.tagName==="TEXTAREA"||e.tagName==="INPUT"&&/^(?:text|password|search|email|url|tel|number)$/.test(e.type))&&!e.readOnly&&!e.disabled;`;
  // A click reaches the page a moment after this script would.
  var FIELD = `setTimeout(()=>{${TEXT}if(text)answer(JSON.stringify({field:e.value}))},200)`;
  // The home page says whose session it is; only its tags come back.
  var HOME = String.raw`fetch("/",{credentials:"same-origin"}).then(r=>r.text()).then(t=>answer(JSON.stringify({home:(t.match(/<(?:input|a)\s[^>]*>/gi)||[]).join("")}))).catch(()=>{})`;
  var write = (value) => `Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),"value").set.call(e,${JSON.stringify(value)});for(const type of ["input","change"])e.dispatchEvent(new Event(type,{bubbles:true}))`;
  var typing = (value) => `${TEXT}if(!text)return;${write(value)}`;
  // Only in the sign-in form, and only while it is empty.
  var filling = (value) => `const e=document.getElementById("hash");if(location.origin!==${JSON.stringify(webURL(VIKING_LOGIN).origin)}||!e||e.tagName!=="INPUT"||e.value)return;${write(value)}`;
  var loginPage = (url) => /^https:\/\/vikingfile\.com\/login(?:[/?#]|$)/i.test(url);
  var signInPage = (url) => /^https:\/\/[^/?#]+\/(?:login|register)(?:[/?#]|$)/i.test(url);

  /**
   * Opens the page. `onEvent` gets what there is to draw, `onField` the content of a text field the player
   * selected, `onDone` is called once signed in, `onFailed` when the page cannot go on. Returns the page's
   * controls, as WebBrowser.open's, with `clicked()` and `type(text)`.
   */
  function openVikingSignIn({ browser, account, onEvent, onField, onDone, onFailed, later = setTimeout, log = (message) => console.log(message) }) {
    // Cookies of its own, which can be read, unless this console turns out not to write them.
    var own = true, looked = false, loaded = false, ended = false, at = VIKING_LOGIN, page = null;
    // The hash that signs in: the saved one, then what the player types over it.
    var hash = account.snapshot().hash;
    const end = (finish) => {
      if (ended) return;
      ended = true;
      page?.close();
      finish?.();
    };
    const fail = (reason) => {
      log(`[viking] sign-in page: ${reason}`);
      end(onFailed);
    };
    const run = (script) => {
      if (!ended && !page.run(script)) fail("this engine runs no script for the app");
    };
    function open() {
      loaded = false;
      page = browser.open(VIKING_LOGIN, heard, { stayOn: STAY, webAssembly: needsWebAssembly(VIKING_LOGIN), ownCookies: own });
    }
    function look() {
      if (ended || !own) return;
      const { cookies, error } = page.cookies();
      if (cookies.length) return;
      log(`[viking] the page's cookies cannot be read${error ? `: ${error}` : ""}; signing in lasts until Overdrive closes`);
      own = false;
      page.close();
      try {
        open();
      } catch (failure) {
        fail(failure.message);
      }
    }
    function home(tags) {
      const state = vikingPageState(tags);
      log(`[viking] sign-in page: the site says ${state}`);
      if (state !== "in") return;
      const cookies = own ? page.cookies().cookies : [];
      if (own && !cookies.length) return fail("signed in, but its cookies are gone");
      account.signIn(cookies, hash);
      end(onDone);
    }
    function heard(event) {
      if (ended) return;
      if (event.type === "crashed") return fail(event.error || "its process ended");
      if (event.type === "answer") {
        let said = null;
        try {
          said = JSON.parse(event.text);
        } catch { /* not the whole answer */ }
        if (typeof said?.field === "string") onField(said.field);
        else if (typeof said?.home === "string") home(said.home);
        return;
      }
      if (event.type === "page" && event.links.length) at = event.links[0];
      if (event.type === "loaded") {
        loaded = true;
        if (!signInPage(at)) {
          if (pageHost(at) === pageHost(VIKING_LOGIN)) run(HOME);
        } else {
          if (hash && loginPage(at)) run(filling(hash));
          if (!looked) {
            looked = true;
            later(look, WRITTEN);
          }
        }
      }
      onEvent(event);
    }
    open();
    const control = (name) => (...values) => ended ? void 0 : page[name](...values);
    return {
      width: page.width, height: page.height,
      ...Object.fromEntries(["back", "reload", "move", "press", "scroll"].map((name) => [name, control(name)])),
      clicked: () => {
        if (loaded) run(FIELD);
      },
      type: (text) => {
        if (loginPage(at)) hash = text;
        run(typing(text));
      },
      close: () => end(),
    };
  }

export { openVikingSignIn };
