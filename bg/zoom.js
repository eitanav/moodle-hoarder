// Zoom jobs: transcripts, videos, or just the links. Everything runs in the
// service worker, so closing the popup changes nothing. Every step is written
// to storage, so a worker that Chrome stopped picks up where it was.
(function (MH) {
  'use strict';
  const { on, setJob, getJob, notify, appendHistory, askOffscreen, saveUrl, strings, sleep, MHError, sanitizeFilename, zoomList, zoomPlayer } = MH;

  const active = {}; // key -> { ctl }
  let resolverBusy = false;
  const pendingKey = (key) => `mhZoomPending_${key}`;
  const savePending = (key, p) => chrome.storage.local.set({ [pendingKey(key)]: p });

  // Hand-over between the stages, so the second starts while the first runs.
  function channel() {
    const items = [], waiting = [];
    let closed = false;
    return {
      push(x) { const w = waiting.shift(); if (w) w(x); else items.push(x); },
      close() { closed = true; for (const w of waiting.splice(0)) w(null); },
      next() { return items.length ? Promise.resolve(items.shift()) : closed ? Promise.resolve(null) : new Promise((r) => waiting.push(r)); },
    };
  }
  async function workers(n, ch, signal, fn) {
    await Promise.all(Array.from({ length: n }, async () => {
      for (let x; !signal.aborted && (x = await ch.next());) await fn(x);
    }));
  }

  function stem(rec) {
    const date = MH.dateStamp(rec.date) || sanitizeFilename(rec.date, 24);
    return `${sanitizeFilename(rec.topic, 80) || 'recording'}${date ? `_${date}` : ''}${rec.part ? `_part${rec.part}` : ''}`;
  }
  function jobTitle(recs) {
    const d = MH.dominant(recs.map((r) => r.topic));
    return d.share >= 0.7 ? d.value : '';
  }

  // ----- Page cover -----
  // The tab clicks through the list by itself; a click from the user in the
  // middle would send it to the wrong recording. Removes itself if we vanish.
  function pageCover(text) {
    const ID = 'mh-zoom-cover';
    let el = document.getElementById(ID);
    clearTimeout(window.__mhCoverTimer);
    if (!text) { el?.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = ID;
      el.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:progress';
      const root = el.attachShadow({ mode: 'open' });
      root.innerHTML = '<style>div{position:absolute;inset-inline:0;top:20px;margin:auto;width:fit-content;max-width:min(440px,90vw);padding:14px 20px;border-radius:10px;border-top:3px solid #F98012;background:#282828;color:#fff;font:500 15px/1.5 "Segoe UI",Arial,sans-serif;box-shadow:0 12px 40px #0006;text-align:center}</style><div role="status"></div>';
      document.documentElement.append(el);
    }
    const box = el.shadowRoot.querySelector('div');
    box.textContent = text;
    box.dir = /[א-ת]/.test(text) ? 'rtl' : 'ltr';
    window.__mhCoverTimer = setTimeout(() => el.remove(), 90000);
  }
  const cover = (tabId, frameId, text) => chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func: pageCover, args: [text || ''] }).catch(() => {});

  // ----- Stage 1: addresses -----
  const URL_CACHE = 'mhZoomUrls', URL_AGE = 2 * 3600 * 1000;
  const partId = (rec, n) => `${rec.id}|p${n}`;
  async function resolveAll(p, signal, onReady, report) {
    const cache = (await chrome.storage.session.get(URL_CACHE))[URL_CACHE] || {};
    const need = [];
    for (const rec of p.recs) {
      if (rec.status !== 'waiting') continue;
      const hit = cache[rec.id];
      if (!rec.url && hit && Date.now() - hit.at < URL_AGE) rec.url = hit.url;
      if (rec.url || rec.ready) await onReady(rec); else need.push(rec);
    }
    if (!need.length) return;
    if (p.tabId == null) { for (const r of need) { r.error = 'interrupted'; await onReady(r); } return; }
    if (resolverBusy) throw new MHError('resolver-busy');
    resolverBusy = true;
    const { t } = await strings();
    await setJob(p.key, { resolving: true }); // the tab is ours until this ends
    try {
      await zoomList.resolveUrls(p.tabId, p.frameId, need, {
        signal,
        onProgress: ({ index, total }) => { cover(p.tabId, p.frameId, t('zoom.cover', { i: index, n: total })); report({ resolved: index, toResolve: total }); },
        onResolved: async (rec) => {
          if (rec.url && !rec.more?.length) { cache[rec.id] = { url: rec.url, at: Date.now() }; await chrome.storage.session.set({ [URL_CACHE]: cache }); }
          // A recording that was stopped and started again: every part is a file.
          const parts = (rec.more || []).map((url, i) => ({ ...rec, id: partId(rec, i + 2), part: i + 2, url, more: undefined }));
          if (parts.length) { delete rec.more; rec.parts = parts.length + 1; p.recs.splice(p.recs.indexOf(rec) + 1, 0, ...parts); }
          for (const r of [rec, ...parts]) await onReady(r);
        },
      });
    } finally {
      resolverBusy = false;
      await setJob(p.key, { resolving: false });
      await cover(p.tabId, p.frameId, '');
    }
  }

  // ----- Job frame -----
  const RUN = { transcripts: runTranscripts, links: runLinks };
  RUN.videos = runVideos; // video-only
  async function start(key, mode, m) {
    if (!RUN[mode]) return { ok: false, error: 'unsupported' };
    if (active[key]) return { ok: false, error: 'busy' };
    if (resolverBusy) return { ok: false, error: 'resolver-busy' };
    const { settings } = await strings();
    const p = {
      id: MH.randomId(), key, mode, local: !!m.local, tabId: m.tabId, frameId: m.frameId ?? 0, pageUrl: m.pageUrl || '', startedAt: Date.now(),
      format: settings.transcriptFormats, keep: settings.examHighlights !== false,
      parallel: clamp(mode === 'videos' ? settings.videoConcurrency : settings.transcriptConcurrency, 1, 3),
      recs: m.recordings.map(({ id, nth, page, topic, meetingId, date, duration, url }) => ({ id, nth, page, topic, meetingId, date, duration, url: zoomList.isRecUrl(url) ? url : '', status: 'waiting', error: '' })),
    };
    await savePending(key, p);
    run(p);
    return { ok: true };
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, parseInt(v, 10) || lo));

  async function run(p) {
    const ctl = new AbortController();
    active[p.key] = { ctl };
    const release = MH.hold(p.key);
    const counts = () => ({ done: p.recs.filter((r) => r.status !== 'waiting').length, failed: p.recs.filter((r) => r.status === 'failed').length, total: p.recs.length });
    const report = (patch) => (ctl.signal.aborted ? undefined : setJob(p.key, { ...counts(), ...patch }));
    try {
      await setJob(p.key, { id: p.id, kind: p.mode, state: 'running', phase: 'resolve', startedAt: p.startedAt, title: jobTitle(p.recs), current: '', message: '', reasons: {}, bytes: 0, resolved: 0, toResolve: 0, ...counts() }, { fresh: true });
      const finish = await RUN[p.mode](p, ctl.signal, report);
      if (ctl.signal.aborted) throw new MHError('cancelled');
      const reasons = {};
      for (const r of p.recs) if (r.status === 'failed') reasons[r.error || 'other'] = (reasons[r.error || 'other'] || 0) + 1;
      const c = counts(), noTranscript = p.key === 'transcripts' && p.mode === 'transcripts' ? await MH.localAfterTranscripts?.(p) : 0;
      await setJob(p.key, { ...c, ...finish, noTranscript, state: 'done', phase: '', current: '', reasons, finishedAt: Date.now() });
      const { t } = await strings();
      notify(t(`notif.${p.mode}.done`, { ok: c.total - c.failed, n: c.total }));
      await appendHistory({
        type: p.mode === 'videos' ? 'zoom-videos' : 'zoom-links', title: jobTitle(p.recs) || 'Zoom', sourceUrl: p.pageUrl, startedAt: p.startedAt,
        status: !c.failed ? 'success' : c.failed < c.total ? 'partial' : 'failed', itemCount: c.total, successCount: c.total - c.failed, failedCount: c.failed, bytes: finish.bytes || 0, filename: finish.filename || '',
      });
      await chrome.storage.local.remove(pendingKey(p.key));
    } catch (e) {
      const cancelled = ctl.signal.aborted || e.code === 'cancelled', paused = cancelled && !!active[p.key]?.paused;
      if (!cancelled) console.error('[MH] zoom', e);
      await setJob(p.key, { ...counts(), state: paused ? 'paused' : cancelled ? 'cancelled' : 'error', current: '', message: cancelled ? '' : e.code || e.message, finishedAt: Date.now() });
      if (!cancelled) { const { t, lang } = await strings(); notify(t('notif.zoom.failed', { error: reasonText(lang, e.code || e.message) })); }
      if (!paused) await chrome.storage.local.remove(pendingKey(p.key));
    } finally {
      ctl.abort();
      release();
      delete active[p.key];
      if (p.key === 'transcripts') await dropTemp();
      if (p.key === 'videos') zoomPlayer.clearReferer(); // video-only
    }
  }

  // Did the link lead to another recording? Only when the file began days away
  // from the listed date and on the date of another one that was picked. An odd
  // date alone proves nothing, and must not cost the user a good transcript.
  function checkDate(p, rec, info) {
    const off = (r) => { const d = MH.parseDate(r.date); return d && info?.startEpoch ? Math.abs(info.startEpoch - d) / 3600e3 : NaN; };
    if (!(off(rec) > 36) || !p.recs.some((r) => r !== rec && off(r) < 14)) return;
    rec.url = '';
    throw new MHError('mismatch', `listed ${rec.date}, file ${new Date(info.startEpoch).toISOString()}`);
  }

  // ----- Transcripts -----
  // Someone who turned the exam page off keeps nothing; rows are marked so that
  // what they kept earlier stays. A job that can still go on needs its texts.
  async function dropTemp() {
    if (active.transcripts || ['running', 'paused', 'interrupted'].includes((await getJob('transcripts'))?.state)) return;
    for (const r of await MH.idb.all('transcripts').catch(() => [])) if (r.temp) await MH.idb.del('transcripts', r.id).catch(() => {});
  }
  async function runTranscripts(p, signal, report) {
    const ch = channel();
    const trails = {};
    const kept = (id) => MH.idb.get('transcripts', id).catch(() => null);
    const settle = async (rec, error) => {
      rec.status = error ? 'failed' : 'done'; rec.error = error || '';
      await savePending(p.key, p);
      const reasons = {};
      for (const r of p.recs) if (r.status === 'failed') reasons[r.error] = (reasons[r.error] || 0) + 1;
      await report({ reasons });
    };
    const extract = async (rec) => {
      if (rec.error) return settle(rec, rec.error);
      if (rec.ready) return settle(rec); // kept from an earlier run
      await report({ phase: 'extract', current: rec.date || rec.topic });
      try {
        let got;
        try { got = await zoomPlayer.getTranscript(rec, signal); } catch (e) {
          if (e.code !== 'timeout') throw e;
          await MH.abortableSleep(1500, signal);
          got = await zoomPlayer.getTranscript(rec, signal);
        }
        checkDate(p, rec, got.info);
        const old = await kept(rec.id); // the user's marks outlive a second download
        await MH.idb.put('transcripts', { ...(old?.stars && { stars: old.stars }), ...(old?.hidden && { hidden: old.hidden }), ...(old?.review && { review: old.review }), id: rec.id, topic: rec.topic, date: rec.date, duration: rec.duration, url: rec.url, parts: rec.parts, startEpoch: got.info?.startEpoch || 0, text: got.vtt, source: 'zoom', at: Date.now(), via: got.via, ...(p.keep || (old && !old.temp) ? {} : { temp: true }) });
        await settle(rec);
      } catch (e) {
        if (signal.aborted) return;
        trails[rec.id] = e.trail || [e.message];
        await settle(rec, e.code || 'other');
      }
    };
    for (const rec of [...p.recs]) {
      const row = await kept(rec.id);
      if (rec.status === 'done' && !row) rec.status = 'waiting'; // the daily clean-up took it
      let whole = !!row;
      if (rec.status === 'waiting' && row?.parts > 1 && !p.recs.some((r) => r.id === partId(rec, 2))) {
        // Several parts: all of them from the last time, or all of them again.
        const parts = [];
        for (let n = 2; n <= row.parts; n++) {
          const r = await kept(partId(rec, n));
          if (r) parts.push({ ...rec, id: r.id, part: n, url: r.url, ready: true });
        }
        whole = parts.length === row.parts - 1;
        if (whole) p.recs.splice(p.recs.indexOf(rec) + 1, 0, ...parts);
      }
      if (rec.status === 'waiting') rec.ready = whole;
      if (whole && row.url && !rec.url) rec.url = row.url; // for the list of links
    }
    const consume = workers(p.parallel, ch, signal, extract);
    signal.addEventListener('abort', () => ch.close(), { once: true });
    try { await resolveAll(p, signal, async (rec) => { await savePending(p.key, p); ch.push(rec); }, report); } finally { ch.close(); }
    await consume;
    if (signal.aborted) throw new MHError('cancelled');

    await report({ phase: 'zip', current: '' });
    const { t, lang, settings } = await strings(), rules = await MH.examOptions(), campus = MH.campus.resolve(await MH.campus.last(), settings);
    const files = [], used = new Set(), marked = [];
    for (const rec of p.recs) {
      if (rec.status !== 'done') continue;
      const row = await MH.idb.get('transcripts', rec.id);
      if (!row) continue;
      const cues = MH.parseTranscript(row.text);
      const base = MH.uniquePath(used, `${stem(rec)}.txt`).slice(0, -4);
      if (p.format !== 'vtt') files.push({ path: `${base}.txt`, text: '\ufeff' + MH.toReadableText(cues) });
      if (p.format !== 'txt') files.push({ path: `${base}.vtt`, text: row.text, type: 'text/vtt;charset=utf-8' });
      if (settings.exportMarkdown) files.push({ path: `${base}.md`, type: 'text/markdown;charset=utf-8', text: MH.toMarkdownText(cues, { title: rec.topic || base, about: [rec.date, rec.duration].filter(Boolean).join(' · '), url: rec.url }) });
      const highlights = MH.findHighlights(cues, rules);
      if (highlights.length) marked.push({ ...row, highlights });
    }
    const ok = files.length;
    if (!ok) {
      if (p.recs.some((r) => r.url)) await saveLinks(p, t);
      return { found: 0 };
    }
    if (marked.length && p.keep) files.unshift({ path: `${t('hl.filename')}.html`, text: MH.highlightsDoc(marked, { lang, t, campus }), type: 'text/html;charset=utf-8' });
    files.push({ path: `${t('zoom.links.filename')}.txt`, text: '\ufeff' + linksText(p, t) });
    if (Object.keys(trails).length) {
      files.push({ path: '_debug.json', type: 'application/json', text: JSON.stringify({ schema: 'moodle-hoarder.zoom-transcripts-debug.v2', version: chrome.runtime.getManifest().version, at: new Date().toISOString(), failed: p.recs.filter((r) => r.status === 'failed').map((r) => ({ topic: r.topic, date: r.date, error: r.error, tried: trails[r.id] || [] })) }, null, 2) });
    }
    const zip = await askOffscreen({ type: 'zip-text', files });
    if (!zip.ok) throw new Error(zip.error);
    const filename = `${sanitizeFilename(jobTitle(p.recs)) || 'zoom'} - ${t('zoom.transcripts.filename')}_${MH.isoDate()}.zip`;
    await saveNow({ url: zip.blobUrl, filename });
    return { filename, bytes: zip.size, highlights: marked.reduce((n, r) => n + r.highlights.filter((h) => h.category !== 'skip').length, 0) };
  }

  // Done means on the disk: Chrome accepts a download before that.
  async function saveNow({ url, filename }) {
    const { settings } = await strings();
    let r = await saveUrl({ url, filename, saveAs: settings.saveAs, label: filename });
    if (r.ok) r = await r.done;
    if (!r.ok) throw new MHError(r.cancelled ? 'cancelled' : /NO_SPACE/.test(r.error) ? 'disk' : 'save', r.error);
  }

  // ----- Links -----
  function linksText(p, t) {
    return [`Moodle Hoarder - ${t('zoom.links.filename')}`, '', ...p.recs.flatMap((r, i) => [`${i + 1}. ${r.topic || ''}`, [r.date, r.duration].filter(Boolean).join('  ·  '), r.url || `(${t('zerr.' + (r.error || 'no-link'))})`, ''])].join('\r\n');
  }
  async function saveLinks(p, t) {
    const filename = `${sanitizeFilename(jobTitle(p.recs)) || 'zoom'} - ${t('zoom.links.filename')}_${MH.isoDate()}.txt`;
    await saveNow({ url: MH.textUrl(linksText(p, t)), filename });
    return filename;
  }
  async function runLinks(p, signal, report) {
    await resolveAll(p, signal, async (rec) => { rec.status = rec.url ? 'done' : 'failed'; await savePending(p.key, p); await report({ current: rec.date || rec.topic }); }, report);
    if (signal.aborted) throw new MHError('cancelled');
    if (!p.recs.some((r) => r.url)) return {};
    const { t } = await strings();
    return { filename: await saveLinks(p, t) };
  }

  // ----- Videos -----
  // The store version has none of this: a lecturer can forbid downloading a
  // recording in Zoom, and nothing dependable tells an extension that.
  // video:start
  const progress = new Map(); // key -> { received, size }
  async function runVideos(p, signal, report) {
    const toCapture = channel(), toDownload = channel();
    const seen = new Set();
    let bytes = 0;
    progress.clear();
    const settle = async (rec, error) => { rec.status = error ? 'failed' : 'done'; rec.error = error || ''; rec.signed = ''; await savePending(p.key, p); await report({ bytes }); };

    // Zoom's video links stay valid for hours without a login, while the login
    // from Moodle does not. So take all of them now, download after.
    const capture = async (rec) => {
      if (rec.error) return settle(rec, rec.error);
      await report({ phase: 'capture', current: rec.date || rec.topic });
      try {
        const got = await zoomPlayer.getVideo(rec, signal);
        checkDate(p, rec, got.info);
        rec.signed = got.url;
        // Not its place in the list: the parts of a recording are added in the
        // middle, and one video would be taken for another.
        rec.key = rec.key || MH.randomId();
        const file = new URL(rec.signed).pathname;
        if (seen.has(file)) return settle(rec, 'duplicate'); // better to say so than to save one video under two names
        seen.add(file);
        await savePending(p.key, p);
        toDownload.push(rec);
      } catch (e) { if (!signal.aborted) await settle(rec, e.code || 'other'); }
    };
    const download = async (rec) => {
      await report({ phase: 'download', current: rec.date || rec.topic });
      const attempt = async () => {
        await zoomPlayer.setReferer(new URL(rec.url).origin);
        return askOffscreen({ type: 'video', key: rec.key, url: rec.signed });
      };
      let r = await attempt();
      if (!r.ok && ['http', 'expired', 'changed'].includes(r.code) && !signal.aborted) {
        try { rec.signed = (await zoomPlayer.getVideo(rec, signal, { skipDirect: true })).url; r = await attempt(); } catch (e) { r = { ok: false, code: e.code }; }
      }
      progress.delete(rec.key);
      if (signal.aborted) return;
      if (!r.ok) return settle(rec, r.code || 'other');
      const saved = await saveUrl({ url: r.blobUrl, filename: `${stem(rec)}.mp4`, label: rec.topic });
      const done = saved.ok ? await saved.done : saved;
      if (done.ok) bytes += r.size;
      await settle(rec, done.ok ? '' : 'save');
    };
    signal.addEventListener('abort', () => { toCapture.close(); toDownload.close(); askOffscreen({ type: 'video-cancel' }); }, { once: true });
    const capturing = workers(1, toCapture, signal, capture).finally(() => toDownload.close());
    const downloading = workers(p.parallel, toDownload, signal, download);
    try { await resolveAll(p, signal, async (rec) => { await savePending(p.key, p); toCapture.push(rec); }, report); } finally { toCapture.close(); }
    await Promise.all([capturing, downloading]);
    return { bytes };
  }
  on('off-video-progress', async (m) => {
    if (MH.localVideoProgress?.(m)) return;
    if (!active.videos) return; // a restarted worker re-joins through resume()
    progress.set(m.key, { received: m.received, size: m.size });
    const list = [...progress.values()];
    await setJob('videos', { received: list.reduce((n, x) => n + x.received, 0), size: list.every((x) => x.size) ? list.reduce((n, x) => n + x.size, 0) : 0, parallel: list.length });
  });
  // video:end

  // ----- Messages -----
  on('mh-zoom-start', (m) => start(m.mode === 'videos' ? 'videos' : 'transcripts', m.mode, m));
  on('mh-zoom-cancel', async (m) => {
    if (active[m.key]) active[m.key].ctl.abort();
    else { await chrome.storage.local.remove(pendingKey(m.key)); await setJob(m.key, { state: 'cancelled', finishedAt: Date.now() }); }
  });
  on('mh-zoom-pause', (m) => { const job = active[m.key]; if (job) { job.paused = true; job.ctl.abort(); } return { ok: !!job }; });
  on('mh-zoom-resume', (m) => resume(m.key));

  // Continue a job whose worker is gone. Recordings whose address was never
  // read cannot be continued unless the Zoom tab is still open.
  async function resume(key) {
    if (active[key]) return { ok: false, error: 'busy' };
    const p = (await chrome.storage.local.get(pendingKey(key)))[pendingKey(key)];
    if (!p) return { ok: false, error: 'nothing to resume' };
    // The other job is reading addresses, and two cannot share the list.
    if (resolverBusy && p.recs.some((r) => r.status === 'waiting' && !r.url)) return { ok: false, error: 'resolver-busy' };
    if (p.tabId != null && !(await chrome.tabs.get(p.tabId).catch(() => null))) p.tabId = null;
    run(p);
    return { ok: true };
  }
  async function resumeRunning() {
    await zoomPlayer.closeLeftovers();
    for (const key of ['transcripts', 'videos']) if ((await getJob(key))?.state === 'running') await resume(key);
  }

  Object.assign(MH, { resumeZoomJobs: resumeRunning, zoomStem: stem, channel, dropTempTranscripts: dropTemp });
})(self.MH = self.MH || {});
