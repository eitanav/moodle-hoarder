// Tiny DOM helpers shared by the popup, the options page and the exam page.
// Text always goes in as text, never as HTML.
(function (MH) {
  'use strict';
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'data') Object.assign(el.dataset, v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat(3).filter((x) => x != null && x !== false && x !== ''));
    return el;
  }

  // Icons on a grid of 16, drawn for 1.5 px strokes. Edges sit on half pixels.
  const PATHS = {
    resource: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3', folder: 'M2.5 12.5v-9h4l1.5 1.7h5.5v7.3z', assign: 'M5.5 3.5h-2v10h9v-10h-2M5.5 2.5h5v2.3h-5zM6 9.3l1.5 1.5 2.7-3',
    url: 'M6.7 9.3a2.6 2.6 0 0 0 3.7 0l2.3-2.3A2.6 2.6 0 0 0 9 3.3l-.9.9M9.3 6.7a2.6 2.6 0 0 0-3.7 0L3.3 9A2.6 2.6 0 0 0 7 12.7l.9-.9', page: 'M3.5 2.5h9v11h-9zM6 5.5h4M6 8h4M6 10.5h2.5',
    book: 'M8 4.2C6.7 3.2 4.8 3 2.5 3v9c2.3 0 4.2.2 5.5 1.2 1.3-1 3.2-1.2 5.5-1.2V3c-2.3 0-4.2.2-5.5 1.2zM8 4.2v9', quiz: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM6.4 6.6a1.7 1.7 0 1 1 2.4 1.5c-.5.2-.8.5-.8 1M8 11v.1',
    forum: 'M2.5 3.5h11V11h-6l-3 2.5V11h-2z', video: 'M2.5 4.5H10v7H2.5zM10 7.3l3.5-2v5.4l-3.5-2', text: 'M2.5 4h11M2.5 8h7M2.5 12h9', star: 'M8 2.3l1.75 3.6 3.95.55-2.85 2.78.68 3.92L8 11.3l-3.53 1.85.68-3.92L2.3 6.45l3.95-.55z',
    gear: 'M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12.7 8 14 7l-1.3-2.3-1.6.7a4.7 4.7 0 0 0-1.2-.7L9.7 3H6.3l-.2 1.7a4.7 4.7 0 0 0-1.2.7l-1.6-.7L2 7l1.3 1L2 9l1.3 2.3 1.6-.7a4.7 4.7 0 0 0 1.2.7l.2 1.7h3.4l.2-1.7a4.7 4.7 0 0 0 1.2-.7l1.6.7L14 9z',
    ask: 'M2.5 3h11v8h-6l-3 2.5V11h-2zM6.6 5.9A1.45 1.45 0 1 1 8.5 7.2c-.35.12-.5.3-.5.6M8 9.4v.1', cards: 'M5.5 2.5h8v8h-8zM2.5 5.5v8h8', plan: 'M2.5 3.5h11v10h-11zM2.5 6.5h11M5.3 2v3M10.7 2v3M5.3 9h2.2M5.3 11.2h4.2', spark: 'M8 2l1.3 3.7L13 7 9.3 8.3 8 12 6.7 8.3 3 7l3.7-1.3zM12.8 11v3M11.3 12.5h3',
    user: 'M8 2.5a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4zM2.8 13.5c.6-2.6 2.6-3.9 5.2-3.9s4.6 1.3 5.2 3.9', bell: 'M4 11V7.2a4 4 0 0 1 8 0V11l1.2 1.5H2.8zM6.8 14.2h2.4', play: 'M5 3l8 5-8 5z', pause: 'M5.5 3.5v9M10.5 3.5v9', copy: 'M6 6h7.5v7.5H6zM3.5 10h-1V2.5H10v1', edit: 'M3 13l.7-3.2L10.5 3 13 5.5l-6.8 6.8zM9 4.5 11.5 7', plus: 'M8 3v10M3 8h10',
    x: 'M4 4l8 8M12 4l-8 8', check: 'M3.5 8.5l3 3 6-6.7', chevron: 'M4 6.2l4 4 4-4', next: 'M6 3.5 10.5 8 6 12.5', refresh: 'M13 8.5a5 5 0 1 1-1.3-3.8L13 6M13 2.8V6H9.8', down: 'M8 2.5v8M5 7.8l3 3 3-3M3 13.5h10', upload: 'M8 10.5v-8M5 5.3l3-3 3 3M3 13.5h10', calendar: 'M2.5 3.5h11v10h-11zM2.5 6.5h11M5.3 2v3M10.7 2v3', clock: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 5v3.3l2.2 1.3',
    fold: 'M4.5 2.5 8 6l3.5-3.5M4.5 13.5 8 10l3.5 3.5', pin: 'M6 2.5h4l-.7 4.2 2 2.3H4.7l2-2.3zM8 9v4.5', undo: 'M5.8 3 2.8 6l3 3M2.8 6h6.4a3.7 3.7 0 0 1 0 7.4H6.5', trash: 'M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.6 9h5.8l.6-9', warn: 'M8 2.8l6 10.7H2zM8 6.8v3M8 11.6v.1', info: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 7.5V11M8 5.1v.1', search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.3 10.3l3.2 3.2', open: 'M9 2.5h4.5V7M13.5 2.5 8 8M11.5 9.5v4h-9v-9h4',
    lock: 'M3.5 7h9v6.5h-9zM5.5 7V5.2a2.5 2.5 0 0 1 5 0V7', more: 'M8 3.5v.1M8 8v.1M8 12.5v.1',
  };
  const FLIPS = ['next', 'text', 'open', 'undo']; // point along the line of text, so they turn around in Hebrew
  const ALIAS = { lesson: 'book', scorm: 'page', h5pactivity: 'quiz', workshop: 'assign', chat: 'forum', feedback: 'forum', choice: 'quiz', wiki: 'page', glossary: 'text', coursepage: 'page', data: 'text', other: 'open' };
  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('class', `ic${FLIPS.includes(ALIAS[name] || name) ? ' flip' : ''}`); svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', PATHS[name] || PATHS[ALIAS[name]] || PATHS.resource);
    svg.append(p);
    return svg;
  }

  const send = async (msg) => {
    try { return (await chrome.runtime.sendMessage(msg)) || { ok: false, error: 'no answer' }; } catch (e) { return { ok: false, error: e.message }; }
  };
  const locale = () => (document.documentElement.lang === 'en' ? 'en-GB' : 'he-IL');
  const dateTime = (ts, opts) => new Date(ts).toLocaleString(locale(), opts || { dateStyle: 'short', timeStyle: 'short' });

  // Settings, theme and language, before anything is drawn. `moodle` is the
  // address of the Moodle in front of the user, if there is one.
  async function boot(courseLang, moodle, settings) {
    settings ||= await getSettings();
    MH.courseLang = courseLang || (await chrome.storage.local.get('mhLastLang')).mhLastLang || '';
    applyTheme(settings.theme);
    await MH.campus?.apply(settings, moodle);
    applyLanguage(resolveLanguage(settings.uiLanguage, MH.courseLang));
    return settings;
  }
  // One tab for the study page: go to it if it is open. `where` is a hash such
  // as "exam" or "ask?course=...".
  async function openStudy(where = '') {
    const url = chrome.runtime.getURL('study.html'), full = where ? `${url}#${where}` : url;
    const open = (await chrome.runtime.getContexts({ contextTypes: ['TAB'] }).catch(() => [])).find((c) => c.documentUrl?.split('#')[0] === url);
    if (!open) return chrome.tabs.create({ url: full });
    await chrome.tabs.update(open.tabId, { active: true, ...(where ? { url: full } : {}) });
    return chrome.windows.update(open.windowId, { focused: true });
  }
  Object.assign(MH, { h, icon, send, dateTime, boot, openStudy });
})(self.MH = self.MH || {});
