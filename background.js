// Context-menu: right-click any link on Moodle/Ariel → hoard it.
// The visible menu items now follow settings.rightClickBehavior:
//   'immediate' → one item: "הורד עם Moodle Hoarder"  (downloads now)
//   'queue'     → one item: "הוסף לתור Moodle Hoarder" (always queues)
//   'ask'       → two items: download-now + add-to-queue (user picks each time)

importScripts('settings.js', 'zip.js');

const QUEUE_KEY = 'rightClickQueue';
const PATTERNS = ['*://moodlearn.ariel.ac.il/*', '*://*.ariel.ac.il/*'];

async function rebuildContextMenus() {
  const settings = await getSettings();
  const behavior = settings.rightClickBehavior || 'immediate';
  await new Promise(res => chrome.contextMenus.removeAll(res));

  // 'hoard-link' = the primary item; behavior decided by `behavior`
  // 'hoard-link-queue' = explicit queue (only shown for 'ask' mode)
  if (behavior === 'queue') {
    chrome.contextMenus.create({
      id: 'hoard-link',
      title: 'הוסף לתור Moodle Hoarder',
      contexts: ['link'],
      documentUrlPatterns: PATTERNS,
    });
  } else if (behavior === 'ask') {
    chrome.contextMenus.create({
      id: 'hoard-link',
      title: 'הורד מיד עם Moodle Hoarder',
      contexts: ['link'],
      documentUrlPatterns: PATTERNS,
    });
    chrome.contextMenus.create({
      id: 'hoard-link-queue',
      title: 'הוסף לתור Moodle Hoarder',
      contexts: ['link'],
      documentUrlPatterns: PATTERNS,
    });
  } else {
    // 'immediate' (default)
    chrome.contextMenus.create({
      id: 'hoard-link',
      title: 'הורד עם Moodle Hoarder',
      contexts: ['link'],
      documentUrlPatterns: PATTERNS,
    });
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await rebuildContextMenus();
  updateBadge();
});

chrome.runtime.onStartup?.addListener(async () => {
  await rebuildContextMenus();
  updateBadge();
  // Clear any download status that was left in 'running' state from the
  // previous Chrome session (computer restart / browser kill). The SW starts
  // fresh — queue and busy flag are reset — so a stale 'running' status in
  // storage no longer reflects reality.
  try {
    const s = await chrome.storage.local.get('mhDlStatus');
    if (s.mhDlStatus && s.mhDlStatus.state !== 'complete' && s.mhDlStatus.state !== 'cancelled') {
      await chrome.storage.local.remove('mhDlStatus');
    }
  } catch {}
});

// Whenever the user changes settings (in options.html), rebuild the menu so
// they see the right item immediately on next right-click.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.settings) {
    const before = changes.settings.oldValue?.rightClickBehavior || 'immediate';
    const after = changes.settings.newValue?.rightClickBehavior || 'immediate';
    if (before !== after) rebuildContextMenus();
  }
  if (changes[QUEUE_KEY]) updateBadge();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!info.linkUrl) return;
  const url = resolveMoodleUrl(info.linkUrl);
  const settings = await getSettings();
  const behavior = settings.rightClickBehavior || 'immediate';

  // Explicit "add to queue" menu always queues.
  if (info.menuItemId === 'hoard-link-queue') {
    await pushQueue({ url, linkText: info.selectionText || '', pageUrl: tab?.url });
    return;
  }
  if (info.menuItemId !== 'hoard-link') return;

  // The primary item's action depends on the setting:
  if (behavior === 'queue') {
    await pushQueue({ url, linkText: info.selectionText || '', pageUrl: tab?.url });
    return;
  }
  // 'immediate' and 'ask' (with the immediate menu item picked) both download.
  try {
    await chrome.downloads.download({ url, saveAs: !!settings.rightClickSaveAs });
  } catch (e) {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title: 'Moodle Hoarder',
      message: 'שגיאת הורדה: ' + (e.message || e),
    });
  }
});

async function pushQueue(entry) {
  const stored = await chrome.storage.local.get(QUEUE_KEY);
  const queue = stored[QUEUE_KEY] || [];
  queue.push({ ...entry, addedAt: Date.now() });
  await chrome.storage.local.set({ [QUEUE_KEY]: queue });
  await updateBadge();
}

async function updateBadge() {
  try {
    const stored = await chrome.storage.local.get(QUEUE_KEY);
    const n = (stored[QUEUE_KEY] || []).length;
    await chrome.action.setBadgeText({ text: n > 0 ? String(n) : '' });
    if (n > 0) await chrome.action.setBadgeBackgroundColor({ color: '#dc2867' });
  } catch {}
}

// Allow popup/options to ask us to refresh the badge after they touch the queue.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'refreshBadge') {
    updateBadge().then(() => sendResponse({ ok: true }));
    return true;
  }
});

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
  if (msg?.type !== 'mh-deep-research' || !msg.shareUrl) return;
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

// ========== Zoom video download (in-page fetch → blob → anchor) ==========
// chrome.downloads.download on the signed ssrweb URL returns an HTML 403 (it
// mangles/strips the CloudFront signature and/or drops the credentialed
// context), saved as a cancelled .htm. But a plain fetch() of the SAME url
// returns 206 video/mp4 (proven by the diagnostic download-probe). So we do
// what real video downloaders do: open the playback page, capture the signed
// URL, fetch() it INSIDE that page (correct cookies + CORS: the MP4 response
// carries access-control-allow-origin for the account domain), and save the
// bytes via a blob + <a download> click. Runs here in the worker so it
// survives the popup closing; a serial queue keeps one big blob in memory at
// a time.
const _mhDlQueue = [];
let _mhDlBusy = false;
let _mhDlBatch = null;
let _mhCancelRequested = false;

// ---- MV3 lifetime hardening for the video queue ---------------------------
// The queue lives in this worker's memory, but a single video download takes
// minutes. If Chrome kills the idle worker mid-download, the queue used to
// vanish silently — first file lands, the rest never happen, no errors.
// Three layers fix that: the offscreen doc pings us during the stream (each
// ping is an event that resets the idle timer), this keepalive tickles an
// extension API while the queue is busy, and the queue itself is persisted so
// a fresh worker can resume where the dead one stopped.
let _mhKeepaliveTimer = null;
function _mhKeepaliveStart() {
  if (_mhKeepaliveTimer) return;
  _mhKeepaliveTimer = setInterval(() => { try { chrome.runtime.getPlatformInfo(() => {}); } catch {} }, 20000);
}
function _mhKeepaliveStop() {
  if (_mhKeepaliveTimer) { clearInterval(_mhKeepaliveTimer); _mhKeepaliveTimer = null; }
}

async function _mhPersistQueue(currentJobs) {
  try {
    const batch = _mhDlBatch ? {
      id: _mhDlBatch.id, startedAt: _mhDlBatch.startedAt, total: _mhDlBatch.total,
      completed: _mhDlBatch.completed, failed: _mhDlBatch.failed, bytes: _mhDlBatch.bytes,
      courseName: _mhDlBatch.courseName || '', sourceUrl: _mhDlBatch.sourceUrl || '',
      concurrency: _mhDlBatch.concurrency || 1,
    } : null;
    await chrome.storage.local.set({
      mhDlPending: {
        at: Date.now(),
        queue: [...(currentJobs || []), ..._mhDlQueue],
        batch,
      },
    });
  } catch {}
}
async function _mhClearPersistedQueue() { try { await chrome.storage.local.remove('mhDlPending'); } catch {} }

