// The package helper: the server that hands a PKG to the PS5's own Downloads (pkg_proxy.cpp), run as
// a payload of its own so the console keeps fetching after Overdrive closes. The app starts it once
// (Packages.startHelper) and talks to it over HTTP on 127.0.0.1 with a secret only this console knows;
// a later session finds the same helper again on the port and secret kept in pkg-helper.json, or
// starts a new one there when the console restarted in between.

  function randomSecret() {
    let text = "";
    while (text.length < 40) text += Math.floor(Math.random() * 2 ** 32).toString(36);
    return text.slice(0, 40) + Date.now().toString(36);
  }

  // "token=…\nurl=…" into { token, url, … }.
  function fields(text) {
    const out = {};
    for (const line of String(text).split("\n")) {
      const mark = line.indexOf("=");
      if (mark > 0) out[line.slice(0, mark)] = line.slice(mark + 1).trim();
    }
    return out;
  }

  function createPkgHelper({ packages, http, fs, dir, log = "" }) {
    const file = `${dir}/pkg-helper.json`;
    let config = null;
    let starting = null;
    try {
      const saved = JSON.parse(String(fs.readFile(file)));
      if (Number.isInteger(saved?.port) && typeof saved.secret === "string" && saved.secret.length >= 16) config = saved;
    } catch {
    }
    const keep = () => {
      try {
        fs.mkdir(dir, { recursive: true });
        fs.writeFile(file, JSON.stringify(config), { sync: true });
      } catch (error) {
        console.log(`[pkg-helper] not saved: ${error.message}`);
      }
    };
    const base = () => `http://127.0.0.1:${config.port}/control/${config.secret}`;
    const call = async (command, body) => {
      const response = await http.request(`${base()}/${command}`, {
        maxBytes: 256 * 1024,
        ...body == null ? {} : { method: "POST", headers: { "Content-Type": "text/plain" }, body }
      });
      const text = await response.text();
      if (response.status !== 200) throw new Error(`the helper answered HTTP ${response.status} to ${command}: ${text.trim().slice(0, 120)}`);
      return text;
    };
    const ping = async () => {
      if (!config) return "";
      try {
        return await call("ping");
      } catch {
        return "";
      }
    };
    const alive = async () => (await ping()).startsWith("ok");
    // A helper of an older version outlives an update of the app, until the console restarts, and reads
    // ahead on fewer connections. It keeps the links the console is still fetching; with none left, a
    // new one takes over on another port, and the old one ends by itself.
    const outdated = async (answer, archive = false) => {
      if (/\bring-v3\b/.test(answer) && (!archive || /\barchive-v1\b/.test(answer))) return false;
      try {
        return (await stats()).every((item) => (item.unique ?? item.delivered) >= item.total);
      } catch {
        return false;
      }
    };

    /** Makes sure the helper runs: the one already there, or a new one on the same port. */
    async function ensure({archive = false} = {}) {
      const answer = await ping();
      const running = answer.startsWith("ok");
      if (running && !await outdated(answer, archive)) return;
      starting ?? (starting = (async () => {
        const wanted = config && !running ? config : { port: 0, secret: randomSecret() };
        let started;
        try {
          started = await packages.startHelper({ port: wanted.port, secret: wanted.secret, log });
        } catch (error) {
          if (!running) throw error;
          console.log(`[pkg-helper] the older helper stays: ${error.message}`);
          return;
        }
        const { port } = started;
        if (wanted.port && port !== wanted.port) console.log(`[pkg-helper] port ${wanted.port} was taken; the helper listens on ${port}`);
        config = { port, secret: wanted.secret };
        keep();
        console.log(`[pkg-helper] started on port ${port}`);
      })().finally(() => {
        starting = null;
      }));
      await starting;
    }

    /** Serves a link: { url, localUrl, token, port }; a token of before asks for that same link. */
    async function add({ url, total, file, token = "", headers = {}, connections = 0 }) {
      const entries = Object.entries(headers);
      const block = entries.map(([name, value]) => {
        if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || /[\r\n\0]/.test(String(value)))
          throw new Error('Invalid package origin header');
        return `${name}: ${value}\n`;
      }).join('');
      if ([url, file || '', token].some(value => /[\r\n\0]/.test(value)) || block.length > 16384)
        throw new Error('Invalid package helper request');
      await ensure();
      // Older running helpers reject add2 rather than silently dropping cookies.
      const served = fields(await call(entries.length ? "add2" : "add", `${token || "-"}\n${total}\n${url}\n${file || "package"}\n${block}`));
      if (!served.token) throw new Error("the helper named no link");
      // A helper from before this command keeps its own number.
      if (connections) await call("limit", `${served.token}\n${connections}`).catch(() => {});
      return { url: served.url || "", localUrl: served.local || "", token: served.token, port: Number(served.port) || config.port, background: true };
    }

    /** What the console fetched of each link: [{ token, total, delivered, requests, idleMs }]. */
    async function stats() {
      if (!config) return [];
      const text = await call("stats");
      return text.split("\n").filter(Boolean).map((line) => {
        const [token, total, delivered, requests, idleMs, gets = "0", asked = "0", unique, refused] = line.split(" ");
        return { token, total: Number(total), delivered: Number(delivered), requests: Number(requests), idleMs: Number(idleMs), gets: Number(gets), asked: Number(asked), ...(unique === undefined ? {} : {unique: Number(unique)}), ...(Number(refused) ? {refused: Number(refused)} : {}) };
      });
    }

    /** What the helper tells the player if this link expires, which may be with Overdrive closed. */
    async function notice(token, text) {
      if (!config) return;
      try {
        await call("notice", `${token}\n${text}`);
      } catch {
      }
    }

    async function remove(token) {
      if (!config) return;
      try {
        await call("remove", `${token}\n`);
      } catch {
      }
    }

    /** Experimental archive registration. Does not install a package. */
    async function addArchive({ archivePath, entryName, total, file = "package.pkg", token = "" }) {
      const values = [archivePath, entryName, file, token];
      if (values.some(value => typeof value !== "string" || /[\r\n\0]/.test(value)))
        throw new Error("Invalid archive registration fields");
      if (!archivePath.startsWith("/") || archivePath.length > 4095 ||
          !entryName || entryName.length > 1024 || !file || file.length > 80 ||
          !Number.isSafeInteger(total) || total <= 0 || total > 9000000000000000)
        throw new Error("Archive path, entry, and uncompressed size are required");
      const parts = entryName.split("/");
      if (entryName.startsWith("/") || parts.some(part => !part || part === "." || part === "..") ||
          (token && !/^[a-f0-9]{64}$/.test(token)))
        throw new Error("Invalid selected archive entry or token");
      await ensure({archive: true});
      if (!/\barchive-v1\b/.test(await ping()))
        throw new Error("The running package helper does not support RAR registration. Restart the updated helper.");
      let response;
      try {
        response = fields(await call("addarchive",
          `${token || "-"}\n${total}\n${archivePath}\n${entryName}\n${file}\n`));
      } catch (error) {
        if (/HTTP 404/.test(String(error.message)))
          throw new Error("The running package helper does not support RAR registration. Restart the updated helper.");
        throw error;
      }
      if (!response.token || !response.local)
        throw new Error("Archive helper returned no token or localhost URL");
      return {
        url: response.url || "", localUrl: response.local,
        token: response.token, port: Number(response.port) || config.port,
        background: true, archive: true
      };
    }
    return { ensure, add, addArchive, stats, notice, remove, alive };
  }

export { createPkgHelper, fields };
