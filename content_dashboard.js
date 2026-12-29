// Moodle dashboard (/my/): a "hide" button on every deadline, and a small bar
// that brings hidden ones back. Hidden ids are shared with the popup.
(function () {
  'use strict';
  const { findRows, rowId, rowContainer, dayLabel, titleEl, TIMELINE_SEL, EVENT_SEL } = MH.deadlines;
  const KEY = 'hiddenDeadlines';
  let hidden = new Set(), showHidden = false, bar = null, observer = null;

  const CSS = `
.mh-row-controls{display:inline-flex;margin-inline-start:10px;vertical-align:middle}
.mh-btn{border:1px solid #cfc7da;border-radius:7px;background:#fff;color:#4b4358;padding:2px 10px;font:500 12px/1.6 inherit;font-family:inherit;cursor:pointer;white-space:nowrap}
.mh-btn:hover{border-color:#c2264b;color:#c2264b}.mh-btn:focus-visible{outline:2px solid #c2264b;outline-offset:2px}
.mh-bar{display:flex;align-items:center;gap:8px;margin:8px 0;padding:8px 14px;border:1px solid #e3dcea;border-inline-start:4px solid #c2264b;border-radius:9px;background:#faf8fc;color:#2a2433;font-size:13px}
.mh-bar span{flex:1}
[data-mh-off="hide"]{display:none!important}
[data-mh-off="show"]{opacity:.5!important}`;

  const quiet = (fn) => { observer?.disconnect(); try { fn(); } finally { observer?.observe(document.body, { childList: true, subtree: true }); } };
  const save = () => chrome.storage.local.set({ [KEY]: [...hidden] }).catch(() => {});

  function render() {
    quiet(() => {
      const labels = new Map(); // day heading -> is any event under it still visible
      const known = new Set();
      for (const row of findRows()) {
        const id = rowId(row);
        known.add(id);
        const off = hidden.has(id);
        const box = rowContainer(row);
        if (off) box.dataset.mhOff = showHidden ? 'show' : 'hide'; else delete box.dataset.mhOff;
        const label = dayLabel(box);
        if (label) labels.set(label, labels.get(label) || !off || showHidden);

        let btn = row.querySelector('.mh-btn');
        if (!btn) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'mh-btn';
          const wrap = document.createElement('span');
          wrap.className = 'mh-row-controls';
          wrap.append(btn);
          // After the title, not inside it, so the title stays clean.
          const title = titleEl(row) || row.querySelector('a[href*="/mod/"]');
          if (title) title.after(wrap); else row.append(wrap);
          btn.addEventListener('click', (e) => {
            e.preventDefault(); e.stopPropagation();
            const now = rowId(row);
            if (!hidden.delete(now)) hidden.add(now);
            save(); render();
          });
        }
        const text = t(off ? 'dash.unhide' : 'dash.hide');
        if (btn.textContent !== text) { btn.textContent = text; btn.title = t(off ? 'dash.unhide.title' : 'dash.hide.title'); }
      }
      for (const [label, visible] of labels) if (visible) delete label.dataset.mhOff; else label.dataset.mhOff = 'hide';
      renderBar([...hidden].filter((id) => known.has(id)).length);
    });
  }

  function renderBar(n) {
    if (!n) { bar?.remove(); bar = null; if (!hidden.size) showHidden = false; return; }
    if (!bar || !bar.isConnected) {
      const list = document.querySelector(TIMELINE_SEL);
      const first = document.querySelector(EVENT_SEL);
      if (!list && !first) return;
      bar = document.createElement('div');
      bar.className = 'mh-bar';
      bar.append(document.createElement('span'), button(() => { showHidden = !showHidden; render(); }), button(() => {
        if (!confirm(t('dash.clear.all.confirm', { n: hidden.size }))) return;
        hidden.clear(); showHidden = false; save(); render();
      }));
      if (list) list.prepend(bar); else first.parentElement.before(bar);
    }
    const [label, toggle, clear] = bar.children;
    label.textContent = t('dash.count.hidden', { n });
    toggle.textContent = t(showHidden ? 'dash.hide.again' : 'dash.show.hidden');
    clear.textContent = t('dash.clear.all');
  }
  function button(fn) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'mh-btn';
    b.addEventListener('click', fn);
    return b;
  }

  (async () => {
    const settings = await getSettings();
    applyLanguage(resolveLanguage(settings.uiLanguage, document.documentElement.lang), { document: false });
    hidden = new Set((await chrome.storage.local.get(KEY))[KEY] || []);
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    let timer = null;
    observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(render, 150); });
    render();
    chrome.storage.onChanged.addListener((c, area) => {
      if (area === 'local' && c[KEY]) { hidden = new Set(c[KEY].newValue || []); render(); }
    });
  })();
})();
