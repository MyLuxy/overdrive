// A catalog source downloaded the way the player chose (DebridChoiceDialog): `debrid` on the job is
// the service they picked, or "none" for the source itself. A picked service that cannot do it says
// why, instead of quietly downloading some other way. A job with no choice (Overdrive Link, or one
// queued by an older version) keeps the automatic conversion, which falls back to the source.
import { DEBRID_NAMES, debridURL, leastBytes } from './debrid-hosts.js';
import { createTorbox } from './torbox.js';
import { cloudFile } from './torbox-cloud.js';
import { formatBytes } from './size.js';
import { webURL } from './download-sources.js';

  var VIA = { torbox: "viaTorbox" };

  function createCatalogDebridResolver({ http, getSettings, hosts, automatic, direct, log = (message) => console.log(message),
    clients = {
      torbox: (settings) => createTorbox({ http, key: settings.torbox })
    } }) {
    // A file of the player's own TorBox account: a fresh link for it, every time it is asked for.
    async function fromCloud(file, context) {
      const settings = getSettings();
      if (!settings.torbox) throw new Error("TorBox is not linked to this console any more.");
      const url = await clients.torbox(settings).link(file, { id: file.fileId }, { signal: context.signal });
      webURL(url);
      log(`[debrid] ${file.kind} ${file.id} file ${file.fileId}: new link from the TorBox account`);
      return { url, rejectHtml: true, viaTorbox: true };
    }
    async function resolve(release, context = {}) {
      const file = cloudFile(release.url);
      if (file) return fromCloud(file, context);
      const service = context.debrid;
      if (!service || !context.catalog) return automatic.resolve(release, context);
      const url = debridURL(release);
      if (service === "none" || context.directURL || !url) return direct.resolve(release, context);
      const name = DEBRID_NAMES[service];
      if (!name) throw new Error("Unknown debrid service.");
      const settings = getSettings();
      if (!settings[service]) throw new Error(`${name} is not linked to this console any more.`);
      const { state, host, limitBytes } = await hosts.check(service, url, leastBytes(release), { signal: context.signal });
      if (state === "no") throw new Error(`${name} does not support ${host || "this source"}.`);
      if (state === "offline") throw new Error(`${name} cannot reach ${host} right now.`);
      if (state === "size") throw new Error(`${name} takes files up to ${formatBytes(limitBytes)} from ${host}, and this one is larger.`);
      try {
        log(`[debrid] preparing ${host} through ${name}`);
        context.onProgress?.({ service: name, progress: 0 });
        const prepared = await clients[service](settings).prepare(url, {
          signal: context.signal,
          onProgress: (report) => context.onProgress?.({ ...report, service: name })
        });
        webURL(prepared.url);
        log(`[debrid] ${host} ready through ${name}`);
        return {
          url: prepared.url, rejectHtml: true, [VIA[service]]: true,
          ...Number.isSafeInteger(prepared.sizeBytes) && prepared.sizeBytes > 0 ? { expectedBytes: prepared.sizeBytes } : {}
        };
      } catch (error) {
        if (context.signal?.aborted || error.name === "AbortError") throw error;
        // The error's text may quote the link: it goes to the screen, not to the log.
        log(`[debrid] ${name} did not prepare ${host}`);
        throw error;
      } finally {
        context.onProgress?.(null);
      }
    }
    return { resolve };
  }

export { createCatalogDebridResolver };
