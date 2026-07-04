// Offscreen document — runs in the extension origin, so fetch() to
// ssrweb.zoom.us is covered by the extension's host_permissions and bypasses
// CORS entirely (the same context that made the diagnostic download-probe
// return 206 video). The in-page fetch failed because a normal web page is
// subject to CORS; here we are not.
//
// Flow: the service worker sends us the signed MP4 URL; we fetch it, build a
// Blob, and hand back a blob: URL. The worker then saves it via
// chrome.downloads (a clean blob: URL — nothing for Chrome to mangle). We keep
// the Blob alive until the worker tells us the download finished, then revoke.

// One fetch per URL, shared across requests. If the service worker dies
// mid-download and re-asks for the same URL after it resumes, it joins the
// fetch already in flight instead of downloading the gigabytes twice.
const _mhFetchInFlight = new Map(); // url -> Promise<{ok,...}|{error}>

async function _mhFetchRecording(url) {
  try {
    const r = await fetch(url, { credentials: 'include', cache: 'no-store', headers: { Range: 'bytes=0-' } });
    if (!r.ok) { _mhFetchInFlight.delete(url); return { error: 'http_' + r.status }; }
    // Stream the body instead of one silent await r.blob(): every few seconds
    // we ping the service worker. Those pings are runtime events that reset
    // the MV3 30s idle timer — without them the worker gets killed partway
    // through a GB-sized download and the rest of the queue silently dies
    // (the "only the first video downloads" bug).
    let blob;
    const reader = r.body && r.body.getReader ? r.body.getReader() : null;
    if (reader) {
      const chunks = [];
      let received = 0;
      let lastPing = 0;
      const range = (r.headers.get('content-range') || '').split('/')[1];
      const total = Number(r.headers.get('content-length')) || Number(range) || 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        const now = Date.now();
        if (now - lastPing > 4000) {
          lastPing = now;
          try {
            const p = chrome.runtime.sendMessage({ type: 'mh-offscreen-progress', url, received, total });
            if (p && p.catch) p.catch(() => {});
          } catch {}
        }
      }
      blob = new Blob(chunks, { type: r.headers.get('content-type') || 'video/mp4' });
    } else {
      blob = await r.blob();
    }
    const blobUrl = URL.createObjectURL(blob);
    // Safety backstop: free the blob after 30 min in case the worker never
    // sends an explicit revoke (e.g. the anchor-fallback path).
    setTimeout(() => {
      try { URL.revokeObjectURL(blobUrl); } catch {}
      _mhFetchInFlight.delete(url);
    }, 30 * 60 * 1000);
    return { ok: true, blobUrl, size: blob.size, mime: blob.type };
  } catch (e) {
    _mhFetchInFlight.delete(url); // failed — allow a clean retry
    return { error: String((e && e.message) || e) };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'mh-offscreen-fetch' && msg.url) {
    let job = _mhFetchInFlight.get(msg.url);
    if (!job) {
      job = _mhFetchRecording(msg.url);
      _mhFetchInFlight.set(msg.url, job);
    }
    job.then(sendResponse);
    return true; // async sendResponse
  }

  // Service workers do not expose URL.createObjectURL. Build transcript ZIPs
  // here (a real extension document), create a blob: URL, and let the worker
  // save/revoke it after chrome.downloads has consumed it.
  if (msg?.type === 'mh-offscreen-build-zip' && Array.isArray(msg.files)) {
    (async () => {
      try {
        if (typeof buildZip !== 'function') throw new Error('buildZip is unavailable in offscreen document');
        const files = msg.files.map((f) => ({
          path: String(f.path || 'file.txt'),
          blob: new Blob([String(f.text || '')], { type: f.type || 'text/plain;charset=utf-8' }),
        }));
        const blob = await buildZip(files);
        const blobUrl = URL.createObjectURL(blob);
        setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch {} }, 30 * 60 * 1000);
        sendResponse({ ok: true, blobUrl, size: blob.size, mime: blob.type });
      } catch (e) {
        sendResponse({ error: String((e && e.message) || e) });
      }
    })();
    return true;
  }

  if (msg?.type === 'mh-offscreen-revoke' && msg.blobUrl) {
    try { URL.revokeObjectURL(msg.blobUrl); } catch {}
  }
  // Fallback: download the already-created blob via an <a download> click in
  // the offscreen document (used if chrome.downloads can't read the blob URL
  // from the worker context).
  if (msg?.type === 'mh-offscreen-anchor' && msg.blobUrl) {
    try {
      const a = document.createElement('a');
      a.href = msg.blobUrl;
      a.download = msg.filename || 'recording.mp4';
      document.body.appendChild(a);
      a.click();
      a.remove();
      sendResponse?.({ ok: true });
    } catch (e) {
      sendResponse?.({ error: String((e && e.message) || e) });
    }
    return true;
  }
});
