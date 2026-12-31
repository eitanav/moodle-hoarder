// Service-worker plumbing shared by every background job: status that the
// popup can render, history, notifications, saving blobs, the offscreen page.
(function (MH) {
  'use strict';
  const { randomId } = MH;

  // ----- Settings and language -----
  async function strings() {
    const settings = await getSettings();
    const lang = resolveLanguage(settings.uiLanguage, (await chrome.storage.local.get('mhLastLang')).mhLastLang);
    return { settings, lang, t: (key, vars) => translate(lang, key, vars) };
  }

  // ----- Job status -----
  // One record per job kind, in storage, so any page can show it and it
  // survives a worker restart: course | transcripts | videos | ai | local.
  const JOB_KEYS = ['course', 'transcripts', 'videos', 'ai', 'local'];
  const jobs = {};
  const storageKey = (key) => `mhJob_${key}`;
  const loaded = chrome.storage.local.get(JOB_KEYS.map(storageKey)).then((s) => {
    for (const k of JOB_KEYS) if (!jobs[k]) jobs[k] = s[storageKey(k)] || null;
  }).catch(() => {});

  async function setJob(key, patch, { fresh = false } = {}) {
    await loaded;
    jobs[key] = { ...(fresh ? {} : jobs[key]), ...patch, updatedAt: Date.now() };
    await chrome.storage.local.set({ [storageKey(key)]: jobs[key] });
    return jobs[key];
  }
  async function getJob(key) { await loaded; return jobs[key]; }

  async function markInterrupted(only) {
    await loaded;
    for (const k of only ? [only] : JOB_KEYS) if (jobs[k]?.state === 'running') await setJob(k, { state: 'interrupted', finishedAt: Date.now(), current: '' });
  }

  // ----- Keeping the worker alive while something runs -----
  const holders = new Set();
  let timer = null;
  function hold(name) {
    holders.add(name);
    if (!timer) timer = setInterval(() => { chrome.runtime.getPlatformInfo().catch(() => {}); }, 20000);
    return () => { holders.delete(name); if (!holders.size && timer) { clearInterval(timer); timer = null; } };
  }

  function notify(message, title = 'Moodle Hoarder') {
    chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title, message: String(message).slice(0, 300) }).catch(() => {});
  }

  const HISTORY_KEY = 'downloadHistory';
  let historyChain = Promise.resolve(); // two jobs finishing together must not overwrite each other
  function appendHistory(entry) {
    historyChain = historyChain.then(async () => {
      const list = (await chrome.storage.local.get(HISTORY_KEY))[HISTORY_KEY];
      await chrome.storage.local.set({ [HISTORY_KEY]: [{ id: randomId(), finishedAt: Date.now(), ...entry }, ...(Array.isArray(list) ? list : [])].slice(0, 200) });
    }).catch((e) => console.warn('[MH] history', e));
    return historyChain;
  }

  // ----- Offscreen page -----
  let creating = null;
  async function ensureOffscreen() {
    if (await chrome.offscreen.hasDocument()) return;
    creating = creating || chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS', 'DOM_PARSER'],
      justification: 'Reads the course pages the user picked, downloads the files and packs them into a ZIP.',
    }).catch((e) => { if (!/single offscreen/i.test(String(e))) throw e; }).finally(() => { creating = null; });
    await creating;
  }
  async function askOffscreen(msg) {
    for (let attempt = 0; ; attempt++) {
      await ensureOffscreen();
      try {
        const r = await chrome.runtime.sendMessage({ ...msg, to: 'offscreen' });
        if (r) return r;
      } catch (e) { if (attempt >= 4) return { error: String(e?.message || e) }; }
      if (attempt >= 4) return { error: 'offscreen page did not answer' };
      await MH.sleep(200 * (attempt + 1)); // its scripts may still be loading
    }
  }

  // ----- Cleaning up -----
  // Partial downloads hold copies of course files, so they go after two days
  // even if the user never downloads again.
  const CLEAN = 'mh-clean';
  async function cleanUp() {
    await MH.idb.deleteOlderThan('checkpoints', Date.now() - 2 * 864e5).catch(() => {});
    await loaded;
    if (JOB_KEYS.some((k) => jobs[k]?.state === 'running')) return;
    await MH.dropTempTranscripts?.();
    try {
      const dir = await navigator.storage.getDirectory();
      if (!(await chrome.offscreen.hasDocument())) for await (const name of dir.keys()) if (/^(?:video|part)_/.test(name)) await dir.removeEntry(name).catch(() => {});
    } catch {}
  }
  async function scheduleCleanUp() {
    if (!(await chrome.alarms.get(CLEAN))) await chrome.alarms.create(CLEAN, { delayInMinutes: 60, periodInMinutes: 1440 });
    await cleanUp();
  }
  chrome.alarms.onAlarm.addListener((a) => { if (a.name === CLEAN) cleanUp(); });

  // ----- Saving -----
  // Which blob belongs to which download, so it can be released (and a disk
  // error reported) even if the worker restarted in between.
  const SAVES = 'mhSaves';
  const waiters = new Map(); // downloadId -> resolve
  let savesChain = Promise.resolve();
  const editSaves = (fn) => (savesChain = savesChain.then(async () => {
    const saves = (await chrome.storage.session.get(SAVES))[SAVES] || {};
    const out = fn(saves);
    await chrome.storage.session.set({ [SAVES]: saves });
    return out;
  }).catch(() => {}));

  // Resolves once Chrome accepted the download: { ok, id, done } where `done`
  // resolves to { ok, cancelled, error, bytes } when the file is on disk.
  // `then` = { kind, ... } is handed to afterSave[kind] at that point, also when
  // the worker restarted in between.
  const afterSave = {};
  async function saveUrl({ url, filename, saveAs = false, label = '', then }) {
    const { settings } = await strings();
    try {
      const id = await chrome.downloads.download({ url, ...(filename ? { filename: MH.withSubfolder(settings.downloadSubfolder, filename) } : {}), saveAs, conflictAction: 'uniquify' });
      const done = new Promise((resolve) => waiters.set(id, resolve));
      await editSaves((s) => { s[id] = { url, label, then }; });
      // It may have finished before the waiter was registered.
      const [item] = await chrome.downloads.search({ id });
      if (item && item.state !== 'in_progress') settle(id, item.state === 'complete', item.error);
      return { ok: true, id, done };
    } catch (e) {
      const error = String(e?.message || e);
      if (url.startsWith('blob:')) release(url);
      return { ok: false, cancelled: /cancel/i.test(error), error };
    }
  }
  const release = (blobUrl) => chrome.runtime.sendMessage({ to: 'offscreen', type: 'revoke', blobUrl }).catch(() => {});

  async function settle(id, ok, error) {
    const entry = await editSaves((s) => { const e = s[id]; delete s[id]; return e; });
    const resolve = waiters.get(id);
    waiters.delete(id);
    if (!entry && !resolve) return;
    if (entry?.url?.startsWith('blob:')) release(entry.url);
    let bytes = 0;
    try { bytes = (await chrome.downloads.search({ id }))[0]?.fileSize || 0; } catch {}
    const result = { ok, cancelled: /USER_CANCELED/.test(error || ''), error: error || '', bytes };
    if (entry?.then) await afterSave[entry.then.kind](entry.then, { ...result, url: entry.url }).catch((e) => console.error('[MH] after save', e));
    else if (!ok && !resolve && !result.cancelled) {
      const { t } = await strings();
      notify(t('notif.save.failed', { name: entry?.label || '', error: error || '' }));
    }
    resolve?.(result);
  }
  chrome.downloads.onChanged.addListener((d) => {
    if (d.state?.current === 'complete') settle(d.id, true);
    else if (d.state?.current === 'interrupted') settle(d.id, false, d.error?.current || 'interrupted');
  });

  // Small text files need no offscreen page.
  const textUrl = (text, type = 'text/plain') => `data:${type};charset=utf-8,${encodeURIComponent('\ufeff' + text)}`;

  // ----- Message routing -----
  // Handlers return a value or a promise; long work must not be awaited here,
  // because Chrome stops a worker whose single event runs over five minutes.
  const handlers = {};
  const FROM_PAGES = ['mh-page', 'mh-news-check']; // all that inject/moodle-page.js and content_dashboard.js have to say
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.to === 'offscreen' || sender.id !== chrome.runtime.id || !(MH.site.fromUs(sender) || FROM_PAGES.includes(msg.type))) return;
    const fn = handlers[msg.type];
    if (!fn) return;
    Promise.resolve().then(() => fn(msg, sender)).then(
      (r) => sendResponse(r === undefined ? { ok: true } : r),
      (e) => { console.error('[MH]', msg.type, e); sendResponse({ ok: false, error: String(e?.message || e) }); },
    );
    return true;
  });
  const on = (type, fn) => { handlers[type] = fn; };

  Object.assign(MH, { strings, setJob, getJob, markInterrupted, hold, notify, appendHistory, ensureOffscreen, askOffscreen, saveUrl, afterSave, textUrl, scheduleCleanUp, cleanUp, on });
})(self.MH = self.MH || {});
