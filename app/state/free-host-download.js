import { SHORT_WAIT, SourceCooldown, decideRetry, policyFor } from './retry-policy.js';

// Resolve published free-download forms without opening the console browser.
// No page scripts run here; human checks remain a browser operation.
export function createFreeHostResolver({http, webURL, absolute, attribute, BrowserRequired, pause}) {
  const redirects = [301, 302, 303, 307, 308];
  const textType = response => /html|json|xml|text\//i.test(response.headers?.['content-type'] || '');
  // A server asking for a pause (too many requests, a full gateway) or a dropped connection is not a
  // human check: the browser would meet the same answer. The form is asked again after a wait, and a
  // new link works at once where a 503 holds the refused one for a minute (measured 2026-12-25). A source
  // with a policy of its own (retry-policy.js) decides first.
  const busyStatus = status => [408, 425, 429].includes(status) || status >= 500;
  const RETRY_WAITS = [5, 15, 30];
  class Busy extends Error {
    constructor(message, retryAfter = 0, own = false, status = 0) {
      super(message);
      this.name = 'ProviderBusy';
      this.retryAfter = retryAfter;
      this.own = own;
      this.status = status;
    }
  }
  const stopped = signal => { if (signal?.aborted) throw new Error('Cancelled.'); };
  const encodeForm = fields => Object.entries(fields).map(([key, value]) =>
    `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
  const entity = text => text.replace(/&(amp|quot|apos|lt|gt|#\d{1,7}|#x[0-9a-f]{1,6});/gi, (all, name) => {
    const known = {amp: '&', quot: '"', apos: "'", lt: '<', gt: '>'};
    if (name[0] !== '#') return known[name.toLowerCase()];
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
  });

  async function request(url, options, page) {
    stopped(options.signal);
    webURL(url);
    let response;
    try { response = await http.request(url, {maxBytes: 1024 * 1024, ...options, followRedirects: false}); }
    catch (error) {
      stopped(options.signal);
      throw new Busy(error.message);
    }
    stopped(options.signal);
    if (options.method === 'HEAD') return response;
    if ([404, 410].includes(response.status))
      throw new Error(`Source unavailable: HTTP ${response.status}. Choose another source.`);
    if (busyStatus(response.status)) {
      // `own`: the site's page refused, not the gateway its link leads to.
      const own = webURL(url).host === webURL(page).host;
      throw new Busy(`Provider HTTP ${response.status}: its server is busy. Try again in a few minutes.`,
        Number(response.headers?.['retry-after']) || 0, own, response.status);
    }
    if ([401, 403].includes(response.status)) throw new BrowserRequired(page);
    return response;
  }

  async function file(url, page, signal, referer = page) {
    const headers = {Referer: referer};
    for (let count = 0; count <= 5; count++) {
      let response;
      try { response = await request(url, {method: 'HEAD', headers, signal}, page); }
      catch (error) { if (!['BrowserRequired', 'ProviderBusy'].includes(error.name)) throw error; }
      if (response && redirects.includes(response.status)) {
        if (!response.headers?.location) throw new BrowserRequired(page);
        url = absolute(response.headers.location, url);
        continue;
      }
      const length = Number(response?.headers?.['content-length']);
      if (response?.ok && response.status === 200 && !textType(response) && Number.isSafeInteger(length) && length > 0)
        return {url, headers, expectedBytes: length, rejectHtml: true};
      // Some signed gateways refuse HEAD. A bounded one-byte GET proves their
      // actual file and total size; HTML/JSON and incomplete ranges never pass.
      response = await request(url, {method: 'GET', headers: {...headers, Range: 'bytes=0-0'}, signal, maxBytes: 8192}, page);
      if (redirects.includes(response.status)) {
        if (!response.headers?.location) throw new BrowserRequired(page);
        url = absolute(response.headers.location, url);
        continue;
      }
      const range = /^bytes 0-0\/(\d+)$/i.exec(response.headers?.['content-range'] || '');
      const bytes = Number(range?.[1]);
      const size = response.headers?.['content-length'];
      if (response.ok && response.status === 206 && !textType(response) &&
          range && Number.isSafeInteger(bytes) && bytes > 0 &&
          (size == null || Number(size) === 1) && (await response.text()).length === 1)
        return {url, headers, expectedBytes: bytes, rejectHtml: true};
      throw new BrowserRequired(page);
    }
    throw new Error('Provider exceeded its download redirect limit.');
  }

  function candidate(response, body, base) {
    if (redirects.includes(response.status) && response.headers?.location)
      return absolute(response.headers.location, base);
    if (/json/i.test(response.headers?.['content-type'] || '') || /^\s*\{/.test(body)) {
      try {
        const data = JSON.parse(body);
        let value = data.url || data.download_link || data.downloadUrl;
        if (typeof value === 'string') {
          // Older DataNodes responses encode the entire address. Decode only
          // that wrapper; percent escapes inside an ordinary signed URL stay exact.
          if (/^https%3a/i.test(value)) value = decodeURIComponent(value);
          return absolute(value, base);
        }
      } catch {}
    }
    for (const tag of body.match(/<a\b[^>]*>/gi) || []) {
      const id = attribute(tag, 'id') || '';
      const href = attribute(tag, 'href');
      if (href && !href.startsWith('#') && /^(?:download-link|downloadbtn|downloadButton|direct-link)$/i.test(id))
        return absolute(href, base);
    }
    return null;
  }

  function countdownForm(markup, target, code) {
    const tag = (markup.match(/<[^>]+>/g) || []).find(tag => attribute(tag, 'id') === 'download-countdown');
    if (!tag || attribute(tag, 'data-code') !== code) return null;
    if (attribute(tag, 'data-has-captcha') === 'true' || attribute(tag, 'data-has-password') === 'true')
      throw new BrowserRequired(target);
    return {target, fields: {op: 'download2', id: code,
      rand: entity(attribute(tag, 'data-rand') || ''),
      referer: entity(attribute(tag, 'data-referer') || ''),
      method_free: entity(attribute(tag, 'data-method') || 'Free download'), down_direct: '1'}};
  }

  function form(body, base, code) {
    for (const match of body.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form\s*>/gi)) {
      const fields = {};
      for (const input of match[2].match(/<(?:input|button)\b[^>]*>/gi) || []) {
        const name = attribute(input, 'name');
        if (!name || name.length > 128 || ['password', 'file'].includes((attribute(input, 'type') || '').toLowerCase())) continue;
        const value = entity(attribute(input, 'value') || '');
        if (value.length > 4096 || Object.keys(fields).length >= 40) throw new BrowserRequired(base);
        Object.defineProperty(fields, name, {value, enumerable: true, writable: true, configurable: true});
      }
      if (!/^download[12]$/.test(fields.op || '')) continue;
      if (fields.id && fields.id !== code) continue;
      const target = absolute(attribute(match[1], 'action') || base, base);
      if (webURL(target).origin !== webURL(base).origin) throw new BrowserRequired(base);
      fields.id = code;
      if (fields.method_free == null) fields.method_free = '';
      delete fields.method_premium;
      return {target, fields};
    }
    return null;
  }

  return async function resolve(page, signal, kind) {
    for (let attempt = 0; ; attempt++) {
      try { return await resolveOnce(page, signal, kind); }
      catch (error) {
        stopped(signal);
        if (error.name !== 'ProviderBusy') throw error;
        // The site's own refusal with no wait named may still let the browser in, as below.
        const decision = error.own && !error.retryAfter ? null : decideRetry(policyFor(kind), error);
        if (decision?.action === 'wait' && (decision.seconds > SHORT_WAIT || attempt >= RETRY_WAITS.length && !error.own))
          throw new SourceCooldown({status: error.status, seconds: decision.seconds, kind});
        if (attempt >= RETRY_WAITS.length) {
          // The site's own page kept refusing the app: the browser may still be let in, and its
          // capture is the way left. A full gateway or a dead connection would refuse it as well.
          if (error.own) throw new BrowserRequired(page);
          throw error;
        }
        // With no policy, a gateway's Retry-After holds the refused link, not the next one.
        const asked = decision?.action === 'wait' ? decision.seconds : error.own ? error.retryAfter : 0;
        const seconds = Math.min(60, Math.max(RETRY_WAITS[attempt], asked));
        console.log('[sources]', kind, '-', error.message, `asking again in ${seconds} s (${attempt + 1} of ${RETRY_WAITS.length})`);
        await pause(seconds * 1000, signal);
        stopped(signal);
      }
    }
  };

  async function resolveOnce(page, signal, kind) {
    const parsed = webURL(page);
    const code = /^\/([a-z0-9]{12})(?:[/?]|$)/i.exec(parsed.path)?.[1];
    if (!code) throw new BrowserRequired(page);
    // Both sites redirect /<code> to /download. Their redirect sets this public
    // file selector; without it /download returns a misleading 404. Recreate
    // only that selector from the selected URL, never browser session cookies.
    const pageHeaders = {Cookie: `lang=english; file_code=${code}`};
    let target = page, options = {signal, headers: pageHeaders};
    let waited = false;
    const submitted = new Set();
    for (let stage = 0; stage < 4; stage++) {
      const response = await request(target, options, page);
      const body = await response.text();
      // Script templates mention CAPTCHA widgets even on pages with none.
      // Inspect actual markup, not JavaScript source strings, for human checks.
      const markup = body.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
      const next = candidate(response, markup, target);
      if (next) {
        // A redirect to another page on this provider is still part of the
        // form flow. Other published addresses must prove they serve a file.
        const route = webURL(next);
        if (route.origin === parsed.origin && /^\/(?:download\/?(?:\?|$)|[a-z0-9]{12}\/?(?:\?|$))/i.test(route.path)) {
          target = next; options = {signal, headers: pageHeaders}; continue;
        }
        console.log('[sources]', kind, '- validating published download redirect');
        return file(next, page, signal, options.headers?.Referer || page);
      }
      if (!response.ok) throw new BrowserRequired(page);
      if (/cf-turnstile|g-recaptcha|h-captcha|cf-chl-|name=["'](?:cf-turnstile-response|g-recaptcha-response)/i.test(markup))
        throw new BrowserRequired(page);
      let selected = kind === 'filekeeper' ? countdownForm(markup, target, code) : null;
      if (!selected) selected = form(markup, target, code);
      const publishedForm = Boolean(selected);
      if (!selected && kind === 'filekeeper' && stage === 0) {
        // Preserve the file-code form supported by FileKeeper when its button
        // is assembled in JavaScript instead of a server-rendered form.
        selected = {target: page, fields: {op: 'download2', id: code, rand: '', referer: '', method_free: '', down_direct: '1'}};
      }
      if (!selected) throw new BrowserRequired(page);
      if (!waited && selected.fields.op === 'download2') {
        const shown = /(?:data-countdown|data-seconds)=["'](\d{1,3})["']/i.exec(body)?.[1];
        const seconds = Math.max(5, Number(shown || 5));
        if (seconds > 60) throw new BrowserRequired(page);
        console.log('[sources]', kind, '- waiting free-download countdown:', seconds, 'seconds');
        await pause(seconds * 1000, signal); stopped(signal); waited = true;
      }
      if (kind === 'filekeeper' && stage === 0 && !publishedForm) {
        // FileKeeper also accepts its final form as query parameters. Keep
        // that path for hosts that ignore a POST body, then try the form.
        const shortcut = `${page.split('#')[0]}${page.includes('?') ? '&' : '?'}${encodeForm(selected.fields)}`;
        try {
          const reply = await request(shortcut, {signal, headers: {...pageHeaders, Referer: page}}, page);
          const ready = candidate(reply, await reply.text(), shortcut);
          if (ready) return await file(ready, page, signal);
        } catch (error) {
          stopped(signal);
          if (error.name !== 'BrowserRequired') throw error;
        }
      }
      const formReferer = target;
      target = selected.target;
      const bodyText = encodeForm(selected.fields);
      const identity = `${target}\n${bodyText}`;
      if (submitted.has(identity)) throw new BrowserRequired(page);
      submitted.add(identity);
      options = {method: 'POST', signal,
        headers: {...pageHeaders, 'Content-Type': 'application/x-www-form-urlencoded', Referer: formReferer, Origin: parsed.origin},
        body: bodyText};
    }
    throw new BrowserRequired(page);
  }
}
