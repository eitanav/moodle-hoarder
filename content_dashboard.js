// Moodle dashboard (/my/): a "hide" button on every deadline, and a small bar
// that brings hidden ones back. Hidden ids are shared with the popup.
(function () {
  'use strict';
  if (self.mhDashboard) return; // added to an open page, and again by Chrome
  self.mhDashboard = true;
  const { linkId, findRows, rowId, rowContainer, dayLabel, titleEl, TIMELINE_SEL, EVENT_SEL } = MH.deadlines;
  const KEY = MH.site.key('hiddenDeadlines', location.href);
  let hidden = new Set(), showHidden = false, bar = null, observer = null;

  // The colours are properties of our own elements only, so nothing here can
  // change how Moodle looks. Moodle has no dark mode, so neither has this.
  const css = (campus) => `.mh-bar,.mh-row-controls{${MH.campus.colours(campus)}}
.mh-row-controls{display:inline-flex;margin-inline-start:8px;vertical-align:middle}
.mh-btn{min-height:28px;margin:0;padding:2px 10px;border:1px solid var(--border-control);border-radius:6px;background:var(--bg-surface);color:var(--text-primary);box-shadow:none;font-family:inherit;font-size:12px;font-weight:600;line-height:1.4;letter-spacing:normal;text-transform:none;white-space:nowrap;cursor:pointer;transition:background-color .14s cubic-bezier(.16,1,.3,1),border-color .14s cubic-bezier(.16,1,.3,1)}
.mh-btn:hover{border-color:var(--border-strong);background:var(--bg-subtle)}.mh-btn:active{background:var(--bg-hover)}.mh-btn:focus-visible{outline:2px solid var(--focus-ring);outline-offset:2px}
.mh-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;min-height:44px;margin:8px 0;padding:7px 12px;border:1px solid var(--accent-soft-border);border-inline-start:3px solid var(--accent-edge);border-radius:10px;background:var(--accent-soft);color:var(--text-primary);font-size:13px;line-height:1.5}
.mh-bar span{flex:1 1 140px}
[data-mh-off="hide"]{display:none!important}
[data-mh-off="show"]{opacity:.65!important}
@media(prefers-reduced-motion:reduce){.mh-btn{transition:none}}`;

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
      // The same task in Moodle's calendar on this page. No button there: the
      // boxes are too small, and the timeline has one.
      for (const li of document.querySelectorAll('li[data-region="event-item"]')) {
        const link = li.querySelector('a[href*="/mod/"]');
        if (link && hidden.has(linkId(link.href))) li.dataset.mhOff = showHidden ? 'show' : 'hide'; else delete li.dataset.mhOff;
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
      const events = document.querySelector('.block_timeline [data-region="timeline-view"]'); // below the title and the filters
      if (events) events.before(bar); else if (list) list.prepend(bar); else first.parentElement.before(bar);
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
    // The worker looks whether anything is new, at most once in a few hours.
    if (settings.checkNews) chrome.runtime.sendMessage({ type: 'mh-news-check', cfg: [...document.scripts].find((s) => s.text.includes('M.cfg'))?.text.slice(0, 50000) }).catch(() => {});
    applyLanguage(resolveLanguage(settings.uiLanguage, document.documentElement.lang), { document: false });
    hidden = new Set((await chrome.storage.local.get(KEY))[KEY] || []);
    const style = document.createElement('style');
    style.textContent = css(MH.campus.resolve(location.href, settings));
    document.head.append(style);
    let timer = null;
    observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(render, 150); });
    render();
    chrome.storage.onChanged.addListener((c, area) => {
      if (area === 'local' && c[KEY]) { hidden = new Set(c[KEY].newValue || []); render(); }
    });
  })();
})();
