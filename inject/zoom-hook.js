// Runs inside Zoom's own pages (MAIN world) while a job is active, and listens
// to the answers Zoom sends its player. It recognises data by its content (a
// field that names a transcript, a body that starts with WEBVTT), not by the
// layout of the page or the exact address, because those are what keep changing.
(() => {
  'use strict';
  if (window.__mhZoomHook) return;

  const s = { info: null, vtts: [], mp4s: [], recUrls: [] };
  const push = (list, v, max = 40) => { if (v && !list.includes(v) && list.length < max) list.push(v); };
  const abs = (u) => { try { return new URL(u, location.href).href; } catch { return ''; } };
  const TRANSCRIPT_KEY = /^(?:transcript|audioTranscript|transcription)(?:File)?(?:Url|Path|Link)$/i;
  const CC_KEY = /^(?:cc|caption|captions|closedCaption|subtitle|subtitles)(?:File)?(?:Url|Path|Link)$/i;

  // Walks any JSON answer. `found` collects what this one answer contained.
  function walk(node, found, depth = 0) {
    if (!node || depth > 9 || found.n++ > 6000) return;
    if (Array.isArray(node)) { for (const x of node) walk(x, found, depth + 1); return; }
    for (const [k, v] of Object.entries(node)) {
      if (TRANSCRIPT_KEY.test(k) || CC_KEY.test(k)) found.named = true; // it has a place for one, even if empty
      if (typeof v === 'string') {
        if (!v) continue;
        if (TRANSCRIPT_KEY.test(k)) found.transcriptUrl = found.transcriptUrl || abs(v);
        else if (CC_KEY.test(k)) found.ccUrl = found.ccUrl || abs(v);
        else if (/^https?:.*\.mp4(?:[?#]|$)/i.test(v)) found.mp4.push({ key: k, url: v });
        if (/\/rec(?:ording)?\/(?:share|play)\/[\w.%-]{10,}/.test(v) && v.length < 3000) push(s.recUrls, abs(v));
      } else if (v && typeof v === 'object') walk(v, found, depth + 1);
      else if (typeof v === 'number' && /^(?:fileStartTime|recordingStartTime|clipStartTime)$/.test(k) && v > 1e12) found.startEpoch = found.startEpoch || v;
      if (/^(?:viewMp4Url|shareMp4Url|viewMp4WithshareUrl|transcriptUrl|ccUrl|viewResolvtions)$/i.test(k)) found.isInfo = true;
      if (k === 'viewResolvtions' || k === 'shareResolvtions') found[k] = v;
    }
  }
  function inspectJson(obj) {
    const f = { n: 0, transcriptUrl: '', ccUrl: '', mp4: [], startEpoch: 0, isInfo: false, named: false };
    walk(obj, f);
    for (const m of f.mp4) push(s.mp4s, m.url);
    if (f.isInfo || f.transcriptUrl || f.ccUrl) {
      const old = s.info || {};
      s.info = { ...old, ...f, transcriptUrl: f.transcriptUrl || old.transcriptUrl || '', ccUrl: f.ccUrl || old.ccUrl || '', mp4: f.mp4.length ? f.mp4 : old.mp4 || [], named: f.named || !!old.named };
      delete s.info.n;
    }
  }
  function inspectBody(url, type, body) {
    if (typeof body !== 'string' || body.length < 8) return;
    const start = body.slice(0, 64).replace(/^\ufeff/, '').trimStart();
    if (start.startsWith('WEBVTT')) {
      if (s.vtts.length < 8 && !s.vtts.some((v) => v.body === body)) s.vtts.push({ url: abs(url), body, kind: /type=cc\b|caption/i.test(url) ? 'cc' : /chapter/i.test(url) ? 'chapter' : 'transcript' });
    } else if (body.length < 8e6 && (start[0] === '{' || start[0] === '[')) {
      try { inspectJson(JSON.parse(body)); } catch {}
    }
  }
  const noteMedia = (u) => { if (/^https?:.*\.mp4(?:[?#]|$)/i.test(u || '')) push(s.mp4s, u); };
  // A real cue, not just "-->": that also ends every HTML comment.
  const isVtt = (b) => !/^\s*</.test(b) && (/^\ufeff?\s*WEBVTT/.test(b) || /\d{2}:\d{2}[.,]\d{3}\s*-->/.test(b));
  const texty = (ct) => !/video|audio|image|font|octet-stream|javascript|css/i.test(ct || '');

  const realFetch = window.fetch;
  window.fetch = async function (...args) {
    const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || String(args[0] || '');
    noteMedia(url);
    const res = await realFetch.apply(this, args);
    try { if (res.ok && texty(res.headers.get('content-type'))) res.clone().text().then((b) => inspectBody(res.url || url, '', b), () => {}); } catch {}
    return res;
  };
  const realOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    noteMedia(String(url));
    this.addEventListener('load', () => {
      try {
        if (this.status < 200 || this.status >= 300) return;
        if (this.responseType === '' || this.responseType === 'text') inspectBody(String(url), '', this.responseText);
        else if (this.responseType === 'json' && this.response) inspectJson(this.response);
      } catch {}
    });
    return realOpen.apply(this, arguments);
  };

  function scanDom() {
    for (const v of document.querySelectorAll('video, source')) noteMedia(v.currentSrc || v.src || v.getAttribute('src'));
    try { if (window.__data__) inspectJson(window.__data__); } catch {}
  }

  // Cues the browser already parsed, if the player uses plain <track>s.
  function trackVtt() {
    const clock = (t) => new Date(t * 1000).toISOString().slice(11, 23);
    for (const v of document.querySelectorAll('video')) for (const t of v.textTracks || []) {
      if (!/captions|subtitles/.test(t.kind)) continue;
      if (t.mode === 'disabled') t.mode = 'hidden';
      if (t.cues?.length > 3) return 'WEBVTT\n\n' + [...t.cues].map((c) => `${clock(c.startTime)} --> ${clock(c.endTime)}\n${c.text}\n`).join('\n');
    }
    return '';
  }

  const visible = (el) => el && el.offsetParent !== null;
  let transcriptClicked = false;
  function clickTranscript() {
    if (transcriptClicked) return true;
    // Whole words only: a loose "cc" also matches "A-cc-essibility", whose
    // link leads out of the recording. For the same reason, never click links.
    const re = /\btranscript\b|\bcaptions?\b|\bcc\b|תמלול|תמליל|כתוביות/i;
    for (const el of document.querySelectorAll('button, [role="button"], [role="tab"], [aria-label], [title]')) {
      if (el.tagName === 'A' || !visible(el)) continue;
      const text = `${(el.textContent || '').slice(0, 80)} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`;
      if (re.test(text) && text.length < 200) { el.click(); transcriptClicked = true; return true; }
    }
    return false;
  }
  // video:start
  function clickPlay() {
    const sels = ['.play-control', '.zm-control-button-play', 'button.play-button', '[aria-label="Play" i]', '[aria-label="הפעל" i]', '[title="Play" i]', '.center-play-btn', '.vjs-play-control', '.lti-recording-item-play-media', '[class*="play-media"]', 'div[role="button"][aria-label*="play" i]'];
    for (const sel of sels) { const el = document.querySelector(sel); if (el && !el.disabled) { el.click(); return true; } }
    for (const b of document.querySelectorAll('button')) if (/^(?:play|הפעל)$/i.test((b.textContent || '').trim())) { b.click(); return true; }
    for (const v of document.querySelectorAll('video')) { v.muted = true; v.play?.().catch(() => {}); }
    return false;
  }
  // video:end

  window.__mhZoomHook = {
    state() {
      scanDom();
      const text = (document.body?.innerText || '').slice(0, 4000);
      const pass = document.querySelector('input[type="password"]:not([hidden]), #password_form, input[name="recording_passcode" i], #passcode');
      return {
        href: location.href, ready: document.readyState, info: s.info, vtts: s.vtts, mp4s: s.mp4s, transcriptClicked,
        passcode: visible(pass) && !/\/signin|\/login/i.test(location.pathname),
        signin: /\/(?:signin|login|saml)\b/i.test(location.pathname),
        gone: /recording (?:does not exist|has been deleted|is unavailable|cannot be found)|no longer available|this recording has expired|ההקלטה (?:אינה קיימת|לא קיימת|נמחקה|אינה זמינה)/i.test(text),
      };
    },
    recUrlCount: () => s.recUrls.length,
    takeRecUrls() { const u = s.recUrls; s.recUrls = []; return u; },
    async pull(url) {
      try {
        const res = await realFetch(url, { credentials: 'include' });
        const body = res.ok ? await res.text() : '';
        return isVtt(body) ? { ok: true, body } : { ok: false, status: res.status };
      } catch (e) { return { ok: false, error: String(e) }; }
    },
    trackVtt, clickTranscript,
    clickPlay, // video-only
  };
})();
