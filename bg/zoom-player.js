// From a recording's address to its transcript and video address.
// Three ways, fastest first; each covers a different kind of Zoom change:
//   1. direct  - ask Zoom's player API ourselves, without opening a tab.
//   2. listen  - open the player in a background tab and read the answers Zoom
//                sends it (inject/zoom-hook.js).
//   3. buttons - press "transcript" / "play" in that tab, as a person would.
(function (MH) {
  'use strict';
  const { sleep, MHError, fetchRetry, isVtt } = MH;

  const isZoom = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && (x.hostname === 'zoom.us' || x.hostname.endsWith('.zoom.us')); } catch { return false; } };
  const field = (html, name) => html.match(new RegExp(`["']?\\b${name}["']?\\s*:\\s*["']([^"']+)["']`))?.[1] || '';

  async function get(url, signal) {
    const res = await fetchRetry(url, {}, { signal, retries: 1, timeoutMs: 20000 });
    if (!res.ok) throw new MHError('http', `HTTP ${res.status}`);
    return { url: res.url, text: await MH.bodyText(res) };
  }

  // A player page: its data block, or the reason there is none.
  function readPage({ url, text }) {
    if (/\/(?:signin|login|saml)\b/i.test(new URL(url).pathname)) throw new MHError('signin');
    if (/id=["']password_form["']/.test(text)) throw new MHError('passcode');
    const at = text.search(/window\.__data__\s*=/);
    return at < 0 ? '' : text.slice(at, at + 200000);
  }

  function toInfo(r) {
    const mp4 = ['viewMp4WithshareUrl', 'shareMp4Url', 'viewMp4Url'].filter((k) => r[k]).map((key) => ({ key, url: r[key] }));
    if (!mp4.length && !('transcriptUrl' in r) && !('ccUrl' in r) && !r.recording) return null;
    return {
      transcriptUrl: r.transcriptUrl || '', ccUrl: r.ccUrl || '', mp4,
      viewResolvtions: r.viewResolvtions, shareResolvtions: r.shareResolvtions,
      startEpoch: r.fileStartTime > 1e12 ? r.fileStartTime : 0, isInfo: true, named: 'transcriptUrl' in r || 'ccUrl' in r,
    };
  }

  async function direct(recUrl, signal) {
    const origin = new URL(recUrl).origin;
    let url = recUrl;
    let query = '';
    let data = readPage(await get(url, signal));
    if (/\/share\//.test(new URL(recUrl).pathname)) {
      const meetingId = field(data, 'meetingId');
      if (!meetingId) throw new MHError('changed', 'no meetingId');
      const share = JSON.parse((await get(`${origin}/nws/recording/1.0/play/share-info/${encodeURIComponent(meetingId)}`, signal)).text);
      if (!share?.result?.redirectUrl) throw new MHError('changed', 'no redirectUrl');
      url = new URL(share.result.redirectUrl, origin).href;
      if (!isZoom(url)) throw new MHError('changed', 'unexpected redirect');
      data = readPage(await get(url, signal));
      query = '?continueMode=true';
    }
    const fileId = field(data, 'fileId');
    if (!fileId) throw new MHError('changed', 'no fileId');
    const answer = JSON.parse((await get(`${origin}/nws/recording/1.0/play/info/${encodeURIComponent(fileId)}${query}`, signal)).text);
    const info = answer?.result && toInfo(answer.result);
    if (!info) throw new MHError('changed', 'no play info');
    return { info, base: origin + '/', playUrl: url };
  }

  // The hook has to be in place before Zoom's own code runs, so it is
  // registered as a content script, only for as long as jobs are running.
  const HOOK_ID = 'mh-zoom-hook';
  let users = 0, registering = Promise.resolve();
  function useHook() {
    users++;
    registering = registering.then(async () => {
      if ((await chrome.scripting.getRegisteredContentScripts({ ids: [HOOK_ID] })).length) return;
      await chrome.scripting.registerContentScripts([{ id: HOOK_ID, js: ['inject/zoom-hook.js'], matches: ['https://zoom.us/rec/*', 'https://*.zoom.us/rec/*', 'https://*.zoom.us/recording/*'], runAt: 'document_start', world: 'MAIN', persistAcrossSessions: false }]);
    }).catch((e) => console.warn('[MH] hook registration', e));
    return () => {
      if (--users > 0) return;
      registering = registering.then(async () => { if (!users) await chrome.scripting.unregisterContentScripts({ ids: [HOOK_ID] }); }).catch(() => {});
    };
  }

  async function inPlayer(url, signal, fn) {
    const drop = useHook();
    await registering;
    let tabId = null;
    try {
      tabId = (await chrome.tabs.create({ url, active: false })).id;
      await noteTab(tabId, true);
      // A tab nobody is meant to hear.
      chrome.tabs.update(tabId, { muted: true }).catch(() => {});
      // injectImmediately: otherwise Chrome waits for the page to finish loading,
      // and a page that stalls half way would hold everything up.
      const ask = async (method, args) => {
        try {
          const exec = (func, a = []) => chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', injectImmediately: true, func, args: a });
          let [r] = await exec(async (m, a) => (window.__mhZoomHook ? { v: await window.__mhZoomHook[m](...a) } : null), [method, args]);
          if (!r?.result) {
            await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', injectImmediately: true, files: ['inject/zoom-hook.js'] });
            [r] = await exec(async (m, a) => ({ v: await window.__mhZoomHook[m](...a) }), [method, args]);
          }
          return r?.result?.v;
        } catch { return undefined; } // mid-navigation, or an error page
      };
      const call = (method, ...args) => Promise.race([ask(method, args), MH.abortableSleep(method === 'pull' ? 35000 : 12000, signal)]);
      return await fn(call);
    } finally {
      drop();
      if (tabId != null) { await chrome.tabs.remove(tabId).catch(() => {}); await noteTab(tabId, false); }
    }
  }
  // Our own tabs, so that those of a worker Chrome stopped can still be closed.
  const TABS = 'mhPlayerTabs';
  let tabsChain = Promise.resolve();
  const noteTab = (id, open) => (tabsChain = tabsChain.then(async () => {
    const list = (await chrome.storage.session.get(TABS))[TABS] || [];
    await chrome.storage.session.set({ [TABS]: open ? [...list, id] : list.filter((x) => x !== id) });
  }).catch(() => {}));
  async function closeLeftovers() {
    const list = (await chrome.storage.session.get(TABS))[TABS] || [];
    for (const id of list) { await chrome.tabs.remove(id).catch(() => {}); await noteTab(id, false); }
  }

  function throwIfBlocked(st) {
    if (st.signin) throw new MHError('signin');
    if (st.passcode) throw new MHError('passcode');
    if (st.gone) throw new MHError('gone');
  }

  // ----- Transcript -----
  // Returns { vtt, info, via }. Throws MHError: no-transcript | passcode |
  // signin | gone | timeout | cancelled.
  async function getTranscript(rec, signal) {
    const trail = []; // what was tried, for the diagnostics file
    try {
      const { info, base } = await direct(rec.url, signal);
      const urls = [info.transcriptUrl, info.ccUrl].filter(Boolean).map((u) => new URL(u, base).href).filter(isZoom);
      // Final only if Zoom has a place for it and left it empty. Otherwise the
      // field may have a new name, which the player page will show.
      if (!urls.length) throw new MHError(info.named ? 'no-transcript' : 'changed', 'no transcript field');
      for (const u of urls) {
        const vtt = (await get(u, signal)).text;
        if (isVtt(vtt)) return { vtt, info, via: 'direct' };
        trail.push('direct: empty transcript');
      }
    } catch (e) {
      if (['cancelled', 'no-transcript', 'passcode'].includes(e.code)) throw e;
      trail.push(`direct: ${e.message}`);
    }

    try {
      return await inPlayer(rec.url, signal, async (call) => {
        const start = Date.now(), age = () => Date.now() - start;
        const pulled = new Set();
        let lastState = null, infoAt = 0;
        while (age() < 45000) {
          if (signal?.aborted) throw new MHError('cancelled');
          await sleep(500);
          const st = await call('state');
          if (!st) continue;
          lastState = st;
          throwIfBlocked(st);
          const got = st.vtts.find((v) => v.kind === 'transcript') || (age() > 8000 && st.vtts.find((v) => v.kind === 'cc'));
          if (got) return { vtt: got.body, info: st.info, via: 'listen' };
          if (st.info) {
            infoAt = infoAt || Date.now();
            for (const u of [st.info.transcriptUrl, st.info.ccUrl]) {
              if (!u || pulled.has(u) || !isZoom(u)) continue;
              pulled.add(u);
              const r = await call('pull', u);
              if (r?.ok) return { vtt: r.body, info: st.info, via: 'listen' };
              trail.push(`pull: ${r?.status || r?.error || 'failed'}`);
            }
            // Zoom described this recording completely and named no transcript.
            if (st.info.isInfo && !st.info.transcriptUrl && !st.info.ccUrl && Date.now() - infoAt > (st.info.named ? 5000 : 14000)) throw new MHError('no-transcript');
          }
          if (age() > 6000) {
            await call('clickTranscript');
            const vtt = await call('trackVtt');
            if (isVtt(vtt)) return { vtt, info: st.info, via: 'track' };
          }
          if (age() > 25000 && !st.transcriptClicked && !st.info) throw new MHError(st.ready === 'complete' ? 'no-transcript' : 'timeout');
        }
        trail.push(`page: ${lastState ? new URL(lastState.href).pathname.split('/').slice(0, 3).join('/') : 'never answered'}`);
        throw new MHError('timeout');
      });
    } catch (e) { e.trail = trail; throw e; }
  }

  // video:start
  // ----- Video -----
  // Screen share with camera is the lecture as students saw it, so it wins;
  // otherwise the largest picture.
  function bestVideo(info, extra = []) {
    const area = (u, res) => {
      if (Array.isArray(res) && res.length === 2) return res[0] * res[1];
      let s = u; try { s = decodeURIComponent(u); } catch {}
      const m = s.match(/(\d{3,4})x(\d{3,4})/);
      return m ? m[1] * m[2] : 0;
    };
    const list = [
      ...(info?.mp4 || []).map((m) => ({ url: m.url, first: /viewMp4WithShareUrl/i.test(m.key), area: area(m.url, info[/share/i.test(m.key) ? 'shareResolvtions' : 'viewResolvtions']) })),
      ...extra.map((url) => ({ url, first: false, area: area(url) })),
    ].filter((c) => isZoom(c.url));
    list.sort((a, b) => b.first - a.first || b.area - a.area);
    return list[0]?.url || '';
  }

  async function getVideo(rec, signal, { skipDirect = false } = {}) {
    if (!skipDirect) {
      try {
        const { info } = await direct(rec.url, signal);
        const url = bestVideo(info);
        if (url) return { url, info, via: 'direct' };
      } catch (e) { if (['cancelled', 'passcode'].includes(e.code)) throw e; }
    }
    return inPlayer(rec.url, signal, async (call) => {
      const start = Date.now(), age = () => Date.now() - start;
      let clicked = 0, firstSeen = 0;
      while (age() < 40000) {
        if (signal?.aborted) throw new MHError('cancelled');
        await sleep(500);
        const st = await call('state');
        if (!st) continue;
        throwIfBlocked(st);
        const url = bestVideo(st.info, st.mp4s);
        if (url) {
          firstSeen = firstSeen || Date.now();
          // Give the player a moment to list every version before choosing.
          if (st.info?.mp4?.length || Date.now() - firstSeen > 4000) return { url, info: st.info, via: 'listen' };
        }
        if (age() > 3500 * (clicked + 1) && clicked < 4) { clicked++; await call('clickPlay'); }
      }
      throw new MHError('no-video');
    });
  }

  // Some of Zoom's video servers refuse a request without the account's own
  // address as Referer, and fetch() may not set that header itself.
  const RULE_ID = 9021;
  let ruleOrigin = '';
  async function setReferer(origin) {
    if (ruleOrigin === origin) return;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [RULE_ID],
      addRules: [{
        id: RULE_ID, priority: 1,
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: origin + '/' }, { header: 'origin', operation: 'set', value: origin }] },
        condition: { urlFilter: '||ssrweb.zoom.us', initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest'] },
      }],
    });
    ruleOrigin = origin;
  }
  async function clearReferer() {
    ruleOrigin = '';
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE_ID] }).catch(() => {});
  }
  // video:end

  MH.zoomPlayer = { getTranscript, closeLeftovers };
  Object.assign(MH.zoomPlayer, { getVideo, setReferer, clearReferer }); // video-only
})(self.MH = self.MH || {});
