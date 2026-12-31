// Which Moodle this is. The one place that knows addresses of Moodle sites and
// tells two of them apart. Works in every context; where there is no
// chrome.storage (the offscreen page, unit tests) the address of the course at
// hand decides: MH.site.use(courseUrl).
//
// A site is known by its address without what follows it inside Moodle:
// "https://moodle.bgu.ac.il/moodle". Not by its host alone: Tel Aviv keeps the
// Moodles of past years on the same host, each in a folder of its own and with
// course numbers of its own.
(function (MH) {
  'use strict';
  const ARIEL = 'https://moodlearn.ariel.ac.il';
  // Names: site.name.<id> in strings/site.js. Only addresses that were checked;
  // `tested` = the extension was tried there. Institutions that open a new
  // address every year (Technion, Haifa, the Hebrew University) are not here:
  // their students start from the open Moodle page.
  const LIST = [
    { id: 'ariel', url: ARIEL, tested: true },
    { id: 'biu', url: 'https://lemida.biu.ac.il' },
    { id: 'bgu', url: 'https://moodle.bgu.ac.il/moodle' },
    { id: 'tau', url: 'https://moodle.tau.ac.il' },
  ];

  // The folders and files at the top of every Moodle.
  const TOP = /^(.*?)\/(?:(?:admin|auth|backup|badges|blocks|blog|calendar|cohort|comment|competency|completion|contentbank|course|enrol|error|filter|grade|group|h5p|lib|local|login|media|message|mod|my|notes|payment|question|rating|report|reportbuilder|repository|rss|search|tag|theme|user|webservice)(?:\/|$)|(?:\w*pluginfile|draftfile|file|index|help)\.php(?:\/|$))/;

  // 'https://host/folder' from any address inside a Moodle, '' for anything else.
  function baseOf(url) {
    let u;
    try { u = new URL(url); } catch { return ''; }
    if (!/^https?:$/.test(u.protocol)) return '';
    const inside = u.pathname.match(TOP);
    return u.origin + (inside ? inside[1] : u.pathname.replace(/\/[^/]*\.\w+$/, '')).replace(/\/+$/, '');
  }
  const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
  const label = (url) => baseOf(url).replace(/^https?:\/\//, '');

  // ----- Ids that never mix -----
  // Two Moodles both have a course 101. Ariel's keep their plain number, as in
  // every version until now; the others get their address in front:
  // "moodle.bgu.ac.il/moodle:101". `where` = any address inside that Moodle.
  function scoped(where, id) {
    id = String(id ?? '');
    const base = baseOf(where || MH.site.url);
    return !id || id.includes(':') || !base || base === ARIEL ? id : `${label(base)}:${id}`;
  }
  // The same for a name in chrome.storage: "hiddenDeadlines@lemida.biu.ac.il".
  function key(name, where) {
    const base = baseOf(where || MH.site.url);
    return !base || base === ARIEL ? name : `${name}@${label(base)}`;
  }
  const plainId = (id) => String(id ?? '').replace(/^.*:/, '');
  // Does this scoped id belong to the Moodle of `where`?
  const owns = (where, id) => scoped(where, plainId(id)) === String(id);

  // ----- Permission -----
  // Only ever for one host. Ariel's is part of the extension.
  const pattern = (url) => `https://${hostOf(url)}/*`;
  const hasAccess = (url) => (/^https:/.test(url || '') ? chrome.permissions.contains({ origins: [pattern(url)] }).catch(() => false) : Promise.resolve(false));

  // What someone typed or pasted -> { url } or { error }
  function parse(text) {
    let s = String(text || '').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim();
    if (!s) return { error: 'empty' };
    if (!/^[a-z][a-z+.-]*:\/\//i.test(s)) s = `https://${s}`;
    let u;
    try { u = new URL(s); } catch { return { error: 'address' }; }
    if (!/^https?:$/.test(u.protocol) || !/^[^.]+(?:\.[^.]+)+$/.test(u.hostname)) return { error: 'address' };
    if (!u.hostname.endsWith('.ac.il')) return { error: 'domain' };
    if (u.port) return { error: 'address' };
    u.protocol = 'https:'; u.username = u.password = '';
    return { url: baseOf(u.href) };
  }

  // What a page says about itself, from its HTML. Every Moodle page carries
  // M.cfg with the address the site calls its own.
  function readPage(html) {
    const cfg = String(html || '').match(/\bM\.cfg\s*=\s*(\{[^\n]*?\});/)?.[1];
    let c = null;
    try { c = cfg && JSON.parse(cfg); } catch {}
    const url = c?.wwwroot || String(html || '').match(/"wwwroot":\s*"(https?:[^"]+)"/)?.[1]?.replace(/\\\//g, '/');
    if (!url || !/^https?:\/\//.test(url)) return null;
    return { url: url.replace(/\/+$/, ''), key: c?.sesskey || '', timeout: Number(c?.sessiontimeout) || 0, user: c?.userId ?? null };
  }

  // ----- Staying connected (bg/session.js) -----
  // Moodle ends a session some time after the last request. Its own pages keep
  // it alive by asking the server now and then, and so does this, but only for
  // someone who was here lately and only while the computer is awake.
  const HOURS = 8;
  // How often, in minutes, for a session that ends after `timeout` seconds.
  const pingEvery = (timeout) => Math.min(5, Math.max(0.5, (timeout || 1200) / 240));
  // st: { used: last page the user opened, touched: last request, ticked: last
  // time this ran } -> 'ping' | 'wait' | 'limit' | 'sleep'
  function pingPlan(st, now) {
    const every = pingEvery(st.timeout) * 60000;
    if (now - st.used > HOURS * 36e5) return 'limit';
    if (st.ticked && now - st.ticked > Math.max(every * 2.5, every + 180000)) return 'sleep';
    return now - Math.max(st.used, st.touched || 0) < every * 0.9 ? 'wait' : 'ping';
  }

  // ----- Who sent a message -----
  // The extension's own scripts inside web pages carry its id too. Only its
  // pages and its worker may start or change something; url tells them apart.
  const fromUs = (sender) => sender?.id === chrome.runtime.id && String(sender.url || '').startsWith(chrome.runtime.getURL(''));

  // ----- The site in use -----
  // Pages and the worker start with the one from the settings; use() is for
  // whoever looks at another page.
  function use(url) {
    const base = baseOf(url);
    if (base) { MH.site.url = base; MH.site.host = hostOf(base); }
    return MH.site.url;
  }
  const page = (path = '/') => MH.site.url + path;
  const courseUrl = (id, where) => `${where ? baseOf(where) : MH.site.url}/course/view.php?id=${plainId(id)}`;
  // A Moodle the extension works with here: the one in use, or Ariel's.
  const isMoodle = (url) => { const base = baseOf(url); return !!base && (base === MH.site.url || base === ARIEL); };
  // Hosts the extension may read by itself: all of Ariel's, or the one that was added.
  const mayRead = (url) => { const h = hostOf(url); return h === 'ariel.ac.il' || h.endsWith('.ariel.ac.il') || h === MH.site.host; };

  MH.site = { ARIEL, LIST, url: ARIEL, host: hostOf(ARIEL), baseOf, scoped, key, plainId, owns, label, pattern, hasAccess, parse, readPage, pingEvery, pingPlan, fromUs, use, page, courseUrl, isMoodle, mayRead };
  MH.site.ready = typeof getSettings === 'function' && self.chrome?.storage?.local ? getSettings().then((s) => use(s.moodleUrl), () => {}) : Promise.resolve();
})(self.MH = self.MH || {});
