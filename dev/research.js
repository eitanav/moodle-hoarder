// ========== Deep Zoom research (runs in the service worker) ==========
// Driven by a message from the popup. Runs in the worker — not the popup —
// so opening a focused tab (which closes the popup) doesn't kill the run.
// Records every browser-level network request via chrome.debugger while the
// recording plays, including the request the <video> element makes for the
// MP4 (invisible to fetch/XHR patches). Stores + downloads + notifies.

function _dbgSend(tabId, method, params) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand({ tabId }, method, params || {}, (res) => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message)); else resolve(res);
    });
  });
}
function _dbgAttach(tabId) {
  return new Promise((resolve, reject) => {
    chrome.debugger.attach({ tabId }, '1.3', () => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message)); else resolve();
    });
  });
}
function _dbgDetach(tabId) {
  return new Promise((resolve) => { try { chrome.debugger.detach({ tabId }, () => { void chrome.runtime.lastError; resolve(); }); } catch { resolve(); } });
}
function _pickHeaders(h) {
  if (!h) return {};
  const keep = ['referer', 'origin', 'cookie', 'range', 'authorization', 'user-agent', 'host', 'sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site', 'accept', 'content-type', 'content-length', 'content-range', 'content-disposition', 'location', 'access-control-allow-origin', 'cache-control', 'server', 'set-cookie'];
  const out = {};
  for (const k of Object.keys(h)) {
    const lk = k.toLowerCase();
    if (!keep.includes(lk)) continue;
    if (lk === 'cookie') out[lk] = h[k].split(';').map(c => c.split('=')[0].trim()).join('; ') + '  [values redacted]';
    else if (lk === 'set-cookie') out[lk] = '[present, redacted]';
    else out[lk] = h[k];
  }
  return out;
}