async function _mhResumePersistedQueue(reason) {
  let stored;
  try { stored = (await chrome.storage.local.get('mhDlPending')).mhDlPending; } catch { return; }
  if (!stored || !Array.isArray(stored.queue) || !stored.queue.length) return;
  if (_mhDlBusy || _mhDlQueue.length) return;
  if (stored.at && Date.now() - stored.at > 3 * 3600 * 1000) { await _mhClearPersistedQueue(); return; }
  console.log('[MH] resuming persisted video queue (' + stored.queue.length + ' jobs) —', reason);
  if (stored.batch) {
    _mhDlBatch = { files: [], errors: [], state: 'queued', ...stored.batch };
  }
  _mhDlQueue.push(...stored.queue);
  _mhProcessQueue();
}

function _mhEnsureBatch(totalHint = 0, meta = {}) {
  if (!_mhDlBatch || (!_mhDlBusy && _mhDlQueue.length === 0 && _mhDlBatch.state === 'complete')) {
    _mhDlBatch = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      startedAt: Date.now(),
      total: 0, completed: 0, failed: 0, bytes: 0,
      files: [], errors: [], state: 'queued',
      ...meta,
    };
  } else {
    _mhDlBatch = { ..._mhDlBatch, ...meta };
  }
  if (totalHint > 0) _mhDlBatch.total += totalHint;
  return _mhDlBatch;
}

function _mhNotify(message, title) {
  try { chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon-128.png', title: title || 'Moodle Hoarder', message }); } catch {}
}

async function _mhCaptureSignedUrl(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId }, world: 'MAIN',
    func: () => {
      if (window.__mhRecInstalled) return;
      window.__mhRecInstalled = true; window.__mhRecUrls = [];
      const isSigned = (s) => s && /ssrweb\.zoom\.us/i.test(s) && /\.mp4/i.test(s) && !s.startsWith('blob:');
      const rem = (s) => { if (isSigned(s) && !window.__mhRecUrls.includes(s)) window.__mhRecUrls.push(s); };
      const scan = () => { for (const v of document.querySelectorAll('video, source')) rem(v.currentSrc || v.src || v.getAttribute('src')); };
      new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
      scan();
      const of = window.fetch; window.fetch = function (...a) { rem(typeof a[0] === 'string' ? a[0] : (a[0]?.url || '')); return of.apply(this, a); };
      const oo = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function (m, u) { rem(u); return oo.apply(this, arguments); };
    },
  });
  await chrome.scripting.executeScript({
    target: { tabId }, world: 'MAIN',
    func: () => {
      const sels = ['.play-control', '.zm-control-button-play', 'button.play-button', '[aria-label="Play" i]', '[aria-label="הפעל" i]', '[title="Play" i]', '.center-play-btn', '.vjs-play-control', '.lti-recording-item-play-media', '[class*="play-media"]', 'div[role="button"][aria-label*="play" i]'];
      for (const s of sels) { const e = document.querySelector(s); if (e && !e.disabled) { try { e.click(); return; } catch {} } }
      for (const b of document.querySelectorAll('button')) { const t = (b.textContent || '').trim().toLowerCase(); if (t === 'play' || t === 'הפעל') { try { b.click(); return; } catch {} } }
      for (const v of document.querySelectorAll('video')) { try { v.play?.(); } catch {} }
    },
  });
  let urls = []; const start = Date.now();
  while (Date.now() - start < 25000) {
    await new Promise(r => setTimeout(r, 800));
    try { const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: () => window.__mhRecUrls || [] }); urls = result || []; } catch {}
    if (urls.length > 0 && Date.now() - start > 7000) break;
  }
  if (!urls.length) return null;

  const parseCandidate = (url, index) => {
    const raw = String(url || '');
    let text = raw;
    try { text = decodeURIComponent(raw); } catch {}
    let width = 0, height = 0;
    const xy = text.match(/(?:^|[^0-9])(\d{3,4})x(\d{3,4})(?:[^0-9]|$)/i);
    if (xy) {
      width = Number(xy[1]) || 0;
      height = Number(xy[2]) || 0;
    } else {
      const p = text.match(/(?:^|[^0-9])(360|480|540|720|1080|1440|2160)p(?:[^0-9]|$)/i);
      if (p) height = Number(p[1]) || 0;
    }
    const pixels = width && height ? width * height : height;
    const label = width && height ? `${width}x${height}` : (height ? `${height}p` : 'unknown');
    return { url: raw, index, pixels, label };
  };

  const candidates = urls.map(parseCandidate);
  const known = candidates.filter(c => c.pixels > 0).sort((a, b) => b.pixels - a.pixels || a.index - b.index);
  const chosen = known[0] || candidates[0];
  console.log('[MH] video candidates:', {
    selection: 'best',
    found: candidates.length,
    detected: known.map(c => c.label),
    chosen: chosen?.label || 'unknown',
    note: known.length ? '' : 'No resolution markers detected; using the first MP4 candidate.',
  });
  return chosen?.url || urls[0];
}

async function _mhAppendHistory(entry) {
  try {
    const key = 'downloadHistory';
    const stored = await chrome.storage.local.get(key);
    const history = Array.isArray(stored[key]) ? stored[key] : [];
    history.unshift({ id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, ...entry });
    await chrome.storage.local.set({ [key]: history.slice(0, 200) });
  } catch {}
}

// Persisted status so the popup can show progress even without OS notifications.
async function _mhSetStatus(obj) { try { await chrome.storage.local.set({ mhDlStatus: { at: Date.now(), ...obj } }); } catch {} }

// Single offscreen document — runs in the EXTENSION origin, so its fetch() to
// ssrweb bypasses CORS via host_permissions (exactly the context the
// download-probe proved returns 206 video). The in-page fetch was blocked by
// CORS; this is the fix.
async function _mhEnsureOffscreen() {
  try { if (await chrome.offscreen.hasDocument()) return; } catch {}
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS'],
      justification: 'Fetch and save Zoom cloud-recording video files.',
    });
  } catch (e) {
    if (!/single offscreen|already/i.test(String(e))) throw e;
  }
}

// Ask the offscreen doc to fetch the signed URL and hand back a blob: URL.

async function _mhOffscreenBuildZip(files) {
  await _mhEnsureOffscreen();
  for (let i = 0; i < 3; i++) {
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'mh-offscreen-build-zip', files });
      if (resp?.ok && resp.blobUrl) return resp;
      if (resp?.error) return { error: resp.error };
    } catch (e) {
      await new Promise(r => setTimeout(r, 250));
    }
  }
  return { error: 'offscreen zip builder unreachable' };
}

async function _mhOffscreenFetch(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'mh-offscreen-fetch', url });
      if (resp) return resp;
    } catch (e) {
      // Offscreen not ready yet — wait and retry.
      await new Promise(r => setTimeout(r, 600));
      await _mhEnsureOffscreen();
    }
  }
  return { error: 'offscreen unreachable' };
}

// Wait for a specific chrome.downloads item (by id) to finish.
function _mhWaitForDownloadId(id) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; try { chrome.downloads.onChanged.removeListener(onCh); } catch {} resolve(v); } };
    const onCh = (delta) => {
      if (delta.id !== id || !delta.state) return;
      if (delta.state.current === 'complete') {
        chrome.downloads.search({ id }, (items) => done({ ok: true, bytes: items && items[0] && items[0].fileSize }));
      } else if (delta.state.current === 'interrupted') {
        done({ ok: false, error: (delta.error && delta.error.current) || 'interrupted' });
      }
    };
    chrome.downloads.onChanged.addListener(onCh);
    setTimeout(() => done({ ok: false, error: 'timeout' }), 60 * 60 * 1000);
  });
}

