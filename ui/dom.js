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

  const PATHS = {
    resource: 'M6 3h8l4 4v14H6zM14 3v4h4', folder: 'M3 6h6l2 2h10v11H3z', assign: 'M8 4H5v17h14V4h-3M8 3h8v4H8zM8.500 14l2.500 2.500 4.500-5',
    url: 'M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-5.700-5.700L12 7M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 5.700 5.700L12 17', page: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
    book: 'M12 6c-2-1.500-5-2-9-2v14c4 0 7 .5 9 2 2-1.500 5-2 9-2V4c-4 0-7 .5-9 2zM12 6v14', quiz: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.3-1 .9-1 1.700M12 16.500v.2',
    forum: 'M4 5h16v11H11l-4 4v-4H4z', video: 'M3 6h12v12H3zM15 10.500 21 7v10l-6-3.500', text: 'M4 6h16M4 10h16M4 14h10M4 18h7', star: 'M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900-5.200-2.800-5.200 2.800 1-5.900-4.300-4.100 5.900-.8z',
    gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 12l2-1.500-2-3.500-2.400 1a7 7 0 0 0-1.800-1L14.500 4.500h-5L9.200 7a7 7 0 0 0-1.800 1L5 7l-2 3.500L5 12l-2 1.500L5 17l2.400-1a7 7 0 0 0 1.800 1l.3 2.500h5l.3-2.500a7 7 0 0 0 1.800-1l2.400 1 2-3.500z',
    x: 'M6 6l12 12M18 6 6 18', check: 'M5 12.500l4.500 4.500L19 7.500', chevron: 'M7 10l5 5 5-5', refresh: 'M20 11a8 8 0 1 0-2 6M20 5v6h-6', down: 'M12 4v11M7 11l5 5 5-5M5 20h14', calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
    fold: 'M7 4l5 5 5-5M7 20l5-5 5 5', pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', warn: 'M12 4 2.500 20h19zM12 10v4.500M12 17v.2', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5', upload: 'M12 16V5M7 9l5-5 5 5M5 20h14', open: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  };
  const ALIAS = { lesson: 'book', scorm: 'page', h5pactivity: 'quiz', workshop: 'assign', chat: 'forum', feedback: 'forum', choice: 'quiz', wiki: 'page', glossary: 'text' };
  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'ic'); svg.setAttribute('aria-hidden', 'true');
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

  // Settings, theme and language, before anything is drawn.
  async function boot(courseLang) {
    const settings = await getSettings();
    MH.courseLang = courseLang || (await chrome.storage.local.get('mhLastLang')).mhLastLang || '';
    applyTheme(settings.theme, settings.accentColor);
    applyLanguage(resolveLanguage(settings.uiLanguage, MH.courseLang));
    return settings;
  }
  // One tab for the exam page: go to it if it is open.
  async function openHighlights() {
    const url = chrome.runtime.getURL('highlights.html');
    const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] }).catch(() => []);
    if (!open) return chrome.tabs.create({ url });
    await chrome.tabs.update(open.tabId, { active: true });
    return chrome.windows.update(open.windowId, { focused: true });
  }
  Object.assign(MH, { h, icon, send, dateTime, boot, openHighlights });
})(self.MH = self.MH || {});
