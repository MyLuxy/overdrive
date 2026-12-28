// The app's on-screen keyboard mirrored on a phone or a computer: overdriveps5.dev/keyboard connects
// with the code shown beside the keyboard, then both hold the same text and the last edit wins
// (remote/text-inbox.mjs). No pairing and no background service. The code is kept from one keyboard
// to the next, so a connected phone stays connected.
//
// The console asks again and again instead of waiting on the relay: the app's small requests run one
// at a time (network.cpp, `requests`), and one held open would hold up all the others.

  var KEYBOARD_PAGE = "overdriveps5.dev/keyboard";
  var API = "https://overdriveps5.dev/api/remote/keyboard/";
  var CONNECTED_MS = 500, ALONE_MS = 1500, FAILED_MS = 3e3;
  // What a link dialog starts with: not mirrored, or a link pasted on the phone would follow it.
  var STARTER = /^(?:https?:\/\/|magnet:\?xt=urn:btih:)$/i;

  class Gone extends Error {}

  function createPhoneText({ http, api = API, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    let session = null;

    async function post(path, body, signal) {
      const response = await http.request(api + path, {
        method: "POST", signal, maxBytes: 64 * 1024,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const text = await response.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {}
      if (response.status === 404 && data?.error) throw new Gone(data.error);
      if (response.status >= 400 || !data) throw new Error(data?.error || `HTTP ${response.status}`);
      return data;
    }

    /**
     * Mirrors one open keyboard: `update` for what is typed on the TV, `onText` for what comes from
     * a browser, `close` when the keyboard goes. A masked field never sends its text.
     */
    function attach({ field, value, signal, onCode, onConnected, onText, onError }) {
      let local = value, dirty = true, seen = 0, shown = null, live = true;
      const mirrored = () => field.masked || STARTER.test(local) ? "" : local;

      const finished = (async () => {
        while (live) {
          let pause = ALONE_MS;
          try {
            if (!session) {
              const opened = await post("open", {}, signal);
              if (!opened.code || !opened.key || !opened.url) throw new Error("No code in the answer.");
              session = opened;
              dirty = true;
              seen = 0;
              if (!live) return;
            }
            const current = session, sent = dirty;
            dirty = false;
            let reply;
            try {
              reply = await post("sync", { key: current.key, field, seen, ...sent ? { text: mirrored(), filled: field.masked && local !== "" } : {} }, signal);
            } catch (error) {
              if (sent) dirty = true;
              throw error;
            }
            if (!live) return;
            if (shown !== current) {
              shown = current;
              onCode({ code: current.code, url: current.url });
            }
            onConnected(!!reply.connected);
            pause = reply.connected ? CONNECTED_MS : ALONE_MS;
            if (typeof reply.text !== "string") seen = reply.rev;
            else if (!dirty) {
              // Typed here meanwhile, the TV's text is the newer one and goes out on the next turn.
              seen = reply.rev;
              if (reply.text !== local) {
                local = reply.text;
                onText(reply.text);
              }
              // Straight back, so the browser learns the text has arrived.
              pause = 0;
            }
          } catch (error) {
            if (!live) return;
            // An expired code (the console slept, the relay restarted) is replaced at once; anything
            // else is a network hiccup, and a code already shown is still good after one.
            if (error instanceof Gone && session) {
              session = null;
              continue;
            }
            // Never the text: it may be a password.
            console.log(`[phone-text] ${error.message}`);
            if (!shown) onError(error);
            pause = FAILED_MS;
          }
          if (pause) await wait(pause);
        }
      })();

      return {
        finished,
        update(next) {
          if (next === local) return;
          local = next;
          dirty = true;
        },
        async close() {
          live = false;
          if (!session) return;
          try {
            await post("close", { key: session.key, field: field.id });
          } catch {}
        }
      };
    }

    return { attach };
  }

export { KEYBOARD_PAGE, createPhoneText };
