// Talks to the transcription tool on this computer (transcriber/ in the
// repository). Only loopback addresses are accepted, so a recording never
// leaves the computer. For pages, the service worker and the offscreen page.
(function (MH) {
  'use strict';
  const { MHError } = MH;
  const LOCAL = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/;
  const TOKEN = 'mhTranscriberToken'; // { [address]: token }: apart from the settings, which people export

  function address(settings) {
    const url = String(settings.transcriberUrl || '').trim().replace(/\/+$/, '');
    if (!LOCAL.test(url)) throw new MHError('tr-url', 'only an address on this computer');
    return url;
  }
  // Address and token, for a request here or in the offscreen page.
  async function access(settings) {
    const url = address(settings);
    return { url, token: ((await chrome.storage.local.get(TOKEN))[TOKEN] || {})[url] || '' };
  }
  const permission = (settings) => ({ origins: [`http://${new URL(address(settings)).hostname}/*`] });
  const allow = (settings) => chrome.permissions.request(permission(settings)); // from a click only
  const allowed = (settings) => chrome.permissions.contains(permission(settings));

  // Codes of the tool that mean something to the user; the rest are ours.
  const CODES = { 'not-paired': 'tr-pair', 'wrong-code': 'tr-code', 'too-big': 'tr-big', exists: 'tr-exists', 'not-found': 'tr-gone' };
  function failure(status, error) {
    const code = CODES[error] || (status === 507 ? 'disk' : status === 403 ? 'tr-refused' : 'tr-off');
    return new MHError(code, error || `HTTP ${status}`);
  }

  async function call(where, action, body = {}, { timeout = 15000 } = {}) {
    let res;
    try {
      res = await fetch(`${where.url}/ext/${action}`, {
        method: 'POST', credentials: 'omit', signal: AbortSignal.timeout(timeout),
        headers: { 'Content-Type': 'application/json', ...(where.token ? { Authorization: `Bearer ${where.token}` } : {}) }, body: JSON.stringify(body),
      });
    } catch (e) { throw new MHError('tr-off', String(e?.message || e)); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw failure(res.status, data.error);
    return data;
  }

  // The file goes as it is, from the disk; the browser reads it piece by piece.
  // XMLHttpRequest, because fetch does not tell how much was sent.
  function upload(where, blob, about, { onprogress, signal } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new MHError('cancelled'));
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${where.url}/ext/add`);
      xhr.setRequestHeader('Authorization', `Bearer ${where.token}`);
      xhr.setRequestHeader('X-Job', encodeURIComponent(JSON.stringify(about)));
      xhr.upload.onprogress = (e) => onprogress?.(e.loaded, e.total);
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch {}
        if (xhr.status === 200 && data.id) resolve(data.id); else reject(failure(xhr.status, data.error));
      };
      xhr.onerror = () => reject(new MHError('tr-off', 'connection lost'));
      xhr.onabort = () => reject(new MHError('cancelled'));
      signal?.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.send(blob);
    });
  }

  // What is missing until it works: off -> no-permission -> no-server ->
  // not-paired -> not-installed -> ready.
  async function status(settings) {
    if (!settings.localTranscriber) return { state: 'off' };
    let where;
    try { where = await access(settings); } catch (e) { return { state: 'bad-url', error: e.code }; }
    if (!(await allowed(settings))) return { state: 'no-permission' };
    let hello;
    try { hello = await call(where, 'hello', {}, { timeout: 4000 }); } catch (e) { return { state: e.code === 'tr-refused' ? 'other-program' : 'no-server' }; }
    if (hello.app !== 'moodle-hoarder-transcriber') return { state: 'other-program' };
    if (!hello.paired) return { state: 'not-paired', version: hello.version };
    const more = await call(where, 'status').catch(() => null);
    if (!more) return { state: 'no-server' };
    return { state: more.missing.length ? 'not-installed' : 'ready', version: hello.version, ...more, ok: undefined };
  }

  async function pair(settings, code) {
    const where = await access(settings);
    const { token } = await call({ url: where.url }, 'pair', { code: String(code).replace(/\D/g, '') });
    const all = (await chrome.storage.local.get(TOKEN))[TOKEN] || {};
    await chrome.storage.local.set({ [TOKEN]: { ...all, [where.url]: token } });
  }

  // As Zoom writes it, so that everything that reads Zoom's transcripts reads
  // this one too.
  function toVtt(segments) {
    const time = (s) => { const ms = Math.round(Math.max(0, Number(s) || 0) * 1000); return `${MH.pad2(Math.floor(ms / 36e5))}:${MH.pad2(Math.floor(ms / 6e4) % 60)}:${MH.pad2(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, '0')}`; };
    const text = (s) => MH.squash(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const cues = (Array.isArray(segments) ? segments : []).map((s) => ({ ...s, text: text(s?.text) })).filter((s) => s.text);
    return `WEBVTT\n\n${cues.map((s, i) => `${i + 1}\n${time(s.start)} --> ${time(Math.max(Number(s.start) || 0, Number(s.end) || 0))}\n${s.text}\n`).join('\n')}`;
  }

  MH.transcriber = { access, allow, allowed, call, upload, status, pair, toVtt };
})(self.MH = self.MH || {});
