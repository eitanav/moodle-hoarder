// The address of the user's Moodle: takes on a new one, gives back the
// permission for the old one, and keeps the scripts in its pages registered.
(function (MH) {
  'use strict';
  const { on, getJob } = MH, S = MH.site;
  const WANTED = 'mhSiteWanted', LEFT = 'mhSitesLeft';
  let chain = Promise.resolve(); // one change at a time

  // Is there a Moodle at this address? Asks for what every Moodle tells anyone,
  // and if that is switched off, reads the page.
  async function look(url) {
    const ask = async (path, init) => { const r = await MH.fetchRetry(url + path, init, { retries: 0, timeoutMs: 15000 }); return { r, text: await MH.bodyText(r) }; };
    let answered = false;
    for (const [path, init, read] of [
      ['/lib/ajax/service-nologin.php?info=tool_mobile_get_public_config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([{ index: 0, methodname: 'tool_mobile_get_public_config', args: {} }]) }, (x) => JSON.parse(x)[0]?.data?.wwwroot],
      ['/login/index.php', {}, (x) => S.readPage(x)?.url], ['/', {}, (x) => S.readPage(x)?.url], ['/moodle/', {}, (x) => S.readPage(x)?.url],
    ]) {
      try {
        const { text } = await ask(path, init);
        answered = true;
        const found = S.parse(read(text) || '').url;
        if (found && S.pattern(found) === S.pattern(url)) return { url: found };
      } catch {}
    }
    return { error: answered ? 'not-moodle' : 'unreachable' };
  }

  // `seen`: the user was looking at a page of this Moodle, so it is one.
  const setSite = (m) => (chain = chain.catch(() => {}).then(async () => {
    let { url, error } = S.parse(m.url);
    if (error) return { ok: false, error };
    await chrome.storage.session.remove(WANTED);
    if (!(await S.hasAccess(url))) return { ok: false, error: 'refused' };
    if (!m.seen && url !== S.ARIEL) {
      const found = await look(url);
      if (!found.url) { await leave(url); return { ok: false, error: found.error }; }
      url = found.url;
    }
    if (S.baseOf((await getSettings()).moodleUrl) !== url) await updateSetting('moodleUrl', url);
    await apply();
    await wake(url);
    return { ok: true, url };
  }));

  // Open dashboards get their "hide" buttons without a reload.
  async function wake(url) {
    if (url === S.ARIEL) return;
    for (const tab of await chrome.tabs.query({ url: `${url}/my/*` }).catch(() => [])) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: scripts() }).catch(() => {});
  }
  const scripts = () => chrome.runtime.getManifest().content_scripts[0].js;

  // ----- Permission that is no longer needed -----
  const jobSite = async () => { const j = await getJob('course'); return j?.state === 'running' ? j.site || '' : ''; };
  // Later, if a download from there still runs.
  let leaving = Promise.resolve();
  const leave = (url) => (leaving = leaving.catch(() => {}).then(async () => {
    const left = new Set((await chrome.storage.local.get(LEFT))[LEFT] || []), busy = await jobSite(), now = S.baseOf((await getSettings()).moodleUrl);
    if (url) left.add(url);
    for (const u of left) {
      if (busy && S.pattern(u) === S.pattern(busy)) continue;
      left.delete(u);
      if (S.pattern(u) !== S.pattern(now)) await chrome.permissions.remove({ origins: [S.pattern(u)] }).catch(() => {}); // Ariel's cannot be removed, and need not be
    }
    await chrome.storage.local.set({ [LEFT]: [...left] });
  }));

  // ----- Scripts in the pages -----
  // Chrome forgets registered scripts when the extension is updated, so this
  // runs on every install, start and change. Ariel's dashboard is in the manifest.
  let applying = Promise.resolve();
  const apply = () => (applying = applying.catch(() => {}).then(async () => {
    const url = S.use((await getSettings()).moodleUrl), want = [];
    if (url !== S.ARIEL && await S.hasAccess(url)) want.push({ id: 'mh-dashboard', matches: [`${url}/my/*`], js: scripts(), runAt: 'document_idle' });
    const pages = [];
    for (const u of await MH.watchedSites()) if (await S.hasAccess(u)) pages.push(`${u}/*`);
    if (pages.length) want.push({ id: 'mh-page', matches: pages, js: ['inject/moodle-page.js'], runAt: 'document_idle' });
    const have = (await chrome.scripting.getRegisteredContentScripts()).filter((x) => /^mh-/.test(x.id));
    const sign = (x) => JSON.stringify([x.matches, x.js]), same = (x, list) => list.some((y) => y.id === x.id && sign(y) === sign(x));
    const gone = have.filter((x) => !same(x, want)).map((x) => x.id), fresh = want.filter((x) => !same(x, have));
    if (gone.length) await chrome.scripting.unregisterContentScripts({ ids: gone });
    if (fresh.length) await chrome.scripting.registerContentScripts(fresh);
    // Pages that were open before.
    if (fresh.some((x) => x.id === 'mh-page')) for (const tab of await chrome.tabs.query({ url: pages })) if (!tab.discarded) chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['inject/moodle-page.js'] }).catch(() => {});
  }));

  on('mh-site-set', setSite);
  chrome.runtime.onInstalled.addListener(() => { apply(); });
  chrome.runtime.onStartup.addListener(() => { apply(); leave(); });
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== 'local') return;
    if (c.settings) {
      const at = (x) => S.baseOf(x?.moodleUrl || SETTINGS_DEFAULTS.moodleUrl), was = at(c.settings.oldValue), now = at(c.settings.newValue);
      if (was !== now) { S.use(now); apply(); MH.rebuildMenus(); leave(was); }
    }
    const a = c.mhJob_course?.oldValue, b = c.mhJob_course?.newValue;
    if (a?.state === 'running' && b?.state !== 'running') leave();
  });

  // Chrome closes the popup while it asks for the permission, so the answer
  // arrives here.
  chrome.permissions.onAdded.addListener(async () => {
    const wanted = (await chrome.storage.session.get(WANTED))[WANTED];
    if (wanted && Date.now() - wanted.at < 5 * 60000 && await S.hasAccess(wanted.url)) await setSite(wanted); else await apply();
  });
  chrome.permissions.onRemoved.addListener(async () => {
    const site = await jobSite();
    if (site && !(await S.hasAccess(site))) await MH.stopCourseJob('permission');
    await apply();
  });

  Object.assign(MH, { applySite: apply });
})(self.MH = self.MH || {});
