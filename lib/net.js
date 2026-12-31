// fetch() with the things a flaky campus network needs: a deadline for the
// first byte, retries with backoff, and a clear error when Moodle quietly
// answers with its login page instead of the file.
(function (MH) {
  'use strict';

  class MHError extends Error {
    constructor(code, message) { super(message || code); this.name = 'MHError'; this.code = code; }
  }

  const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

  function abortableSleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new MHError('cancelled'));
      const onAbort = () => { clearTimeout(timer); reject(new MHError('cancelled')); };
      const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  // The timeout covers the wait for response headers only, so large files on
  // slow connections are never cut off in the middle. Bodies: see eachChunk.
  async function fetchOnce(url, init, timeoutMs, signal) {
    const ctl = new AbortController();
    let timedOut = false;
    const onAbort = () => ctl.abort();
    if (signal?.aborted) throw new MHError('cancelled');
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
    try {
      return await fetch(url, { credentials: 'include', ...init, signal: ctl.signal });
    } catch (e) {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) throw new MHError('cancelled');
      if (timedOut) throw new MHError('timeout', `no response after ${Math.round(timeoutMs / 1000)}s`);
      throw new MHError('network', String((e && e.message) || e));
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchRetry(url, init = {}, opts = {}) {
    const { retries = 2, timeoutMs = 45000, signal, baseDelay = 800 } = opts;
    for (let attempt = 0; ; attempt++) {
      let res = null, err = null;
      try { res = await fetchOnce(url, init, timeoutMs, signal); } catch (e) { err = e; }
      if (err?.code === 'cancelled') throw err;
      if (res && !RETRY_STATUS.has(res.status)) return res;
      if (attempt >= retries) {
        if (res) return res;
        throw err;
      }
      const after = Number(res?.headers.get('Retry-After'));
      try { await res?.body?.cancel(); } catch {}
      const wait = after > 0 && after <= 30 ? after * 1000 : baseDelay * 2 ** attempt * (0.8 + Math.random() * 0.4);
      await abortableSleep(wait, signal);
    }
  }

  // Reads a body piece by piece. A connection that stays open but sends nothing
  // for `idleMs` counts as dropped; waiting for it would hang the whole job.
  async function eachChunk(res, onChunk, idleMs = 60000) {
    const reader = res.body?.getReader();
    while (reader) {
      let timer;
      const stalled = new Promise((_, reject) => { timer = setTimeout(() => reject(new MHError('network', 'connection stalled')), idleMs); });
      try {
        const { done, value } = await Promise.race([reader.read(), stalled]);
        if (done) return;
        await onChunk(value);
      } catch (e) { reader.cancel().catch(() => {}); throw e; } finally { clearTimeout(timer); }
    }
  }
  async function bodyBlob(res, idleMs) {
    const type = res.headers.get('Content-Type') || '';
    if (MH.collect) { // lib/disk.js: large files straight to the disk
      const out = MH.collect();
      try { await eachChunk(res, (c) => out.write(c), idleMs); } catch (e) { await out.drop(); throw e; }
      return out.done(type);
    }
    let parts = [], size = 0;
    await eachChunk(res, (c) => {
      parts.push(c); size += c.length;
      if (size > 8e6) { parts = [new Blob(parts)]; size = 0; }
    }, idleMs);
    return new Blob(parts, { type });
  }
  async function bodyText(res, idleMs = 30000) {
    const blob = await bodyBlob(res, idleMs), text = new TextDecoder().decode(await blob.arrayBuffer());
    MH.discard?.(blob);
    return text;
  }

  function looksLikeLogin(finalUrl, html) {
    if (/\/login\/(?:index\.php)?(?:[?#]|$)/i.test(finalUrl || '')) return true;
    if (/login\.microsoftonline\.com|\/adfs\/ls|\/idp\/|shibboleth/i.test(finalUrl || '')) return true;
    if (!html) return false;
    const head = html.slice(0, 60000);
    return /<body[^>]+id=["']page-login-index["']/i.test(head)
        || (/<form[^>]+action=["'][^"']*\/login\/index\.php["']/i.test(html) && /type=["']password["']/i.test(html));
  }

  // Moodles with the university's own login send a visitor who is not logged in
  // to another host, which the extension may not read: that looks like a dropped
  // connection. A page of Moodle leads nowhere else for someone logged in.
  async function sentAway(url, { signal } = {}) {
    if (!MH.site?.isMoodle(url)) return false;
    try { return (await fetchOnce(url, { redirect: 'manual', cache: 'no-store' }, 15000, signal)).type === 'opaqueredirect'; } catch { return false; }
  }
  async function fetchHtml(url, opts = {}) {
    const res = await fetchRetry(url, {}, opts).catch(async (e) => { throw e.code === 'network' && await sentAway(url, opts) ? new MHError('auth', 'login required') : e; });
    const html = await bodyText(res);
    if (looksLikeLogin(res.url, html)) throw new MHError('auth', 'login required');
    if (!res.ok) throw new MHError('http', `HTTP ${res.status}`);
    return { res, html, url: res.url || url };
  }

  Object.assign(MH, { MHError, fetchRetry, fetchHtml, eachChunk, bodyBlob, bodyText, looksLikeLogin, abortableSleep });
})(self.MH = self.MH || {});