// Some recordings' CDN nodes reject a request that lacks the account-domain
// Referer (the browser's <video> request carries it). A fetch() can't set a
// cross-origin Referer itself, so add it via a declarativeNetRequest rule on
// ssrweb requests (this DOES apply to the offscreen doc's xmlhttprequest,
// unlike chrome.downloads requests). Origin derived from the playback URL.
const _MH_REF_RULE_ID = 9021;
let _mhRefRuleOrigin = null;
async function _mhSetRefererRule(origin) {
  if (_mhRefRuleOrigin === origin) return;
  if (!chrome.declarativeNetRequest?.updateDynamicRules) return;
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [_MH_REF_RULE_ID],
      addRules: [{
        id: _MH_REF_RULE_ID, priority: 1,
        action: { type: 'modifyHeaders', requestHeaders: [
          { header: 'referer', operation: 'set', value: origin + '/' },
          { header: 'origin', operation: 'set', value: origin },
        ] },
        condition: { urlFilter: '||ssrweb.zoom.us', resourceTypes: ['xmlhttprequest', 'other', 'media', 'sub_frame', 'main_frame', 'image'] },
      }],
    });
    _mhRefRuleOrigin = origin;
    console.log('[MH] referer rule set →', origin);
  } catch (e) { console.log('[MH] referer rule failed:', e && e.message || e); }
}

// Open a recording's playback page in a hidden tab and capture the signed
// ssrweb MP4 URL, closing the tab when done. Needs live Zoom session cookies
// (the playback page won't load without them) — which is exactly why the
// queue captures all signed URLs UP FRONT: the signed URL itself embeds its
// authorization and stays valid for hours with no cookies at all.
async function _mhCaptureFreshSignedUrl(playUrl) {
  let tabId = null;
  try {
    const tab = await chrome.tabs.create({ url: playUrl, active: false });
    tabId = tab.id;
    await new Promise(r => setTimeout(r, 3500));
    return await _mhCaptureSignedUrl(tabId);
  } catch (e) {
    console.log('[MH] capture failed:', e && e.message || e);
    return null;
  } finally {
    if (tabId) { try { await chrome.tabs.remove(tabId); } catch {} }
  }
}

async function _mhDownloadOne(job) {
  const { playUrl, filename } = job;
  let blobUrl = null;
  try {
    // 1) Signed MP4 URL: normally captured up front for the whole queue (see
    //    _mhProcessQueue phase A); capture on the spot only if it's missing.
    let signed = job.signedUrl || null;
    if (!signed) {
      console.log('[MH] step1: opening playback tab', playUrl);
      signed = await _mhCaptureFreshSignedUrl(playUrl);
      console.log('[MH] step1 result: signed URL =', signed ? signed.slice(0, 80) + '… (len ' + signed.length + ')' : 'NULL');
    }
    if (!signed) return { error: 'לא נתפס קישור וידאו (הנגן לא נטען או שפג תוקף הגישה ל-Zoom — פתח את דף ההקלטות מחדש ממודל ונסה שוב)' };
    // 2) Fetch the bytes in the offscreen doc (extension origin → no CORS).
    //    First install the account-domain Referer rule (some CDN nodes need it).
    let refOrigin = 'https://zoom.us';
    try { refOrigin = new URL(playUrl).origin; } catch {}
    await _mhSetRefererRule(refOrigin);
    console.log('[MH] step2: ensuring offscreen + fetching in offscreen…');
    await _mhEnsureOffscreen();
    let resp = await _mhOffscreenFetch(signed);
    if (!resp.ok && job.signedUrl) {
      // The pre-captured URL may have expired while earlier downloads ran
      // (signed URLs live for hours, but very long queues can outlast them).
      // Re-capture once from the playback page and retry.
      console.log('[MH] step2 failed on pre-captured URL (' + (resp.error || '?') + ') — re-capturing…');
      const fresh = await _mhCaptureFreshSignedUrl(playUrl);
      if (fresh && fresh !== signed) resp = await _mhOffscreenFetch(fresh);
    }
    console.log('[MH] step2 result:', resp && resp.ok ? ('blob ok, size=' + resp.size) : ('FAIL ' + JSON.stringify(resp)));
    if (!resp.ok) return { error: 'fetch נכשל (' + (resp.error || '?') + ')' };
    blobUrl = resp.blobUrl;
    // 3) Save the blob via chrome.downloads — a clean blob: URL, no signature
    //    to mangle, no network/CORS/referer involved (local data → disk).
    console.log('[MH] step3: chrome.downloads.download(blobUrl)…');
    let downloadId = null;
    try {
      downloadId = await chrome.downloads.download({ url: blobUrl, filename, saveAs: false });
      console.log('[MH] step3 result: downloadId =', downloadId);
    } catch (e) {
      console.log('[MH] step3 chrome.downloads failed, falling back to offscreen anchor:', e && e.message || e);
    }
    if (downloadId == null) {
      // Fallback: let the offscreen doc trigger the download via <a download>.
      const anchorRes = await chrome.runtime.sendMessage({ type: 'mh-offscreen-anchor', blobUrl, filename }).catch((e) => ({ error: String(e) }));
      console.log('[MH] step3 anchor fallback:', JSON.stringify(anchorRes));
      if (!anchorRes || !anchorRes.ok) return { error: 'שמירה נכשלה (downloads+anchor): ' + (anchorRes && anchorRes.error || '?') };
      // Give the browser time to read the blob, then report success (we can't
      // track an anchor download by id). Keep the blob alive a while.
      await new Promise(r => setTimeout(r, 8000));
      return { ok: true, bytes: resp.size, viaAnchor: true };
    }
    const res = await _mhWaitForDownloadId(downloadId);
    console.log('[MH] step4 result:', JSON.stringify(res));
    // Download finished reading the blob → safe to free it now.
    try { chrome.runtime.sendMessage({ type: 'mh-offscreen-revoke', blobUrl }); } catch {}
    return res.ok ? { ok: true, bytes: res.bytes || resp.size } : { error: 'הורדה נכשלה: ' + res.error };
  } catch (e) {
    console.log('[MH] _mhDownloadOne THREW:', e && e.message || e);
    return { error: String(e && e.message || e) };
  }
  // NOTE: the blob is not revoked here — the chrome.downloads path revokes
  // after completion, and the anchor-fallback path relies on the offscreen's
  // own 30-min backstop (revoking earlier would abort an in-progress download).
  // Capture tabs are closed inside _mhCaptureFreshSignedUrl.
}

