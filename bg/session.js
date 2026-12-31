// Two things about being logged in to Moodle, both of which can be switched
// off: staying connected while a Moodle tab is open (settings.keepSession), and
// going on with a download that stopped at a login (settings.resumeAfterLogin).
// inject/moodle-page.js reports every Moodle page that opens, and is registered
// only while one of the two needs it, so otherwise nothing runs.
(function (MH) {
  'use strict';
  const { on, strings, getJob, setJob, notify } = MH, S = MH.site;
  const PING = 'mh-ping', STATE = 'mhPing', PENDING = 'mhCoursePending';
  const WAIT_HOURS = 12;

  const waiting = (j) => !!j && j.state === 'error' && j.message === 'auth' && j.waiting && Date.now() - j.finishedAt < WAIT_HOURS * 36e5;
  // Sites whose pages the worker wants to hear about.
  async function watchedSites() {
    const settings = await getSettings(), job = await getJob('course');
    return [...new Set([settings.keepSession && S.baseOf(settings.moodleUrl), settings.resumeAfterLogin && waiting(job) && job.site].filter(Boolean))];
  }

  on('mh-page', async (m, sender) => {
    const own = S.readPage(m.cfg), url = S.baseOf(sender.url || '');
    if (!url || (own && S.baseOf(own.url) !== url)) return;
    const loggedIn = m.loggedIn && own?.user !== 0;
    look?.(sender.tab?.id, loggedIn, m.form);
    if (loggedIn) await goOn(url, m.at);
    await noted(url, loggedIn, own, m.at);
  });

  // ----- Staying connected -----
  async function noted(url, loggedIn, own, at) {
    const settings = await getSettings();
    if (!settings.keepSession || url !== S.baseOf(settings.moodleUrl)) return;
    const st = (await chrome.storage.session.get(STATE))[STATE];
    if (!loggedIn) { if (st?.url === url) await stop('logout'); return; }
    if (!own?.key) return;
    const now = Date.now();
    await chrome.storage.session.set({ [STATE]: { url, key: own.key, timeout: own.timeout, used: at, touched: at, ticked: now } });
    const every = S.pingEvery(own.timeout), alarm = await chrome.alarms.get(PING);
    if (alarm?.periodInMinutes !== every) await chrome.alarms.create(PING, { delayInMinutes: every, periodInMinutes: every });
    if (S.pingPlan({ timeout: own.timeout, used: at }, now) !== 'wait') await tick(); // a page that was open before
  }
  // Until the user opens a Moodle page again.
  async function stop(why) {
    await chrome.alarms.clear(PING);
    const st = (await chrome.storage.session.get(STATE))[STATE];
    if (st) await chrome.storage.session.set({ [STATE]: { ...st, key: '', stopped: why } });
  }

  async function tick() {
    const settings = await getSettings(), st = (await chrome.storage.session.get(STATE))[STATE];
    if (!settings.keepSession || !st?.key || st.url !== S.baseOf(settings.moodleUrl)) return stop('off');
    const job = await getJob('course');
    if (!(job?.state === 'running' && job.site === st.url) && !(await chrome.tabs.query({ url: `${st.url}/*` })).length) return stop('closed');
    const now = Date.now(), plan = S.pingPlan(st, now);
    if (plan === 'limit' || plan === 'sleep') return stop(plan);
    if (plan === 'ping') {
      try {
        const res = await fetch(`${st.url}/lib/ajax/service.php?sesskey=${encodeURIComponent(st.key)}&info=core_session_touch`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([{ index: 0, methodname: 'core_session_touch', args: {} }]) });
        const answer = await res.json().catch(() => null), first = Array.isArray(answer) ? answer[0] : answer;
        // Logged out, or in as someone else. A server in trouble says something
        // else, and gets another try.
        if (first?.error) return stop('logout');
        if (first) st.touched = now;
      } catch {} // no network just now
    }
    await chrome.storage.session.set({ [STATE]: { ...st, ticked: now } });
  }
  chrome.alarms.onAlarm.addListener((a) => { if (a.name === PING) tick(); });

  // ----- A download that stopped at a login -----
  let look = null; // hears about the page of the quiet attempt
  // Many universities have one login for everything, and it often outlives
  // Moodle's own session. Then opening Moodle is enough to be connected again.
  // Once for each download, in a tab in the background that closes by itself.
  async function quietly(job) {
    const free = MH.hold('login');
    let tab = null;
    try {
      const answer = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 40000);
        let login = null;
        look = (id, loggedIn, form) => {
          if (!tab || id !== tab.id) return;
          if (loggedIn) { clearTimeout(timer); resolve(true); }
          // A page that asks for a password will not go on by itself; one that
          // only passes through the university's login will.
          else if (form && !login) login = setTimeout(() => resolve(false), 6000);
        };
      });
      tab = await chrome.tabs.create({ url: `${job.site}/my/`, active: false });
      return await answer;
    } catch { return false; } finally {
      look = null; free();
      const now = tab && await chrome.tabs.get(tab.id).catch(() => null);
      if (now && !now.active) await chrome.tabs.remove(tab.id).catch(() => {}); // the user may have gone there
    }
  }

  async function stopped(job) {
    const { settings, t } = await strings();
    if (!settings.resumeAfterLogin || !job.site) return;
    await setJob('course', { waiting: true });
    await MH.applySite();
    const pending = (await chrome.storage.local.get(PENDING))[PENDING];
    if (pending && !pending.quiet) {
      await chrome.storage.local.set({ [PENDING]: { ...pending, quiet: true } });
      if (await quietly(job)) return; // that page went on through goOn()
    }
    if (waiting(await getJob('course'))) notify(t('job.auth.waiting'));
  }

  let going = false;
  async function goOn(url, at) {
    const job = await getJob('course');
    if (going || !waiting(job) || job.site !== url || at < job.finishedAt || !(await getSettings()).resumeAfterLogin) return;
    going = true;
    try {
      const pending = (await chrome.storage.local.get(PENDING))[PENDING];
      const r = pending ? await MH.startCourseJob(pending, { resumed: true }) : { ok: false };
      if (r.ok) { const { t } = await strings(); notify(t('notif.resumed')); }
    } finally { going = false; }
  }

  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== 'local') return;
    const a = c.mhJob_course?.oldValue, b = c.mhJob_course?.newValue;
    if (a?.state === 'running' && b?.state === 'error' && b.message === 'auth') stopped(b);
    else if (a?.waiting && !b?.waiting) MH.applySite();
    if (c.settings) {
      const x = c.settings.oldValue || {}, y = c.settings.newValue || {};
      if (!!x.keepSession !== !!y.keepSession || x.resumeAfterLogin !== y.resumeAfterLogin) MH.applySite();
      if (x.keepSession && !y.keepSession) stop('off');
      if (x.resumeAfterLogin !== false && y.resumeAfterLogin === false) getJob('course').then((j) => j?.waiting && setJob('course', { waiting: false })); // the strip offers "continue" instead
    }
  });

  Object.assign(MH, { watchedSites });
})(self.MH = self.MH || {});
