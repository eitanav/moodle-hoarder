// Working with Zoom's recordings list inside Moodle (an LTI React page).
// Used by the popup (scan) and the service worker (collecting links), so only
// chrome.scripting / chrome.tabs here. Functions passed to run() execute in
// the page and must be self-contained.
//
// Two hard rules, learned the painful way:
//  1. Never load an LTI address (location.href / reload). The session belongs
//     to the launch from Moodle, and a real page load answers "Unauthorized".
//  2. Act only in the frame that holds the list. Running history.back() in
//     every frame steps back several times.
(function (MH) {
  'use strict';
  const { sleep, squash } = MH;

  // Runs func in one frame, or in all frames when frameId is null.
  // Returns [{ frameId, result }], [] when the frame is gone.
  async function run(tabId, frameId, func, args = [], world = 'ISOLATED') {
    try {
      const target = frameId == null ? { tabId, allFrames: true } : { tabId, frameIds: [frameId] };
      // A tab stuck in the middle of loading never answers. (Play waits 20 s.)
      const res = await Promise.race([chrome.scripting.executeScript({ target, func, args, world }), sleep(30000)]);
      return (res || []).filter((r) => r && r.result != null).map((r) => ({ frameId: r.frameId, result: r.result }));
    } catch { return []; }
  }
  const runOne = async (tabId, frameId, func, args, world) => (await run(tabId, frameId, func, args, world))[0]?.result;

  const recordingId = (r) => [r.meetingId || '', MH.dateStamp(r.date) || r.date || '', squash(r.topic).slice(0, 40)].join('|');

  // ----- In-page functions -----
  function pageReadList() {
    const clean = (s) => String(s || '').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim();
    // Meeting IDs are 9-11 digits, shown in groups: "843 9429 3109".
    const ID = /(?:^|\D)(\d{3}[ -]\d{3,4}[ -]\d{3,4})(?!\d)/;
    const DATE = /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}(?:[\s,]+\d{1,2}:\d{2}(?:\s*[AaPp][Mm])?)?|\d{1,2}\s+ב?-?[א-ת]{3,8}\s+\d{4}(?:[\s,]+(?:בשעה\s+)?\d{1,2}:\d{2})?|\d{1,2}[/.]\d{1,2}[/.]\d{4}(?:[\s,]+\d{1,2}:\d{2}(?:\s*[AaPp][Mm])?)?|\d{4}-\d{1,2}-\d{1,2}(?:[T\s]+\d{1,2}:\d{2})?/;
    const DUR = /^(?:\d{1,2}:\d{2}:\d{2}|\d{1,3}\s*(?:min|mins|minutes|m|דקות|דק'?)|\d{1,2}\s*(?:hr|hrs|hours|h|שעות|שעה)(?:\s*\d{1,2}\s*(?:min|mins|m|דקות|דק'?))?)$/i;
    let best = { rows: [], total: 0 };
    const groups = [...document.querySelectorAll('table')].map((t) => [...t.querySelectorAll('tbody tr')].map((r) => [r, r.querySelectorAll('td')]));
    if (!groups.some((g) => g.length)) {
      groups.push([...document.querySelectorAll('[role="row"]')].map((r) => [r, r.querySelectorAll('[role="cell"], [role="gridcell"]')]));
    }
    for (const group of groups) {
      const rows = [];
      group.forEach(([row, tds], index) => {
        const cells = [...tds].map((c) => clean(c.textContent)).filter(Boolean);
        if (cells.length < 2) return;
        const text = cells.join('  ');
        const id = ID.exec(text), date = DATE.exec(text);
        if (!id && !date) return;
        const topic = cells.find((c) => !(id && c.includes(id[1])) && !(date && c.includes(date[0])) && !DUR.test(c)) || cells[0];
        rows.push({ topic, meetingId: id ? id[1].replace(/\D/g, '') : '', date: date ? date[0] : '', duration: cells.find((c) => DUR.test(c)) || '', index });
      });
      if (rows.length > best.rows.length) best = { rows, total: group.length };
    }
    const active = document.querySelector('.ant-pagination-item-active');
    const pages = [...document.querySelectorAll('.ant-pagination-item')].map((e) => +clean(e.textContent)).filter(Boolean);
    return {
      url: location.href, ...best,
      signature: best.rows.map((r) => r.meetingId + r.date + r.topic).join('|'),
      page: active ? +clean(active.textContent) || 0 : 0, maxPage: pages.length ? Math.max(...pages) : 0,
      loading: !!document.querySelector('.ant-spin-spinning, [aria-busy="true"]'),
      tables: document.querySelectorAll('table').length,
      sample: best.rows.length ? '' : (document.querySelector('table tbody tr, [role="row"]')?.outerHTML || '').slice(0, 1500),
    };
  }

  function pageStep(dir) {
    const off = (el) => !el || el.disabled || el.getAttribute('aria-disabled') === 'true' || /\b(?:is-)?disabled\b|ant-pagination-disabled/i.test(String(el.className)) || !!el.closest('[aria-disabled="true"], .ant-pagination-disabled, .disabled, .is-disabled');
    const next = dir > 0;
    const sels = next
      ? ['li.ant-pagination-next button', 'li.ant-pagination-next a', '.ant-pagination-next', '.zm-pagination__next', 'button[aria-label*="next page" i]', 'a[aria-label*="next page" i]', '[class*="pagination"] [class*="next"]', '[class*="pagination"] [aria-label*="next" i]', 'li.next a', 'li.next button', '.pagination-next', '[data-testid*="next" i]']
      : ['li.ant-pagination-prev button', 'li.ant-pagination-prev a', '.ant-pagination-prev', '.zm-pagination__prev', 'button[aria-label*="previous page" i]', 'a[aria-label*="previous page" i]', '[class*="pagination"] [class*="prev"]', '[class*="pagination"] [aria-label*="prev" i]', 'li.prev a', 'li.prev button', '.pagination-prev', '[data-testid*="prev" i]'];
    for (const s of sels) for (const el of document.querySelectorAll(s)) if (!off(el)) { el.click(); return true; }
    const words = next ? ['next', 'הבא', '›', '»', '>'] : ['previous', 'prev', 'הקודם', '‹', '«', '<'];
    for (const el of document.querySelectorAll('button, a, [role="button"]')) if (!off(el) && words.includes((el.textContent || '').trim().toLowerCase())) { el.click(); return true; }
    return false;
  }

  function pageGoTo(n) {
    const item = document.querySelector(`.ant-pagination-item-${n}`);
    if (!item) return 'missing';
    if (item.classList.contains('ant-pagination-item-active')) return 'here';
    (item.querySelector('a, button') || item).click();
    return 'clicked';
  }

  // Finds the row by its content. The old code clicked the N-th row of the
  // table for the N-th *selected* recording, so picking only some recordings
  // opened the wrong ones.
  function pageOpenRow(want) {
    const clean = (s) => String(s || '').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim();
    const rows = [...document.querySelectorAll('table tbody tr, [role="rowgroup"] [role="row"]')];
    const hits = rows.filter((r) => {
      const text = clean([...r.children].map((c) => c.textContent).join('  '));
      const digits = text.replace(/\D/g, '');
      return (!want.meetingId || digits.includes(want.meetingId)) && (!want.date || text.includes(want.date)) && (!want.topic || text.includes(want.topic));
    });
    const row = hits[want.nth || 0];
    if (!row) return false;
    const target = row.querySelector('a[href]:not([href="#"]):not([href^="javascript"])') || row.querySelector('a') || row.querySelector('button:not([disabled]), [role="button"]') || row;
    target.click();
    return true;
  }

  // In order of trust. The page may also hold a player with a Play button of
  // its own, so the recording's button is looked for first, wherever it is.
  const PLAY = ['.lti-recording-item-play-media', '[class*="play-media"]', '[title="Play"]', '[title="הפעל"]', '[aria-label*="play" i][role="button"]', 'button[aria-label^="play" i]'];
  function pageDetailReady(playSel) {
    const real = (e) => !/playback/i.test(e.getAttribute('aria-label') || '');
    const at = playSel.findIndex((s) => [...document.querySelectorAll(s)].some(real));
    if (at < 0) return null;
    const urls = new Set();
    for (const a of document.querySelectorAll('a[href]')) if (/zoom\.us\/(?:rec|recording)\/(?:share|play|download)\//.test(a.href)) urls.add(a.href);
    for (const el of document.querySelectorAll('input, textarea')) for (const u of String(el.value || '').match(/https?:\/\/[^\s"'<>]*zoom\.us\/rec\/(?:share|play)\/[^\s"'<>]+/g) || []) urls.add(u);
    return { url: location.href, urls: [...urls], sure: at === 0, parts: document.querySelectorAll(playSel[0]).length };
  }

  // Where a page without a list stands: on a recording, loading, or elsewhere.
  function pageWhere(playSel) {
    const crumb = document.querySelector('.ant-breadcrumb, nav[aria-label*="breadcrumb" i]');
    if (document.querySelector(playSel[0]) || crumb?.offsetParent && crumb.querySelector('[role="button"], a[href], .ant-breadcrumb-link')) return 'recording';
    return document.querySelector('.ant-spin-spinning, [aria-busy="true"]') ? 'loading' : 'elsewhere';
  }

  function pageBack(listUrl) {
    const crumb = document.querySelector('.ant-breadcrumb, nav[aria-label*="breadcrumb" i]');
    if (crumb) {
      const el = crumb.querySelector('[role="button"], a[href]:not([href="#"])') || crumb.querySelector('.ant-breadcrumb-link') || crumb.querySelector('span');
      if (el && el.offsetParent !== null) { (el.querySelector('a, [role="button"], span') || el).click(); return 'breadcrumb'; }
    }
    for (const s of ['[aria-label*="back" i]', '[aria-label*="חזרה"]', 'button[class*="back" i]', '[class*="back-button" i]', '[class*="breadcrumb"] a']) {
      for (const el of document.querySelectorAll(s)) {
        // "Playback speed" contains "back" as well.
        if (/playback|backward/i.test(`${el.getAttribute('aria-label') || ''} ${el.className}`)) continue;
        if (el.offsetParent !== null) { el.click(); return s; }
      }
    }
    // Going back from the list's own address would leave the Zoom page.
    if (!listUrl || location.href === listUrl) return '';
    history.back();
    return 'history';
  }

  // Zoom's home view opens on "Upcoming meetings" under the same address.
  function pageRecordingsTab() {
    if (!/(?:^|\.)zoom\.us$/.test(location.hostname)) return false; // Moodle's own page may have a "recordings" link
    const wanted = new Set(['cloud recordings', 'course recordings', 'הקלטות ענן', 'הקלטות בענן', 'הקלטות']);
    const hits = [...document.querySelectorAll('[role="tab"], .ant-tabs-tab, .ant-menu-item, li, button, a, span, div')].filter((el) => {
      const s = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      return s && s.length <= 40 && wanted.has(s) && el.offsetParent !== null;
    });
    if (!hits.length) return false;
    hits.sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length);
    hits[0].click();
    const tab = hits[0].closest('[role="tab"], .ant-tabs-tab, .ant-menu-item, li');
    if (tab && tab !== hits[0]) tab.click();
    return true;
  }

  // Client-side route change only; see rule 1 above.
  function pageRoute(target) {
    if (location.origin !== new URL(target).origin) return false;
    history.pushState(null, '', target);
    dispatchEvent(new PopStateEvent('popstate', { state: null }));
    return true;
  }

  // Presses Play while window.open and link clicks are intercepted: Zoom opens
  // the player in a new tab, and that address is what we are after.
  // `part`: which Play button, when a recording was stopped and started again.
  async function pagePlay(playSel, part, waitMs) {
    const realOpen = window.open, realClick = HTMLAnchorElement.prototype.click;
    const got = [];
    const fake = { closed: false, opener: null, location: { href: '', assign(u) { got.push(String(u)); }, replace(u) { got.push(String(u)); } }, close() { this.closed = true; }, focus() {}, blur() {}, postMessage() {}, document: { write() {}, writeln() {}, close() {} } };
    let wake = () => {};
    window.open = function (u) { if (u) { got.push(String(u)); wake(); } fake.location.href = String(u || ''); return fake; };
    HTMLAnchorElement.prototype.click = function () { if (this.href && this.target === '_blank') { got.push(this.href); wake(); return undefined; } return realClick.apply(this, arguments); };
    const onClick = (e) => { const a = e.target?.closest?.('a[target="_blank"][href]'); if (a) { e.preventDefault(); got.push(a.href); wake(); } };
    addEventListener('click', onClick, true);
    try {
      const real = (e) => !/playback/i.test(e.getAttribute('aria-label') || '');
      const btn = playSel.map((s) => [...document.querySelectorAll(s)].filter(real)).find((l) => l.length)?.[part];
      if (!btn) return [];
      const heard = () => window.__mhZoomHook?.recUrlCount?.() || 0, before = heard();
      await new Promise((resolve) => {
        // Long, because giving up early means the late answer would be taken
        // for the next recording's address.
        const hard = setTimeout(resolve, waitMs);
        // Zoom answered but opens nothing: the hook has the address.
        const poll = setInterval(() => { if (heard() > before) { clearInterval(poll); setTimeout(resolve, 1200); } }, 200);
        wake = () => { clearTimeout(hard); clearInterval(poll); setTimeout(resolve, 150); };
        btn.click();
      });
      if (!got.length && /^https?:/.test(fake.location.href)) got.push(fake.location.href);
      return got.map((u) => new URL(u, location.href).href);
    } finally {
      window.open = realOpen; HTMLAnchorElement.prototype.click = realClick; removeEventListener('click', onClick, true);
    }
  }

  // ----- List navigation -----
  // The frame with the most recording rows, or null.
  async function findList(tabId, frameId = null) {
    const all = (await run(tabId, frameId, pageReadList)).filter((r) => r.result.rows.length);
    all.sort((a, b) => b.result.rows.length - a.result.rows.length);
    return all[0] ? { frameId: all[0].frameId, ...all[0].result } : null;
  }

  // Is the list that a scan came from still on the page? Returns the frame it is
  // in now (a reload gives it a new one), or null when it has to be read again.
  async function findScanned(tabId, { frameId, recordings }) {
    const list = await findList(tabId, null);
    if (list) {
      const known = new Set(recordings.map((r) => r.baseId || r.id));
      return list.rows.some((r) => known.has(recordingId(r))) ? list.frameId : null;
    }
    // No list, as on a recording's own page: the frame just has to be there.
    return frameId != null && await runOne(tabId, frameId, pageReadList) ? frameId : null;
  }

  // Waits for rows that stay put. `notSignature`: rows must differ from it, so
  // a slow page change is not read as "the same page again" (which used to end
  // the scan early and drop recordings).
  async function waitForList(tabId, frameId, { timeout = 8000, notSignature = null } = {}) {
    const until = Date.now() + timeout;
    let last = null, since = 0;
    while (Date.now() < until) {
      const list = await findList(tabId, frameId);
      const ok = list && !list.loading && (notSignature == null || list.signature !== notSignature);
      if (ok && last === list.signature) { if (Date.now() - since >= 500) return list; }
      else { last = ok ? list.signature : null; since = Date.now(); }
      await sleep(250);
    }
    const list = await findList(tabId, frameId);
    return list && (notSignature == null || list.signature !== notSignature) ? list : null;
  }

  async function scanAllPages(tabId, onProgress) {
    let list = await waitForList(tabId, null, { timeout: 10000 });
    if (!list) {
      // Opened on "Upcoming meetings"? Switch to the recordings tab ourselves.
      const clicked = (await run(tabId, null, pageRecordingsTab)).some((r) => r.result);
      if (clicked) list = await waitForList(tabId, null, { timeout: 10000 });
    }
    if (!list) {
      const seen = (await run(tabId, null, pageReadList)).map((r) => r.result);
      return { recordings: [], pages: 0, pageUrl: seen[0]?.url || '', debug: { frames: seen.length, tables: seen.reduce((n, s) => n + s.tables, 0), sample: seen.map((s) => s.sample).find(Boolean) || '' } };
    }
    const frameId = list.frameId;
    if (list.page > 1) list = (await goToPage(tabId, frameId, 1, list)) || list;
    const recordings = [], seen = new Map();
    let page = 1, partial = false;
    for (; page <= 60; page++) {
      for (const r of list.rows) {
        const id = recordingId(r);
        const nth = seen.get(id) || 0;
        seen.set(id, nth + 1);
        // Same id twice on one page is two takes of one meeting; on another
        // page it is the list shifting by a row while we read it.
        if (nth && recordings.some((x) => x.id === id && x.page !== page)) continue;
        recordings.push({ id: nth ? `${id}|${nth}` : id, baseId: id, nth, page, topic: r.topic, meetingId: r.meetingId, date: r.date, duration: r.duration });
      }
      onProgress?.({ page, total: recordings.length });
      if (list.maxPage && page >= list.maxPage) break;
      const more = list.maxPage > page; // Zoom says so itself
      if (!(await runOne(tabId, frameId, pageStep, [1]))) { partial = more; break; }
      const wait = () => waitForList(tabId, frameId, { timeout: 10000, notSignature: list.signature });
      const next = await wait() || (more && await wait());
      if (!next) { partial = more; break; }
      list = next;
    }
    return { recordings, pages: Math.min(page, 60), pageUrl: list.url, frameId, partial, debug: {} };
  }

  async function goToPage(tabId, frameId, target, list) {
    for (let guard = 0; guard < 60; guard++) {
      list = list || await findList(tabId, frameId);
      if (!list) return null;
      const here = list.page || 0;
      if (here === target || (!here && target === 1 && !list.maxPage)) return list;
      const jump = await runOne(tabId, frameId, pageGoTo, [target]);
      if (jump === 'here') return list;
      if (jump !== 'clicked') {
        if (!here) return null;
        if (!(await runOne(tabId, frameId, pageStep, [target > here ? 1 : -1]))) return null;
      }
      const next = await waitForList(tabId, frameId, { timeout: 8000, notSignature: list.signature });
      if (!next) return null;
      list = next;
    }
    return null;
  }

  // Back on the list view, whatever state the page is in.
  async function ensureOnList(tabId, frameId, listUrl) {
    let list = await waitForList(tabId, frameId, { timeout: 1500 });
    for (let step = 0; step < 3 && !list; step++) {
      const where = await runOne(tabId, frameId, pageWhere, [PLAY]);
      if (where === 'recording') await runOne(tabId, frameId, pageBack, [listUrl]);
      // Zoom's home may come back on "Upcoming meetings".
      else if (where === 'elsewhere') await runOne(tabId, frameId, pageRecordingsTab);
      list = await waitForList(tabId, frameId, { timeout: 6000 });
    }
    if (!list && listUrl) {
      await runOne(tabId, frameId, pageRoute, [listUrl], 'MAIN');
      await sleep(900);
      await runOne(tabId, frameId, pageRecordingsTab);
      list = await waitForList(tabId, frameId, { timeout: 7000 });
    }
    return list;
  }

  async function waitForDetail(tabId, frameId, timeout = 9000) {
    const until = Date.now() + timeout;
    let since = 0;
    while (Date.now() < until) {
      const d = await runOne(tabId, frameId, pageDetailReady, [PLAY]);
      // Only some Play button so far: the recording's own may still be loading.
      if (d && (d.sure || Date.now() - (since = since || Date.now()) > 1500)) return d;
      await sleep(200);
    }
    return null;
  }

  const recKey = (u) => { try { const x = new URL(u); return x.pathname.replace(/\/+$/, ''); } catch { return u; } };
  const isRecUrl = (u) => /^https:\/\/(?:[\w-]+\.)*zoom\.us\/(?:rec|recording)\/(?:share|play)\//.test(u || '');

  // Collects the player address of every recording, one by one, by driving the
  // page the way a person would. Calls onResolved(rec) as each one is ready.
  // rec.url or rec.error is set on return; rec.more holds the addresses of
  // further parts, when Zoom lists several under one recording.
  async function resolveUrls(tabId, frameId, recordings, { signal, onProgress, onResolved } = {}) {
    const taken = new Set(); // addresses already used; a repeat means Zoom stayed on the previous recording
    let listUrl = '', done = 0;
    const pages = [...new Set(recordings.map((r) => r.page || 1))].sort((a, b) => a - b);
    // Reading Zoom's own answers is faster than pressing Play, when they
    // contain exactly one address.
    const hook = async () => { try { await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: ['inject/zoom-hook.js'], world: 'MAIN' }); } catch {} };
    const hooked = () => runOne(tabId, frameId, () => (window.__mhZoomHook ? window.__mhZoomHook.takeRecUrls() : []), [], 'MAIN');

    let lost = 0; // recordings in a row for which the list never came back
    let silent = 0; // the same, for Play buttons that gave no address
    for (const page of pages) {
      for (const rec of recordings.filter((r) => (r.page || 1) === page)) {
        if (signal?.aborted) return;
        const gone = lost >= 2 ? 'list-lost' : (await chrome.tabs.get(tabId).catch(() => null)) ? '' : 'tab-closed';
        if (gone) { done++; rec.error = gone; await onResolved?.(rec); continue; }
        onProgress?.({ index: ++done, total: recordings.length, rec });
        rec.url = ''; rec.error = ''; rec.more = [];
        for (let attempt = 0; attempt < 2 && !rec.url && !signal?.aborted; attempt++) {
          let list = await ensureOnList(tabId, frameId, listUrl);
          if (!list) { rec.error = 'list-lost'; continue; }
          listUrl = list.url;
          list = await goToPage(tabId, frameId, page, list);
          if (!list) { rec.error = 'page-lost'; continue; }
          await hook();
          await hooked();
          if (!(await runOne(tabId, frameId, pageOpenRow, [{ meetingId: rec.meetingId, date: rec.date, topic: rec.topic, nth: rec.nth || 0 }]))) { rec.error = 'row-missing'; continue; }
          const detail = await waitForDetail(tabId, frameId);
          if (!detail) { rec.error = 'detail-missing'; continue; }
          const fresh = (list_) => [...new Map((list_ || []).filter(isRecUrl).map((u) => [recKey(u), u])).entries()].filter(([k]) => !taken.has(k));
          const play = async (part) => fresh(await runOne(tabId, frameId, pagePlay, [PLAY, part, silent ? 8000 : 20000], 'MAIN'));
          let found = fresh([...detail.urls, ...((await hooked()) || [])]);
          if (found.length !== 1 || detail.parts > 1 || silent) {
            let played = await play(0);
            // After a Play that got no answer, the first address to arrive may
            // still be that one's. The second is this recording's.
            if (played.length && silent) played = await play(0);
            if (!played.length) played = fresh(await hooked());
            if (played.length || silent) found = played;
          }
          if (found.length) {
            taken.add(found[0][0]); rec.url = found[0][1]; rec.error = '';
            for (let part = 1; part < Math.min(detail.parts, 6); part++) {
              const [next] = await play(part);
              if (next) { taken.add(next[0]); rec.more.push(next[1]); }
            }
          } else rec.error = 'no-link';
          await runOne(tabId, frameId, pageBack, [listUrl]);
        }
        silent = rec.error === 'no-link' ? silent + 1 : rec.url ? 0 : silent;
        if (signal?.aborted) return;
        lost = rec.error === 'list-lost' ? lost + 1 : 0;
        try { await onResolved?.(rec); } catch (e) { console.warn('[MH] onResolved', e); }
      }
    }
    if (lost < 2) await ensureOnList(tabId, frameId, listUrl);
  }

  Object.assign(MH, { zoomList: { scanAllPages, resolveUrls, recordingId, isRecUrl, findScanned } });
})(self.MH = self.MH || {});