async function _mhProcessQueue() {
  if (_mhDlBusy) return;
  _mhDlBusy = true;
  _mhCancelRequested = false;
  _mhKeepaliveStart();
  try {
    // Phase A: capture the signed MP4 URL for EVERY queued job up front,
    // while the Zoom session cookies are still fresh (right after the scan).
    // The signed CloudFront URL embeds its own authorization and stays valid
    // for hours with no cookies, so the multi-GB downloads that follow can no
    // longer die because the LTI session expired mid-queue — which is what
    // happened when each job only opened its playback page after all the
    // previous downloads finished.
    const toCapture = _mhDlQueue.filter(j => !j.signedUrl);
    for (let k = 0; k < toCapture.length && !_mhCancelRequested; k++) {
      const j = toCapture[k];
      await _mhSetStatus({
        kind: 'zoom-videos', state: 'running', batchId: _mhDlBatch?.id,
        filename: `מכין קישורים ${k + 1}/${toCapture.length}: ${j.filename}`,
        currentIndex: 0, total: _mhDlBatch?.total || _mhDlQueue.length,
        completed: _mhDlBatch?.completed || 0, failed: _mhDlBatch?.failed || 0,
        remaining: _mhDlQueue.length, bytes: _mhDlBatch?.bytes || 0,
        courseName: _mhDlBatch?.courseName || '', sourceUrl: _mhDlBatch?.sourceUrl || '',
      });
      j.signedUrl = (await _mhCaptureFreshSignedUrl(j.playUrl)) || null;
      console.log('[MH] pre-capture', (k + 1) + '/' + toCapture.length, j.filename, j.signedUrl ? 'OK' : 'MISS');
    }
    if (toCapture.length) await _mhPersistQueue(null);

    // Phase B: download. Runs `concurrency` workers pulling from the shared
    // queue (1 = the classic serial behaviour). Every parallel download holds
    // a full video Blob in memory, so the cap is 3 and the options UI warns
    // about RAM; the in-flight set keeps the persisted snapshot correct so a
    // worker death still resumes every unfinished job.
    const concurrency = Math.max(1, Math.min(3, parseInt(_mhDlBatch?.concurrency, 10) || 1));
    const inFlight = new Set();
    const runWorker = async () => {
    while (_mhDlQueue.length && !_mhCancelRequested) {
      const job = _mhDlQueue.shift();
      if (!job) break;
      const batch = _mhEnsureBatch();
      // Snapshot BEFORE the job runs (all in-flight jobs included) — if the
      // worker dies mid-download, the resumed worker redoes them, not skips.
      inFlight.add(job);
      await _mhPersistQueue([...inFlight]);
      const currentIndex = batch.completed + batch.failed + inFlight.size;
      await _mhSetStatus({
        kind: 'zoom-videos', state: 'running', batchId: batch.id,
        filename: inFlight.size > 1 ? `${job.filename} (+${inFlight.size - 1} במקביל)` : job.filename,
        currentIndex, total: batch.total,
        completed: batch.completed, failed: batch.failed, remaining: Math.max(0, batch.total - currentIndex + 1),
        bytes: batch.bytes, courseName: batch.courseName || '', sourceUrl: batch.sourceUrl || '',
      });
      const res = await _mhDownloadOne(job);
      inFlight.delete(job);
      if (res.ok) {
        batch.completed++;
        batch.bytes += res.bytes || 0;
        batch.files.push({ filename: job.filename, bytes: res.bytes || 0, topic: job.topic || '' });
        await _mhSetStatus({
          kind: 'zoom-videos', state: 'item-done', batchId: batch.id,
          filename: job.filename, total: batch.total, completed: batch.completed, failed: batch.failed,
          remaining: Math.max(0, batch.total - batch.completed - batch.failed), bytes: batch.bytes, lastBytes: res.bytes || 0,
          courseName: batch.courseName || '', sourceUrl: batch.sourceUrl || '',
        });
        _mhNotify(`✅ ירד: ${job.filename}${res.bytes ? ` (${(res.bytes / 1048576).toFixed(0)}MB)` : ''}`, 'Moodle Hoarder — וידאו');
      } else {
        batch.failed++;
        batch.errors.push({ filename: job.filename, error: res.error || 'unknown', topic: job.topic || '' });
        await _mhSetStatus({
          kind: 'zoom-videos', state: 'item-error', batchId: batch.id,
          filename: job.filename, error: res.error, total: batch.total, completed: batch.completed, failed: batch.failed,
          remaining: Math.max(0, batch.total - batch.completed - batch.failed), bytes: batch.bytes,
          courseName: batch.courseName || '', sourceUrl: batch.sourceUrl || '',
        });
        _mhNotify(`❌ נכשל: ${job.filename} — ${res.error}`, 'Moodle Hoarder — וידאו');
      }
      await _mhPersistQueue([...inFlight]);
    }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, Math.max(1, _mhDlQueue.length)) }, () => runWorker())
    );
    await _mhClearPersistedQueue();
    if (_mhDlBatch) {
      if (_mhCancelRequested) {
        _mhDlBatch.state = 'cancelled';
        _mhDlBatch.finishedAt = Date.now();
        await _mhSetStatus({
          kind: 'zoom-videos', state: 'cancelled', batchId: _mhDlBatch.id,
          total: _mhDlBatch.total, completed: _mhDlBatch.completed, failed: _mhDlBatch.failed,
          remaining: 0, bytes: _mhDlBatch.bytes, courseName: _mhDlBatch.courseName || '', sourceUrl: _mhDlBatch.sourceUrl || '',
        });
      } else {
        _mhDlBatch.state = 'complete';
        _mhDlBatch.finishedAt = Date.now();
        const status = _mhDlBatch.failed ? (_mhDlBatch.completed ? 'partial' : 'failed') : 'success';
        await _mhSetStatus({
          kind: 'zoom-videos', state: 'complete', batchId: _mhDlBatch.id, status,
          total: _mhDlBatch.total, completed: _mhDlBatch.completed, failed: _mhDlBatch.failed,
          remaining: 0, bytes: _mhDlBatch.bytes, courseName: _mhDlBatch.courseName || '', sourceUrl: _mhDlBatch.sourceUrl || '',
        });
        await _mhAppendHistory({
          type: 'zoom-videos', title: _mhDlBatch.courseName || 'Zoom videos', sourceUrl: _mhDlBatch.sourceUrl || '',
          startedAt: _mhDlBatch.startedAt, finishedAt: _mhDlBatch.finishedAt, status,
          itemCount: _mhDlBatch.total, successCount: _mhDlBatch.completed, failedCount: _mhDlBatch.failed,
          bytes: _mhDlBatch.bytes, files: _mhDlBatch.files.slice(0, 50), errors: _mhDlBatch.errors.slice(0, 20),
        });
      }
    }
    _mhCancelRequested = false;
  } finally {
    _mhDlBusy = false;
    _mhKeepaliveStop();
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'mh-offscreen-progress') {
    // Streaming progress ping from the offscreen doc. Receiving it is the
    // point — each ping resets the MV3 idle timer so the worker survives
    // multi-minute GB downloads. (And if the worker DID die, this ping woke a
    // fresh one, whose boot-time resume picks the persisted queue back up.)
    return;
  }
  if (msg?.type === 'mh-cancel-downloads') {
    _mhCancelRequested = true;
    _mhDlQueue.length = 0;
    _mhClearPersistedQueue();
    sendResponse?.({ ok: true });
    return true;
  }
  if (msg?.type === 'mh-dl-status-query') {
    _mhResumePersistedQueue('popup-status-query');
    sendResponse?.({ busy: _mhDlBusy, queueLength: _mhDlQueue.length });
    return true;
  }
  if (msg?.type === 'mh-download-recs' && Array.isArray(msg.jobs) && msg.jobs.length) {
    const concurrency = Math.max(1, Math.min(3, parseInt(msg.concurrency, 10) || 1));
    console.log('[MH] mh-download-recs received:', msg.jobs.length, 'jobs, concurrency', concurrency);
    _mhEnsureBatch(msg.jobs.length, { courseName: msg.courseName || '', sourceUrl: msg.sourceUrl || '', concurrency });
    for (const job of msg.jobs) {
      _mhDlQueue.push({
        playUrl: job.playUrl, filename: job.filename || 'recording.mp4',
        topic: job.topic || '', date: job.date || '',
      });
    }
    _mhSetStatus({
      kind: 'zoom-videos', state: _mhDlBusy ? 'queued' : 'starting', batchId: _mhDlBatch?.id,
      total: _mhDlBatch?.total || msg.jobs.length, completed: _mhDlBatch?.completed || 0, failed: _mhDlBatch?.failed || 0,
      remaining: _mhDlQueue.length, bytes: _mhDlBatch?.bytes || 0, courseName: _mhDlBatch?.courseName || '', sourceUrl: _mhDlBatch?.sourceUrl || '',
    });
    _mhProcessQueue();
    sendResponse?.({ ok: true, queued: _mhDlQueue.length, total: _mhDlBatch?.total || msg.jobs.length });
    return true;
  }
  if (msg?.type !== 'mh-download-rec' || !msg.playUrl) return;
  console.log('[MH] mh-download-rec received:', msg.filename, msg.playUrl);
  _mhEnsureBatch(1, { courseName: msg.courseName || '', sourceUrl: msg.sourceUrl || '' });
  _mhDlQueue.push({ playUrl: msg.playUrl, filename: msg.filename || 'recording.mp4', topic: msg.topic || '', date: msg.date || '' });
  _mhProcessQueue();
  sendResponse?.({ ok: true, queued: _mhDlQueue.length, total: _mhDlBatch?.total || 1 });
  return true;
});

