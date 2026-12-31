// Looks for news when the user opens Moodle's dashboard (settings.checkNews),
// at most once in a few hours. No timer: a day without Moodle is a day without
// a check. The work is in lib/news.js.
(function (MH) {
  'use strict';
  const { on, strings, askOffscreen } = MH, S = MH.site, N = MH.news;
  const HOURS = 4;
  let started = 0; // the running check

  // Pinned courses first, then those that were downloaded last.
  async function choose(site) {
    const all = await chrome.storage.local.get(null), news = all[S.key(N.NAME, site)];
    const pins = (Array.isArray(all['mh-course-pins']) ? all['mh-course-pins'] : []).filter((id) => S.owns(site, id));
    const seen = Object.entries(all).filter(([k, v]) => k.startsWith('seen_') && v?.lastDownload && S.owns(site, k.slice(5))).sort((a, b) => b[1].lastDownload - a[1].lastDownload).map(([k]) => k.slice(5));
    return {
      last: news || null,
      courses: [...new Set([...pins, ...seen])].slice(0, N.MAX).map((own) => {
        const x = all[`seen_${own}`], id = S.plainId(own);
        return { id, name: x?.courseName || '', seen: x ? { known: x.known, items: x.items?.map(({ type, id: i }) => ({ type, id: i })), lastDownload: x.lastDownload } : null, own: news?.base?.courses?.[id] };
      }),
    };
  }

  // m.cfg: the settings a Moodle page carries, for the session key.
  async function check(m, sender) {
    const { settings, lang } = await strings();
    if (!settings.checkNews) return { ok: false };
    const page = S.readPage(m.cfg), site = S.baseOf(m.url || sender.url || '');
    if (!page?.key || page.user === 0 || S.baseOf(page.url) !== site || Date.now() - started < 120000) return { ok: false };
    const { last, courses } = await choose(site);
    if (Date.now() - (last?.at || 0) < (m.now ? 1 / 60 : HOURS) * 36e5) return { ok: false };
    started = Date.now();
    const r = await askOffscreen({ type: 'news-check', job: { site, key: page.key, lang, settings: { fileTypes: settings.fileTypes }, courses, last } });
    if (!r.ok) started = 0;
    return r;
  }
  on('mh-news-check', check);
  on('off-news', async (m) => {
    started = 0;
    const key = S.key(N.NAME, m.site), last = (await chrome.storage.local.get(key))[key];
    await chrome.storage.local.set({ [key]: m.result || { courses: {}, deadlines: [], base: {}, ...last, error: m.error, at: last?.at || 0 } });
  });
  on('mh-news-seen', async (m) => {
    const key = S.key(N.NAME, m.site), last = (await chrome.storage.local.get(key))[key];
    if (last) await chrome.storage.local.set({ [key]: N.acknowledge(last) });
  });

  MH.newsCount = async () => {
    const settings = await getSettings();
    return settings.checkNews ? (await N.current(S.baseOf(settings.moodleUrl)))?.count || 0 : 0;
  };
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== 'local') return;
    if (Object.keys(c).some((k) => k.startsWith(N.NAME) || k.startsWith('seen_')) || !!c.settings?.oldValue?.checkNews !== !!c.settings?.newValue?.checkNews || c.settings?.oldValue?.moodleUrl !== c.settings?.newValue?.moodleUrl) MH.updateBadge();
  });
})(self.MH = self.MH || {});