async function deepZoomResearch(shareUrl) {
  const t0 = Date.now();
  const report = {
    schema: 'moodle-hoarder.zoom-deep-research.v1',
    version: chrome.runtime.getManifest?.().version || '?',
    startedAt: new Date().toISOString(),
    shareUrl,
    requests: [],
    summary: {},
  };
  const byId = {};
  let tabId = null;
  const onEvent = (source, method, params) => {
    if (!tabId || source.tabId !== tabId) return;
    try {
      if (method === 'Network.requestWillBeSent') {
        const r = byId[params.requestId] = byId[params.requestId] || {};
        r.url = params.request.url; r.method = params.request.method;
        r.requestHeaders = _pickHeaders(params.request.headers); r.resourceType = params.type;
        if (params.redirectResponse) r.redirectFrom = { status: params.redirectResponse.status, location: params.redirectResponse.headers?.location };
      } else if (method === 'Network.responseReceived') {
        const r = byId[params.requestId] = byId[params.requestId] || {};
        r.status = params.response.status; r.statusText = params.response.statusText;
        r.mimeType = params.response.mimeType; r.responseHeaders = _pickHeaders(params.response.headers);
        r.remoteIP = params.response.remoteIPAddress; r.fromCache = params.response.fromDiskCache;
      } else if (method === 'Network.loadingFinished') {
        const r = byId[params.requestId]; if (r) r.bytes = params.encodedDataLength;
      } else if (method === 'Network.loadingFailed') {
        const r = byId[params.requestId] = byId[params.requestId] || {};
        r.failed = params.errorText; r.blockedReason = params.blockedReason;
      }
    } catch {}
  };
  try {
    const tab = await chrome.tabs.create({ url: shareUrl, active: true });
    tabId = tab.id;
    await new Promise(r => setTimeout(r, 1200));
    await _dbgAttach(tabId);
    chrome.debugger.onEvent.addListener(onEvent);
    await _dbgSend(tabId, 'Network.enable');
    await new Promise(r => setTimeout(r, 3500));
    try {
      await chrome.scripting.executeScript({
        target: { tabId }, world: 'MAIN',
        func: () => {
          const sels = ['.play-control', '.zm-control-button-play', 'button.play-button', '[aria-label="Play" i]', '[aria-label="הפעל" i]', '[title="Play" i]', '.center-play-btn', '.vjs-play-control', '.lti-recording-item-play-media', '[class*="play-media"]', 'div[role="button"][aria-label*="play" i]'];
          for (const s of sels) { const el = document.querySelector(s); if (el && !el.disabled) { try { el.click(); return s; } catch {} } }
          for (const b of document.querySelectorAll('button')) { const tx = (b.textContent || '').trim().toLowerCase(); if (tx === 'play' || tx === 'הפעל') { try { b.click(); return 'btn-text'; } catch {} } }
          for (const v of document.querySelectorAll('video')) { try { v.play?.(); } catch {} }
          return null;
        },
      });
    } catch {}
    const CAP = 22000, start = Date.now();
    while (Date.now() - start < CAP) {
      await new Promise(r => setTimeout(r, 1500));
      try { await chrome.action.setBadgeText({ text: '🔬' }); } catch {}
    }
    try {
      const [{ result: pageState }] = await chrome.scripting.executeScript({
        target: { tabId }, world: 'MAIN',
        func: () => ({
          finalUrl: location.href, title: document.title,
          videos: [...document.querySelectorAll('video')].map(v => ({ src: v.currentSrc || v.src || v.getAttribute('src') || '', readyState: v.readyState, error: v.error?.code || null, duration: v.duration })),
          sources: [...document.querySelectorAll('source')].map(s => s.src || s.getAttribute('src') || ''),
        }),
      });
      report.pageState = pageState;
    } catch (e) { report.pageState = { error: String(e) }; }
    const interesting = Object.entries(byId).filter(([, r]) =>
      /ssrweb\.zoom\.us|\.mp4|\.m3u8|\/rec\/|nws\.zoom/i.test(r.url || '') || (r.status && r.status >= 400) || /text\/html|json/i.test(r.mimeType || ''));
    for (const [id, r] of interesting) {
      const isMedia = /video|mpegurl|octet-stream/i.test(r.mimeType || '') || (r.bytes || 0) > 200000;
      if (isMedia) continue;
      try { const body = await _dbgSend(tabId, 'Network.getResponseBody', { requestId: id }); r.bodySnippet = body.base64Encoded ? '[base64 binary]' : (body.body || '').slice(0, 800); } catch {}
    }
    const all = Object.values(byId);
    report.requests = all.map(r => ({
      url: (r.url || '').slice(0, 4000), method: r.method, resourceType: r.resourceType,
      status: r.status, statusText: r.statusText, mimeType: r.mimeType, bytes: r.bytes,
      failed: r.failed, blockedReason: r.blockedReason, redirectFrom: r.redirectFrom, remoteIP: r.remoteIP,
      requestHeaders: r.requestHeaders, responseHeaders: r.responseHeaders, bodySnippet: r.bodySnippet,
    }));
    const isVid = (r) => /video|octet-stream/i.test(r.mimeType || '') || /\.mp4/i.test(r.url || '');
    report.summary.totalRequests = all.length;
    report.summary.mediaRequests = report.requests.filter(isVid);
    report.summary.ssrwebRequests = report.requests.filter(r => /ssrweb\.zoom\.us/i.test(r.url || ''));
    report.summary.hlsRequests = report.requests.filter(r => /\.m3u8/i.test(r.url || ''));
    report.summary.errorRequests = report.requests.filter(r => (r.status && r.status >= 400) || r.failed);
    const okMedia = report.summary.mediaRequests.find(r => r.status >= 200 && r.status < 300 && (r.bytes || 0) > 100000);
    report.summary.foundPlayingMediaUrl = okMedia ? okMedia.url : null;
    report.summary.mediaRequestHeaders = okMedia ? okMedia.requestHeaders : (report.summary.mediaRequests[0]?.requestHeaders || null);
    report.summary.elapsedMs = Date.now() - t0;
  } catch (e) {
    report.fatalError = String(e);
    report.hint = /Cannot access|Another debugger|already attached|Debugger is not allowed|Cannot attach/i.test(String(e))
      ? 'ודא שאין DevTools פתוח על הטאב, ושנתת הרשאת debugger (טען מחדש את התוסף).' : undefined;
  } finally {
    try { chrome.debugger.onEvent.removeListener(onEvent); } catch {}
    if (tabId) { await _dbgDetach(tabId); try { await chrome.tabs.remove(tabId); } catch {} }
    try { await chrome.action.setBadgeText({ text: '' }); } catch {}
  }
  return report;
}

// Popup → worker: run the deep research, then store + download + notify.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'mh-deep-research' || !msg.shareUrl || !MH.site.fromUs(sender)) return;
  (async () => {
    await chrome.storage.local.set({ mhLastResearch: { status: 'running', startedAt: Date.now() } });
    let report;
    try { report = await deepZoomResearch(msg.shareUrl); }
    catch (e) { report = { schema: 'moodle-hoarder.zoom-deep-research.v1', fatalError: String(e) }; }
    const json = JSON.stringify(report, null, 2);
    const foundPlayingMediaUrl = report?.summary?.foundPlayingMediaUrl || null;
    await chrome.storage.local.set({ mhLastResearch: { status: 'done', at: Date.now(), foundPlayingMediaUrl, json } });
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      await chrome.downloads.download({ url: 'data:application/json;charset=utf-8,' + encodeURIComponent(json), filename: `zoom-deep-research_${stamp}.json`, saveAs: false });
    } catch (e) { console.warn('[MH] research download failed', e); }
    try {
      chrome.notifications.create({
        type: 'basic', iconUrl: 'icons/icon-128.png', title: 'Moodle Hoarder — מחקר Zoom',
        message: (report?.fatalError ? 'שגיאה: ' + report.fatalError : (foundPlayingMediaUrl ? '✅ נמצאה בקשת וידאו! ' : '')) + 'ירד קובץ zoom-deep-research — פתח ושלח לי.',
      });
    } catch {}
  })();
  sendResponse?.({ ok: true, started: true });
  return true;
});