// If a previous worker instance was killed mid-queue (MV3 idle timeout),
// pick the persisted video queue back up as soon as this instance boots —
// the offscreen progress pings and any extension event will wake us.
_mhResumePersistedQueue('sw-boot');


// ========== Zoom transcript extraction (background service worker) ==========
// Popup resolves share/play URLs, then hands the heavy VTT extraction to this
// worker so closing the popup no longer kills the transcript job.
let _mhTrBusy = false;
let _mhTrCancelRequested = false;
let _mhTrBatch = null;
// Streaming extraction state (v2.10.1): the popup resolves recordings one by
// one and streams each to us the moment its URL is ready, so extraction tabs
// start opening during the scan instead of after it.
let _mhTrQueue = [];          // [{ rec, index }] waiting to be extracted
let _mhTrResults = [];        // results by add-order index
let _mhTrProducerDone = false; // popup signalled no more recordings coming
let _mhTrOpts = null;          // { concurrency, format, sourceUrl, courseName, saveAs, startedAt }

async function _mhSetTrStatus(obj) {
  try { await chrome.storage.local.set({ mhTrStatus: { at: Date.now(), ...obj } }); } catch {}
}

function _mhTrTextBlob(s, type = 'text/plain;charset=utf-8') {
  return new Blob([s], { type });
}

function _mhTrSanitizeFilename(name) {
  if (!name) return '';
  return String(name)
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[_\s]*_[_\s]*/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, 120);
}

function _mhTrTranscriptFileStem(rec) {
  const topic = _mhTrSanitizeFilename(rec.topic || '') || 'recording';
  let dateBit = '';
  if (rec.date) {
    const d = new Date(rec.date);
    if (!isNaN(d.getTime())) {
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, '0');
      const da = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      dateBit = `_${y}-${mo}-${da}_${hh}-${mm}`;
    } else {
      const sanitised = (rec.date || '').replace(/[^\w-]+/g, '_').slice(0, 24);
      if (sanitised) dateBit = `_${sanitised}`;
    }
  }
  return `${topic}${dateBit}`;
}

function _mhTrZipFilename(recordings, isoDate) {
  const topics = (recordings || []).map(r => (r.topic || '').trim()).filter(Boolean);
  if (topics.length) {
    const counts = new Map();
    for (const t of topics) counts.set(t, (counts.get(t) || 0) + 1);
    let dom = null, max = 0;
    for (const [t, c] of counts) if (c > max) { max = c; dom = t; }
    if (dom && max / topics.length >= 0.7) return `${_mhTrSanitizeFilename(dom) || 'zoom'} הקלטות_${isoDate}.zip`;
  }
  return `zoom-recordings_${isoDate}.zip`;
}

function _mhTrHistoryTitle(recordings) {
  const topics = (recordings || []).map(r => (r.topic || '').trim()).filter(Boolean);
  if (!topics.length) return 'Zoom transcripts';
  const counts = new Map();
  for (const t of topics) counts.set(t, (counts.get(t) || 0) + 1);
  let dom = topics[0], max = 0;
  for (const [t, c] of counts) if (c > max) { dom = t; max = c; }
  return topics.length > 1 ? `${dom} — ${topics.length} הקלטות` : dom;
}

function _mhTrVttToCleanText(vtt) {
  if (!vtt) return '';
  const lines = vtt.split(/\r?\n/);
  const out = [];
  let currentStart = null;
  let buffer = [];
  const flushCue = () => {
    if (!buffer.length) return;
    const text = buffer.join(' ').replace(/\s+/g, ' ').trim();
    if (text) out.push(currentStart ? `[${currentStart}] ${text}` : text);
    buffer = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (line === 'WEBVTT' || line.startsWith('WEBVTT')) continue;
    if (line.startsWith('NOTE') || line.startsWith('X-TIMESTAMP-MAP') || line.startsWith('STYLE')) continue;
    if (/^\d+$/.test(line)) continue;
    const tsMatch = line.match(/^(\d{1,2}:\d{2}:\d{2})[.,]\d+\s*-->\s*\d/);
    if (tsMatch) { flushCue(); currentStart = tsMatch[1]; continue; }
    const tsMatch2 = line.match(/^(\d{1,2}:\d{2})[.,]\d+\s*-->\s*\d/);
    if (tsMatch2) { flushCue(); currentStart = tsMatch2[1]; continue; }
    if (!line) { flushCue(); continue; }
    buffer.push(line);
  }
  flushCue();
  return out.join('\n');
}

function _mhTrRecordingsText(data) {
  const lines = [];
  lines.push('Moodle Hoarder — Zoom Recordings');
  lines.push('================================');
  lines.push(`Source: ${data.sourceUrl || '?'}`);
  lines.push(`Date:   ${new Date().toLocaleString('he-IL')}`);
  lines.push(`Found:  ${data.recordings.length} recordings`);
  lines.push('');
  lines.push('=========================================================');
  lines.push('');
  data.recordings.forEach((r, i) => {
    lines.push(`#${i + 1}. ${r.topic || '(no topic)'}`);
    if (r.meetingId) lines.push(`    Meeting ID: ${r.meetingId}`);
    if (r.date) lines.push(`    Date:       ${r.date}`);
    lines.push(`    URL:        ${r.url || '(no URL)'}`);
    lines.push('');
  });
  lines.push('=========================================================');
  lines.push('');
  lines.push(`נמצאו קישורים ל-${data.recordings.filter(r => r.url).length} מתוך ${data.recordings.length} הקלטות.`);
  return lines.join('\r\n');
}

