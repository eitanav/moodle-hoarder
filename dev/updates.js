// Development version only: the store build leaves this folder out.
// An unpacked extension is not updated by Chrome, so this compares the version
// with the repository's manifest and can ask the native host to pull the files.
(function (MH) {
  'use strict';
  const MANIFEST = 'https://raw.githubusercontent.com/eitanav/moodle-hoarder/main/manifest.json';
  const KEY = 'updateCheck', EVERY = 6 * 3600 * 1000;
  const current = chrome.runtime.getManifest().version;

  function compare(a, b) {
    const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return Math.sign(d); }
    return 0;
  }
  async function check(force = false) {
    const cache = (await chrome.storage.local.get(KEY))[KEY] || {};
    let latest = cache.latestVersion;
    if (force || !latest || Date.now() - cache.lastCheckedAt > EVERY) {
      const res = await fetch(`${MANIFEST}?cb=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      latest = (await res.json()).version;
      await chrome.storage.local.set({ [KEY]: { latestVersion: latest, lastCheckedAt: Date.now() } });
    }
    return { latest, newer: compare(latest, current) > 0 };
  }
  async function pull() {
    try { return (await chrome.runtime.sendNativeMessage('com.moodle_hoarder.updater', { cmd: 'update' })) || { ok: false, error: 'no answer' }; } catch (e) { return { ok: false, missing: true, error: e.message }; }
  }
  // "New version" line with one button that updates and then reloads.
  function banner(latest) {
    const { h } = MH;
    const text = h('span', { style: 'flex:1' }, t('dev.update', { v: latest }));
    const btn = h('button', { class: 'btn small', onclick: async () => {
      if (btn.dataset.ready) return chrome.runtime.reload();
      btn.disabled = true; text.textContent = t('dev.update.running');
      const r = await pull();
      btn.disabled = false;
      text.textContent = r.ok ? t(r.updated === false ? 'dev.update.latest' : 'dev.update.done') : r.missing ? t('dev.update.nohost') : t('dev.update.failed', { error: r.error });
      if (r.ok) { btn.dataset.ready = '1'; btn.textContent = t('dev.update.reload'); }
    } }, t('dev.update.run'));
    return h('div', { style: 'display:flex;align-items:center;gap:10px;padding:9px 14px;background:var(--amber-soft);font-size:13px' }, text, btn);
  }
  MH.updates = { check, banner, compare };
})(self.MH = self.MH || {});
