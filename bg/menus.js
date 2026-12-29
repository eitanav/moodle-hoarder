// Right-click menu on Moodle links, and the queue counter on the icon.
(function (MH) {
  'use strict';
  const { notify, strings } = MH;
  const QUEUE = 'rightClickQueue';
  const PAGES = ['*://*.ariel.ac.il/*'];
  const LINKS = ['*://*.ariel.ac.il/*'];

  let building = Promise.resolve();
  function rebuild() {
    building = building.then(async () => {
      const { settings, t } = await strings();
      await chrome.contextMenus.removeAll();
      const add = (id, key) => chrome.contextMenus.create({ id, title: t(key), contexts: ['link'], documentUrlPatterns: PAGES, targetUrlPatterns: LINKS }, () => void chrome.runtime.lastError);
      if (settings.rightClickBehavior !== 'queue') add('mh-now', 'menu.now');
      if (settings.rightClickBehavior !== 'immediate') add('mh-queue', 'menu.queue');
    }).catch((e) => console.warn('[MH] menus', e));
    return building;
  }

  async function badge() {
    const n = (await chrome.storage.local.get(QUEUE))[QUEUE]?.length || 0;
    await chrome.action.setBadgeBackgroundColor({ color: '#c2264b' });
    await chrome.action.setBadgeText({ text: n ? String(n) : '' });
  }

  let queueChain = Promise.resolve();
  const enqueue = (entry) => (queueChain = queueChain.catch(() => {}).then(async () => {
    const list = (await chrome.storage.local.get(QUEUE))[QUEUE] || [];
    if (list.some((e) => e.url === entry.url)) return;
    await chrome.storage.local.set({ [QUEUE]: [...list, { ...entry, addedAt: Date.now() }] });
  }));

  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    const url = info.linkUrl;
    if (!url) return;
    const { settings, t } = await strings();
    if (info.menuItemId === 'mh-queue') return enqueue({ url, linkText: '', pageUrl: tab?.url || '' });
    // A real file goes straight to Chrome. Everything else on Moodle is a page
    // that leads to the file, so the engine opens it first.
    if (/\/pluginfile\.php\//.test(url)) {
      const r = await MH.saveUrl({ url, filename: MH.sanitizeFilename(MH.filenameFromUrl(url)) || undefined, saveAs: settings.rightClickSaveAs });
      if (!r.ok && !r.cancelled) notify(t('notif.save.failed', { name: '', error: r.error }));
      return;
    }
    const course = url.match(/\/course\/view\.php\?(?:[^#]*&)?id=(\d+)/);
    const r = await MH.startCourseJob(course ? { kind: 'courses', courses: [{ courseUrl: url, courseId: course[1], courseName: '' }] } : { kind: 'link', entries: [{ url, linkText: '' }] });
    if (!r.ok) notify(t(r.error === 'busy' ? 'err.busy' : 'notif.course.failed', { error: r.error }));
  });

  Object.assign(MH, { rebuildMenus: rebuild, updateBadge: badge });
})(self.MH = self.MH || {});
