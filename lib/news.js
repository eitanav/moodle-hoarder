// What is new in the courses the user follows. The check runs in the offscreen
// page (bg/news.js starts it); the popup and the badge read the result here.
//
// Moodle's own web service tells what is in a course and which files changed,
// without counting as a visit to the course (Moodle 4.0 and up; before that the
// course page is read). Kept in chrome.storage, one record for each Moodle:
//   { at, error, courses: { id: { name, url, fresh, changed, grades } }, deadlines,
//     base: { courses: { id: { known, since, grades } }, deadlines } }
// `base` is what the user knows already. Grades there are only fingerprints.
(function (MH) {
  'use strict';
  const NAME = 'mhNews', MAX = 8;
  const { MHError } = MH;

  // Several questions in one request. Moodle stops at the first that fails, so
  // the list may come back shorter.
  async function ask(site, key, calls, signal) {
    const res = await MH.fetchRetry(`${site}/lib/ajax/service.php?sesskey=${encodeURIComponent(key)}&info=${calls[0][0]}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(calls.map(([methodname, args], index) => ({ index, methodname, args }))) }, { signal, retries: 1, timeoutMs: 30000 });
    const list = await res.json().catch(() => null), all = Array.isArray(list) ? list : [list];
    if (/login|sesskey|sessiontimedout/i.test(all.at(-1)?.exception?.errorcode || all.at(-1)?.errorcode || '')) throw new MHError('auth', 'login required');
    return calls.map((_, i) => (all[i] && !all[i].error ? all[i].data : undefined));
  }

  // ----- What a course holds -----
  const NO_PAGE = /^(?:label|subsection|lti)$/;
  function readState(text) {
    let s;
    try { s = JSON.parse(text); } catch { return null; }
    if (!Array.isArray(s?.cm)) return null;
    return s.cm.filter((c) => c.uservisible !== false && c.url && !NO_PAGE.test(c.module)).map((c) => ({ type: String(c.module), id: String(c.id), name: MH.squash(new DOMParser().parseFromString(String(c.name || ''), 'text/html').body.textContent), url: c.url }));
  }
  // New files, or a page that was rewritten. A new deadline or a new title is
  // also a change of "configuration", and not worth a mention.
  function readUpdates(data, items) {
    const type = new Map(items.map((i) => [i.id, i.type])), out = new Set();
    for (const i of data?.instances || []) {
      const names = (i.updates || []).map((u) => u.name), kind = type.get(String(i.id));
      if (i.contextlevel === 'module' && kind && (names.some((n) => /^(?:content|intro|introattachment|chapter|package)files$/.test(n)) || (/^(?:page|book|url)$/.test(kind) && names.includes('configuration')))) out.add(String(i.id));
    }
    return out;
  }
  // "resource:12" in the books of bg/course.js -> "12". Files and the course
  // page itself have no number of an activity.
  const cmids = (keys) => keys.filter((k) => !/^(?:file|coursepage):/.test(k)).map((k) => k.slice(k.indexOf(':') + 1));
  const knownIds = (seen, own) => new Set([...cmids(seen?.known || []), ...cmids((seen?.items || []).map(MH.itemKey)), ...(own?.known || [])]);

  // ----- Grades -----
  function fingerprint(s) {
    let a = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) a = Math.imul(a ^ s.charCodeAt(i), 0x01000193);
    return (a >>> 0).toString(36);
  }
  // The rows of single tasks, not the totals.
  function readGrades(doc) {
    const out = [];
    for (const cell of doc.querySelectorAll('table.user-grade td.column-grade')) {
      const row = cell.closest('tr'), title = row.querySelector('.column-itemname a.gradeitemheader[href*="/mod/"], .column-itemname .gradeitemheader');
      if (!title || cell.matches('[class*="bagg"]') || row.querySelector('.column-itemname[class*="bagg"]')) continue;
      const grade = MH.cleanText(cell).replace(/^[-–]$/, '').replace(/(\d[.,]\d*?)0+$/, '$1').replace(/[.,]$/, '');
      out.push({ id: title.href?.match(/[?&]id=(\d+)/)?.[1] || MH.cleanText(title), name: MH.cleanText(title), grade });
    }
    return out;
  }
  // -> what to tell, and the new fingerprints. The first time nothing is news.
  function compareGrades(rows, before) {
    const now = { ...before }, news = [];
    for (const r of rows) {
      const k = fingerprint(r.id), v = r.grade && fingerprint(r.grade);
      if (before && v && before[k] !== v) news.push({ name: r.name, grade: r.grade, again: !!before[k] });
      now[k] = v;
    }
    return { news, now };
  }

  // ----- Deadlines, from the timeline of Moodle's dashboard -----
  const eventId = (e) => { const m = String(e.url || '').match(/\/mod\/([a-z0-9_-]+)\/view\.php\?(?:[^#]*&)?id=(\d+)/i); return m && `${m[1]}:${m[2]}`; };
  // The address comes as text and goes into links and calendar files.
  const web = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; } };
  const readEvents = (list) => (Array.isArray(list) ? list : []).map((e) => ({ ...e, url: web(e?.url) })).filter((e) => eventId(e) && e.timesort > 0).map((e) => ({ id: eventId(e), title: MH.squash(e.activityname || e.name), course: MH.squash(e.course?.fullnamedisplay || e.course?.fullname), due: e.timesort * 1000, url: e.url, late: !!e.overdue }));

  // All that waits to be handed in, as on the dashboard with "All" chosen: from
  // two weeks back, without what was submitted. The page shows only the next
  // week until someone changes that, and rounds the times. null = no answer.
  async function timeline(site, key) {
    if (!key) return null;
    const out = new Map();
    for (let after = 0, page = 0; page < 6; page++) {
      const [data] = await ask(site, key, [['core_calendar_get_action_events_by_timesort', { limitnum: 50, timesortfrom: Math.floor(Date.now() / 1000) - 14 * 86400, limittononsuspendedevents: true, ...(after ? { aftereventid: after } : {}) }]]);
      if (!Array.isArray(data?.events)) return page ? [...out.values()] : null;
      for (const e of readEvents(data.events)) if (!out.has(e.id)) out.set(e.id, e);
      if (data.events.length < 50) break;
      after = data.events.at(-1).id;
    }
    return [...out.values()];
  }

  // ----- The check -----
  // job: { site, key, settings, courses: [{ id, name, seen, own }], last }
  async function check(job, signal) {
    const { site, key, settings, last } = job, now = Date.now();
    MH.site.use(site);
    const out = { at: now, error: '', courses: {}, deadlines: [], base: { courses: { ...last?.base?.courses }, deadlines: last?.base?.deadlines || null } };
    const [events, enrolled] = await ask(site, key, [
      ['core_calendar_get_action_events_by_timesort', { limitnum: 50, timesortfrom: Math.floor(now / 1000), limittononsuspendedevents: true }],
      ['core_course_get_enrolled_courses_by_timeline_classification', { classification: 'all', limit: 0, offset: 0, sort: 'fullname' }],
    ], signal);
    if (events) {
      const list = readEvents(events.events), known = new Set(out.base.deadlines || list.map((e) => e.id)), old = (last?.deadlines || []).map((e) => e.id);
      out.deadlines = list.filter((e) => !known.has(e.id) || old.includes(e.id));
      out.base.deadlines = [...new Set([...known, ...list.map((e) => e.id)])].slice(-300);
    } else out.deadlines = last?.deadlines || [];
    const names = new Map((enrolled?.courses || []).map((c) => [String(c.id), MH.squash(MH.parseHtml(String(c.fullname || '')).body.textContent)]));

    for (const c of job.courses) {
      if (names.size && !names.has(c.id)) continue; // no longer a member
      const own = c.own || {}, url = MH.site.courseUrl(c.id, site), was = last?.courses?.[c.id];
      const row = { name: names.get(c.id) || c.name || c.id, url, fresh: [], changed: [], grades: was?.grades || [] };
      out.courses[c.id] = row;
      try {
        const since = Math.max(c.seen?.lastDownload || 0, own.since || 0);
        const [state, updates] = await ask(site, key, [['core_courseformat_get_state', { courseid: +c.id }], ...(since ? [['core_course_get_updates_since', { courseid: +c.id, since: Math.floor(since / 1000), filter: ['configuration', 'fileareas'] }]] : [])], signal);
        const items = readState(state) || (await MH.scanCourse(url, { signal })).sections.flatMap((s) => s.items).filter((i) => !/^(?:file|coursepage)$/.test(i.type));
        const wanted = items.filter((i) => MH.defaultChecked(i, settings)), first = !c.seen && !own.known, known = knownIds(c.seen, own), touched = readUpdates(updates, items);
        const brief = (i) => ({ type: i.type, id: i.id, name: i.name });
        if (!first) { row.fresh = wanted.filter((i) => !known.has(i.id)).map(brief); row.changed = wanted.filter((i) => known.has(i.id) && touched.has(i.id)).map(brief); }
        const base = out.base.courses[c.id] = { ...own, since: own.since || (c.seen ? 0 : now), ...(first ? { known: items.map((i) => i.id) } : {}) };
        const report = await MH.fetchHtml(`${site}/grade/report/user/index.php?id=${c.id}`, { signal, retries: 0 }).catch((e) => { if (e.code === 'auth' || e.code === 'cancelled') throw e; return null; });
        if (report) {
          const { news, now: marks } = compareGrades(readGrades(MH.parseHtml(report.html, report.url)), own.grades);
          base.grades = marks;
          row.grades = [...row.grades.filter((g) => !news.some((x) => x.name === g.name)), ...news].slice(-20);
        }
      } catch (e) {
        if (e.code === 'auth' || e.code === 'cancelled') throw e;
        if (was) out.courses[c.id] = was; else delete out.courses[c.id]; // next time
      }
    }
    return out;
  }

  // ----- Reading the result -----
  // What is still new now: a download since the check may have taken care of it.
  async function current(site) {
    const store = MH.site.key(NAME, site), s = await chrome.storage.local.get(store), news = s[store];
    if (!news) return null;
    const ids = Object.keys(news.courses || {}), seenKey = (id) => `seen_${MH.site.scoped(site, id)}`;
    const seen = await chrome.storage.local.get(ids.map(seenKey));
    const courses = ids.map((id) => {
      const c = news.courses[id], x = seen[seenKey(id)], known = knownIds(x), own = news.base?.courses?.[id];
      const fresh = c.fresh.filter((i) => !known.has(i.id) && !own?.known?.includes(i.id)), changed = x?.lastDownload > news.at ? [] : c.changed;
      return { ...c, id, fresh, changed, count: fresh.length + changed.length + c.grades.length };
    }).filter((c) => c.count).sort((a, b) => b.count - a.count);
    const deadlines = news.deadlines.filter((d) => d.due > Date.now());
    return { at: news.at, error: news.error, courses, deadlines, watched: ids.length, count: courses.reduce((n, c) => n + c.count, 0) + deadlines.length };
  }
  // The user has seen it: from now on it is known.
  function acknowledge(news) {
    if (!news) return news;
    const base = { ...news.base, courses: { ...news.base?.courses } }, courses = {};
    for (const [id, c] of Object.entries(news.courses || {})) {
      const own = base.courses[id] || {};
      base.courses[id] = { ...own, since: news.at, known: [...new Set([...(own.known || []), ...c.fresh.map((i) => i.id)])] };
      courses[id] = { ...c, fresh: [], changed: [], grades: [] };
    }
    return { ...news, base, courses, deadlines: [] };
  }

  MH.news = { NAME, MAX, ask, readState, readUpdates, readGrades, compareGrades, readEvents, timeline, check, current, acknowledge };

  // In the offscreen page: one check at a time, answered by a message, because
  // it can take longer than Chrome lets a worker wait.
  if (self.location?.pathname === '/offscreen.html') {
    let busy = false;
    chrome.runtime.onMessage.addListener((m, sender, reply) => {
      if (m?.to !== 'offscreen' || m.type !== 'news-check' || !MH.site.fromUs(sender)) return;
      // This page has one site in use. A download from another Moodle needs it
      // to stay, or its files would count as links to a foreign site.
      const no = busy || (MH.downloading?.() && MH.site.url !== MH.site.baseOf(m.job.site));
      reply({ ok: !no });
      if (no) return;
      busy = true;
      applyLanguage(m.job.lang, { document: false });
      check(m.job).then((result) => ({ result }), (e) => ({ error: e.code || 'other' })).then((r) => { busy = false; return chrome.runtime.sendMessage({ type: 'off-news', site: m.job.site, ...r }); }).catch(() => {});
    });
  }
})(self.MH = self.MH || {});
