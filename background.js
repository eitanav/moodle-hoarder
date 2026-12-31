// Service worker. The parts live in bg/; this file wires them to Chrome's
// events. Listeners must be registered on every start, before any await.
importScripts(
  'settings.js', 'i18n.js', 'strings/study.js', 'strings/site.js', 'strings/exam.js', 'strings/transcriber.js',
  'lib/util.js', 'lib/net.js', 'lib/site.js', 'lib/campus.js', 'lib/dates.js', 'lib/idb.js', 'lib/transcript.js', 'lib/exam-model.js', 'lib/classify.js', 'lib/highlights.js', 'lib/zoom-list.js', 'lib/ai.js', 'lib/transcriber.js', 'lib/news.js',
  'bg/common.js', 'bg/menus.js', 'bg/course.js', 'bg/site.js', 'bg/zoom-player.js', 'bg/zoom.js', 'bg/reminders.js', 'bg/ai.js', 'bg/session.js', 'bg/news.js', 'bg/transcriber.js',
);
importScripts('dev/research.js'); // dev-only

chrome.runtime.onInstalled.addListener(async () => {
  MH.rebuildMenus();
  MH.updateBadge();
  MH.syncReminders();
  await migrate();
  await MH.scheduleCleanUp();
});
chrome.runtime.onStartup.addListener(() => { MH.rebuildMenus(); MH.updateBadge(); MH.syncReminders(); MH.scheduleCleanUp(); });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.rightClickQueue) MH.updateBadge();
  if (changes.settings) {
    const a = changes.settings.oldValue || {}, b = changes.settings.newValue || {};
    if (a.rightClickBehavior !== b.rightClickBehavior || a.uiLanguage !== b.uiLanguage) MH.rebuildMenus();
    if (a.deadlineReminders !== b.deadlineReminders) MH.syncReminders();
  }
});

// Leftovers from versions before 3.0.
async function migrate() {
  const all = await chrome.storage.local.get(null);
  const old = Object.keys(all).filter((k) => k.startsWith('ckpt_') || ['mhDlStatus', 'mhTrStatus', 'mhDlPending'].includes(k));
  if (old.length) await chrome.storage.local.remove(old);
}

// Session storage empties when the browser or the extension restarts. So: flag
// present = Chrome only stopped this worker, carry on; flag missing = a new
// session, where the user decides whether to continue.
(async () => {
  const { mhSession } = await chrome.storage.session.get('mhSession');
  await chrome.storage.session.set({ mhSession: true });
  if (mhSession) {
    MH.resumeZoomJobs();
    MH.resumeAi();
    MH.resumeLocal();
    MH.checkCourseJob();
  } else {
    await chrome.storage.local.remove(['mhPopupState']);
    MH.markInterrupted().then(MH.resumeLocal);
  }
})();