async function _mhTrExtractOne(rec, opts = {}) {
  let tab = null;
  const retry = !!opts.retry;
  const debug = { attempt: opts.attempt || 1, retry, snapshots: [] };
  const INITIAL_SETTLE = retry ? 6500 : 4500;
  const EARLY_BAIL_MS = retry ? 16000 : 12000;
  const HARD_TIMEOUT_MS = retry ? 45000 : 32000;
  try {
    tab = await chrome.tabs.create({ url: rec.url, active: false });
    debug.tabId = tab.id || null;
    await new Promise(r => setTimeout(r, INITIAL_SETTLE));
    await chrome.scripting.executeScript({
      target: { tabId: tab.id }, world: 'MAIN',
      func: () => {
        if (window.__mhVttInstalled) return;
        window.__mhVttInstalled = true;
        window.__mhVtt = null;
        window.__mhVttSeen = [];
        window.__mhInitialHref = location.href;
        const isVtt = (u) => /\/rec\/play\/vtt\b[^?]*\??[^#]*type=transcript/i.test(u || '');
        const remember = (url, source, status, body) => {
          try { window.__mhVttSeen.push({ url: String(url || ''), source, status: status || 0, bytes: body ? body.length : 0, at: Date.now() }); } catch {}
          if (body && body.includes('WEBVTT')) window.__mhVtt = { url, body, source };
        };
        const fetchVtt = async (url, source) => {
          if (!url) return;
          try {
            const res = await fetch(url, { credentials: 'include' });
            const body = await res.clone().text();
            remember(url, source, res.status, body);
          } catch (e) { remember(url, source + ':error:' + String(e), 0, ''); }
        };
        const origOpen = XMLHttpRequest.prototype.open;
        const origSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (method, url) { this.__mhU = url; return origOpen.apply(this, arguments); };
        XMLHttpRequest.prototype.send = function () {
          if (isVtt(this.__mhU)) {
            this.addEventListener('load', () => {
              try { if (this.status === 200) remember(this.__mhU, 'xhr', this.status, this.responseText || ''); } catch {}
            });
          }
          return origSend.apply(this, arguments);
        };
        const origFetch = window.fetch;
        window.fetch = async function (...args) {
          const url = (typeof args[0] === 'string') ? args[0] : (args[0]?.url || '');
          const res = await origFetch.apply(this, args);
          if (isVtt(url)) {
            try { remember(url, 'fetch', res.status, await res.clone().text()); } catch {}
          }
          return res;
        };
        try {
          for (const entry of performance.getEntriesByType('resource')) {
            const url = entry && entry.name;
            if (isVtt(url)) fetchVtt(url, 'performance');
          }
        } catch {}
        window.__mhVttClicked = false;
        // Word-bounded match only: a bare /cc/ substring also matches "Accessibility"
        // (a-CC-essibility), which made this click Zoom's "Accessibility" nav link
        // instead of the transcript toggle and navigate the tab away entirely.
        // "כתוב" (generic "write") was similarly too broad (matches "כתובת"/address).
        const TRANSCRIPT_BTN_RE = /\btranscript\b|\bcaptions?\b|\bcc\b|תמלול|תמליל|כתוביות/i;
        window.__mhClickTranscriptBtn = () => {
          if (window.__mhVttClicked) return true;
          try {
            for (const btn of document.querySelectorAll('button, [role="button"], [aria-label], [title]')) {
              // Never click links: the only safe targets are in-page player controls,
              // and an <a> match can navigate the whole tab away from the recording.
              if (btn.tagName === 'A') continue;
              const txt = ((btn.textContent || '') + ' ' + (btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('title') || '')).toLowerCase();
              if (TRANSCRIPT_BTN_RE.test(txt) && btn.offsetParent !== null) { btn.click(); window.__mhVttClicked = true; return true; }
            }
          } catch {}
          return false;
        };
        window.__mhClickTranscriptBtn();
      },
    });
    const start = Date.now();
    let payload = null;
    let earlyChecked = false;
    while (Date.now() - start < HARD_TIMEOUT_MS) {
      if (_mhTrCancelRequested) return { recording: rec, error: 'cancelled', skipReason: 'cancelled', debug };
      await new Promise(r => setTimeout(r, 600));
      let snap = null;
      try {
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id }, world: 'MAIN',
          func: () => {
            // Retry the click on every poll: the one-shot attempt right after page
            // load can miss a slow-rendering player, and that miss used to be
            // permanent for the whole timeout window.
            if (!window.__mhVtt && typeof window.__mhClickTranscriptBtn === 'function') window.__mhClickTranscriptBtn();
            return {
              vtt: window.__mhVtt || null,
              seen: window.__mhVttSeen || [],
              clicked: !!window.__mhVttClicked,
              // Catches the next "clicked the wrong thing" bug fast: if a stray
              // click ever navigates the tab away from the recording, this flips
              // true instead of silently producing an unexplained timeout.
              navigated: location.href !== window.__mhInitialHref,
              href: location.href,
              uiHints: {
                transcriptClass: !!document.querySelector('[class*="transcript" i]'),
                transcriptDataAttr: !!document.querySelector('[data-test*="transcript" i], [data-testid*="transcript" i]'),
                // No bare aria-label*="CC" check here: that substring match also
                // hits "Accessibility" and made this hint falsely true.
                ccButton: !!document.querySelector('button[aria-label*="transcript" i], button[aria-label*="caption" i]'),
                captionsTrack: !!document.querySelector('track[kind="captions"], track[kind="subtitles"]'),
              },
            };
          },
        });
        snap = result;
        if (snap && debug.snapshots.length < 8) debug.snapshots.push({ seenCount: (snap.seen || []).length, lastSeen: (snap.seen || []).slice(-2), uiHints: snap.uiHints || {}, clicked: !!snap.clicked, navigated: !!snap.navigated, href: snap.href || '' });
      } catch (e) { debug.snapshots.push({ error: String(e) }); }
      if (snap?.vtt?.body) { payload = snap.vtt; break; }
      if (snap?.navigated) {
        return { recording: rec, error: `Tab navigated away from the recording (now at ${snap.href})`, skipReason: 'navigated-away', debug };
      }
      if (!earlyChecked && Date.now() - start >= EARLY_BAIL_MS) {
        earlyChecked = true;
        const hints = snap?.uiHints || {};
        if (!(hints.transcriptClass || hints.transcriptDataAttr || hints.ccButton || hints.captionsTrack)) {
          return { recording: rec, error: `No transcript UI in DOM after ${EARLY_BAIL_MS / 1000}s`, skipReason: 'no-transcript-ui', debug };
        }
      }
    }
    if (payload) return { recording: rec, vtt: payload.body, vttUrl: payload.url, txt: _mhTrVttToCleanText(payload.body), debug };
    return { recording: rec, error: `Timeout: ${HARD_TIMEOUT_MS / 1000}s without transcript`, skipReason: 'timeout', debug };
  } finally {
    if (tab?.id) { try { await chrome.tabs.remove(tab.id); } catch {} }
  }
}

async function _mhTrExtractWithRetry(rec) {
  const attempts = [];
  let first = await _mhTrExtractOne(rec, { attempt: 1 });
  attempts.push({ attempt: 1, ok: !!first.vtt, error: first.error || '', skipReason: first.skipReason || '', debug: first.debug || null });
  if (!first.vtt && /timeout|no-transcript-ui|navigated-away|script|tab/i.test(first.skipReason || first.error || '')) {
    await new Promise(r => setTimeout(r, 1000));
    const second = await _mhTrExtractOne(rec, { attempt: 2, retry: true });
    attempts.push({ attempt: 2, ok: !!second.vtt, error: second.error || '', skipReason: second.skipReason || '', debug: second.debug || null });
    first = second.vtt ? second : { ...first, attempts };
  }
  return { ...first, attempts };
}

// Bucket per-item failure into a short stable key so the popup can show a
// running breakdown (e.g. "4 ללא תמלול ב-Zoom") instead of just "4 נכשלו".
// Order matters: the first match wins.
function _mhTrFailureKey(res) {
  const skip = (res?.skipReason || '').toLowerCase();
  if (skip === 'no-transcript-ui') return 'no-transcript';
  if (skip === 'timeout') return 'timeout';
  if (skip === 'cancelled') return 'cancelled';
  if (skip === 'navigated-away') return 'navigated-away';
  const err = String(res?.error || '').toLowerCase();
  if (/cancel/.test(err)) return 'cancelled';
  if (/timeout|no transcript ui|after \d+s without/.test(err)) return /no transcript/.test(err) ? 'no-transcript' : 'timeout';
  if (/sign in|signin|log ?in|password|denied|forbidden|403|401/.test(err)) return 'auth';
  if (/tab|navigation|executescript|cannot access|script/.test(err)) return 'tab-error';
  return 'other';
}

// ---- Streaming transcript extraction ----
// Producer (popup): _mhTrBegin → _mhTrAdd (per resolved recording) → _mhTrFinish.
// Consumers: `concurrency` workers pull from _mhTrQueue and extract; they wait
// (not exit) while the queue is empty and the producer isn't done yet — which
// is what lets extraction start on recording #1 while the popup is still
// resolving #2..#N. Finalisation (zip + download) is identical to before.
function _mhTrBegin(msg) {
  if (_mhTrBusy) return { ok: false, error: 'transcript job already running' };
  _mhTrBusy = true;
  _mhTrCancelRequested = false;
  _mhTrProducerDone = false;
  _mhTrQueue = [];
  _mhTrResults = [];
  const concurrency = Math.max(1, Math.min(+(msg.concurrency || 3), 3));
  _mhTrOpts = {
    concurrency,
    format: msg.format || 'txt',
    sourceUrl: msg.sourceUrl || '',
    courseName: msg.courseName || '',
    saveAs: !!msg.saveAs,
    startedAt: Date.now(),
  };
  const expected = Math.max(0, +msg.expectedTotal || 0);
  _mhTrBatch = { id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, total: 0, completed: 0, failed: 0, success: 0, startedAt: _mhTrOpts.startedAt, recordings: [], sourceUrl: _mhTrOpts.sourceUrl, courseName: _mhTrOpts.courseName, failureReasons: {} };
  _mhSetTrStatus({ kind: 'zoom-transcripts', state: 'starting', batchId: _mhTrBatch.id, total: expected, completed: 0, failed: 0, success: 0, remaining: expected, concurrency, courseName: _mhTrBatch.courseName, sourceUrl: _mhTrBatch.sourceUrl, failureReasons: {} });
  // Spawn the worker pool; finalise when they all drain.
  Promise.all(Array.from({ length: concurrency }, (_, i) => _mhTrWorker(i + 1))).then(_mhTrFinalize);
  return { ok: true, started: true };
}

function _mhTrAdd(msg) {
  if (!_mhTrBusy) return { ok: false, error: 'no active transcript job' };
  const rec = msg.recording;
  if (!rec || !rec.url) return { ok: false, error: 'no url' };
  const index = _mhTrBatch.total;
  _mhTrBatch.total++;
  _mhTrBatch.recordings[index] = rec;
  _mhTrResults[index] = undefined;
  _mhTrQueue.push({ rec, index });
  _mhSetTrStatus({ kind: 'zoom-transcripts', state: 'running', batchId: _mhTrBatch.id, total: _mhTrBatch.total, completed: _mhTrBatch.completed, failed: _mhTrBatch.failed, success: _mhTrBatch.success, remaining: _mhTrBatch.total - _mhTrBatch.completed, concurrency: _mhTrOpts.concurrency, courseName: _mhTrBatch.courseName, sourceUrl: _mhTrBatch.sourceUrl, failureReasons: { ..._mhTrBatch.failureReasons } });
  return { ok: true };
}

function _mhTrFinish(msg) {
  if (!_mhTrBusy) return { ok: false, error: 'no active transcript job' };
  if (msg.courseName) { _mhTrBatch.courseName = msg.courseName; _mhTrOpts.courseName = msg.courseName; }
  if (Array.isArray(msg.recordings) && msg.recordings.length) _mhTrOpts.orderedRecordings = msg.recordings;
  _mhTrProducerDone = true;
  return { ok: true };
}

async function _mhTrWorker(workerId) {
  const concurrency = _mhTrOpts.concurrency;
  while (!_mhTrCancelRequested) {
    if (!_mhTrQueue.length) {
      if (_mhTrProducerDone) return;
      // Idle wait for the producer to resolve the next recording. The popup's
      // incoming add-messages are runtime events that keep this worker alive.
      await new Promise(r => setTimeout(r, 250));
      continue;
    }
    const { rec, index } = _mhTrQueue.shift();
    await _mhSetTrStatus({ kind: 'zoom-transcripts', state: 'running', batchId: _mhTrBatch.id, currentIndex: index + 1, total: _mhTrBatch.total, completed: _mhTrBatch.completed, failed: _mhTrBatch.failed, success: _mhTrBatch.success, remaining: _mhTrBatch.total - _mhTrBatch.completed, filename: rec.topic || rec.url, concurrency, workerId, courseName: _mhTrBatch.courseName, sourceUrl: _mhTrBatch.sourceUrl });
    let res;
    try { res = await _mhTrExtractWithRetry(rec); }
    catch (e) { res = { recording: rec, error: String(e), attempts: [] }; }
    _mhTrResults[index] = res;
    if (res.vtt) {
      _mhTrBatch.success++;
    } else {
      _mhTrBatch.failed++;
      const key = _mhTrFailureKey(res);
      _mhTrBatch.failureReasons[key] = (_mhTrBatch.failureReasons[key] || 0) + 1;
    }
    _mhTrBatch.completed++;
    await _mhSetTrStatus({ kind: 'zoom-transcripts', state: res.vtt ? 'item-done' : 'item-error', batchId: _mhTrBatch.id, currentIndex: index + 1, total: _mhTrBatch.total, completed: _mhTrBatch.completed, failed: _mhTrBatch.failed, success: _mhTrBatch.success, remaining: _mhTrBatch.total - _mhTrBatch.completed, filename: rec.topic || rec.url, error: res.error || '', skipReason: res.skipReason || '', failureReasons: { ..._mhTrBatch.failureReasons }, concurrency, courseName: _mhTrBatch.courseName, sourceUrl: _mhTrBatch.sourceUrl });
  }
}

async function _mhTrFinalize() {
  const opts = _mhTrOpts || {};
  const concurrency = opts.concurrency || 1;
  const fmt = opts.format || 'txt';
  const results = _mhTrResults.filter(Boolean);
  const recordings = results.map(t => t.recording);
  try {
    if (_mhTrCancelRequested) {
      await _mhSetTrStatus({ kind: 'zoom-transcripts', state: 'cancelled', batchId: _mhTrBatch.id, total: _mhTrBatch.total, completed: _mhTrBatch.completed, failed: _mhTrBatch.failed, success: _mhTrBatch.success, remaining: 0, failureReasons: { ..._mhTrBatch.failureReasons }, concurrency, courseName: _mhTrBatch.courseName, sourceUrl: _mhTrBatch.sourceUrl });
      return;
    }
    if (!results.length) {
      await _mhSetTrStatus({ kind: 'zoom-transcripts', state: 'complete', batchId: _mhTrBatch.id, status: 'failed', total: 0, completed: 0, failed: 0, success: 0, remaining: 0, failureReasons: { ..._mhTrBatch.failureReasons }, concurrency, courseName: _mhTrBatch.courseName, sourceUrl: _mhTrBatch.sourceUrl });
      return;
    }
    const files = [];
    files.push({ path: 'הקלטות.txt', text: '﻿' + _mhTrRecordingsText({ recordings, sourceUrl: opts.sourceUrl || '' }), type: 'text/plain;charset=utf-8' });
    const summary = [];
    summary.push('Moodle Hoarder — Zoom Transcripts');
    summary.push('===================================');
    summary.push(`Captured at: ${new Date().toISOString()}`);
    summary.push(`Total recordings: ${recordings.length}`);
    summary.push(`With transcript: ${results.filter(t => t?.vtt).length}`);
    summary.push(`Failed: ${results.filter(t => !t?.vtt).length}`);
    summary.push(`Concurrency: ${concurrency}`);
    summary.push(`Format: ${fmt}`);
    summary.push('');
    for (const tres of results) {
      const baseName = _mhTrTranscriptFileStem(tres.recording || {});
      if (tres.vtt) {
        if (fmt !== 'txt') files.push({ path: `${baseName}.vtt`, text: tres.vtt, type: 'text/vtt;charset=utf-8' });
        if (fmt !== 'vtt') files.push({ path: `${baseName}.txt`, text: '﻿' + tres.txt, type: 'text/plain;charset=utf-8' });
        summary.push(`✓ ${baseName}  (VTT ${tres.vtt.length}B, TXT ${tres.txt.length}B)`);
      } else {
        summary.push(`✗ ${baseName}  — ${tres.error || 'unknown'}`);
      }
    }
    const okT = results.filter(t => t?.vtt).length;
    const transcriptDebug = { schema: 'moodle-hoarder.zoom-transcripts-debug.v1', capturedAt: new Date().toISOString(), sourceUrl: opts.sourceUrl || '', transcriptCount: recordings.length, successCount: okT, failedCount: recordings.length - okT, concurrency, format: fmt, results: results.map(t => ({ recording: t.recording, ok: !!t.vtt, vttUrl: t.vttUrl || '', vttBytes: t.vtt ? t.vtt.length : 0, txtBytes: t.txt ? t.txt.length : 0, error: t.error || '', skipReason: t.skipReason || '', attempts: t.attempts || [], debug: t.debug || null })) };
    files.push({ path: '_status.txt', text: '﻿' + summary.join('\r\n'), type: 'text/plain;charset=utf-8' });
    files.push({ path: '_debug.json', text: JSON.stringify(transcriptDebug, null, 2), type: 'application/json;charset=utf-8' });
    const zipResp = await _mhOffscreenBuildZip(files);
    if (!zipResp?.ok) throw new Error('offscreen zip failed: ' + (zipResp?.error || 'unknown'));
    const zipSize = zipResp.size || 0;
    const url = zipResp.blobUrl;
    const date = new Date().toISOString().slice(0, 10);
    const zipName = _mhTrZipFilename(recordings, date);
    await chrome.downloads.download({ url, filename: zipName, saveAs: !!opts.saveAs });
    setTimeout(() => { try { chrome.runtime.sendMessage({ type: 'mh-offscreen-revoke', blobUrl: url }); } catch {} }, 60_000);
    const status = okT === recordings.length ? 'success' : (okT ? 'partial' : 'failed');
    await _mhSetTrStatus({ kind: 'zoom-transcripts', state: 'complete', batchId: _mhTrBatch.id, status, total: recordings.length, completed: recordings.length, failed: recordings.length - okT, success: okT, remaining: 0, filename: zipName, bytes: zipSize, failureReasons: { ..._mhTrBatch.failureReasons }, concurrency, courseName: _mhTrBatch.courseName, sourceUrl: _mhTrBatch.sourceUrl });
    await _mhAppendHistory({ type: 'zoom-links', title: _mhTrHistoryTitle(recordings), sourceUrl: opts.sourceUrl || '', startedAt: opts.startedAt, finishedAt: Date.now(), status, itemCount: recordings.length, successCount: okT, failedCount: recordings.length - okT, bytes: zipSize, filename: zipName });
    _mhNotify(`Zoom תמלילים: חולצו ${okT}/${recordings.length}. ${zipName}`, 'Moodle Hoarder — Zoom');
  } catch (e) {
    await _mhSetTrStatus({ kind: 'zoom-transcripts', state: 'error', batchId: _mhTrBatch.id, error: String(e), total: _mhTrBatch.total, completed: _mhTrBatch.completed, failed: _mhTrBatch.failed, success: _mhTrBatch.success, remaining: Math.max(0, _mhTrBatch.total - _mhTrBatch.completed), failureReasons: { ..._mhTrBatch.failureReasons }, concurrency, courseName: _mhTrBatch.courseName, sourceUrl: _mhTrBatch.sourceUrl });
    _mhNotify('שגיאה בחילוץ תמלילים: ' + String(e), 'Moodle Hoarder — Zoom');
  } finally {
    _mhTrBusy = false;
    _mhTrCancelRequested = false;
    _mhTrProducerDone = false;
    _mhTrQueue = [];
  }
}

// Backwards-compatible one-shot entry: begin → add all → finish. Used as the
// popup's fallback when streaming can't start.
async function _mhStartTranscriptJob(msg) {
  const recordings = (msg.recordings || []).filter(r => r && r.url);
  if (!recordings.length) return { ok: false, error: 'no recordings with URLs' };
  const begin = _mhTrBegin({ ...msg, expectedTotal: recordings.length });
  if (!begin.ok) return begin;
  for (const rec of recordings) _mhTrAdd({ recording: rec });
  _mhTrFinish({ recordings, courseName: msg.courseName });
  return { ok: true, started: true, total: recordings.length, concurrency: _mhTrOpts.concurrency };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'mh-cancel-transcripts') {
    _mhTrCancelRequested = true;
    sendResponse?.({ ok: true });
    return true;
  }
  if (msg?.type === 'mh-tr-status-query') {
    sendResponse?.({ busy: _mhTrBusy, batch: _mhTrBatch });
    return true;
  }
  if (msg?.type === 'mh-extract-transcripts') {
    _mhStartTranscriptJob(msg).then(sendResponse).catch(e => sendResponse?.({ ok: false, error: String(e) }));
    return true;
  }
  if (msg?.type === 'mh-extract-transcripts-begin') {
    try { sendResponse?.(_mhTrBegin(msg)); } catch (e) { sendResponse?.({ ok: false, error: String(e) }); }
    return true;
  }
  if (msg?.type === 'mh-extract-transcripts-add') {
    try { sendResponse?.(_mhTrAdd(msg)); } catch (e) { sendResponse?.({ ok: false, error: String(e) }); }
    return true;
  }
  if (msg?.type === 'mh-extract-transcripts-finish') {
    try { sendResponse?.(_mhTrFinish(msg)); } catch (e) { sendResponse?.({ ok: false, error: String(e) }); }
    return true;
  }
});

// Liveness port for the streaming transcript producer (the popup). While the
// popup is resolving + streaming recordings it holds this port open. If it
// closes BEFORE sending 'finish' (user closed the popup mid-scan), we finalise
// with whatever already arrived instead of leaving the job hung as busy.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'mh-tr-producer') return;
  port.onDisconnect.addListener(() => {
    if (_mhTrBusy && !_mhTrProducerDone) _mhTrFinish({});
  });
});

function resolveMoodleUrl(url) {
  if (/\/mod\/resource\/view\.php/.test(url)) {
    return url + (url.includes('?') ? '&' : '?') + 'redirect=1';
  }
  const m = url.match(/\/mod\/folder\/view\.php\?(?:[^#]*&)?id=(\d+)/);
  if (m) {
    const u = new URL(url);
    return `${u.origin}/mod/folder/download_folder.php?id=${m[1]}`;
  }
  return url;
}
