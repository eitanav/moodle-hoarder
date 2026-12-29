// Optional notification the day before a deadline. Works only from the list
// saved the last time the user opened the extension on the dashboard; it never
// visits Moodle on its own.
(function (MH) {
  'use strict';
  const ALARM = 'mh-deadlines', SENT = 'mhRemindersSent';

  async function sync() {
    const { settings } = await MH.strings();
    const existing = await chrome.alarms.get(ALARM);
    if (settings.deadlineReminders && !existing) await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 60 });
    else if (!settings.deadlineReminders && existing) await chrome.alarms.clear(ALARM);
  }

  chrome.alarms.onAlarm.addListener(async (a) => {
    if (a.name !== ALARM) return;
    const { settings, t, lang } = await MH.strings();
    if (!settings.deadlineReminders) return;
    const s = await chrome.storage.local.get(['deadlinesSnapshot', 'hiddenDeadlines', SENT]);
    const now = Date.now(), hidden = new Set(s.hiddenDeadlines || []), sent = s[SENT] || {};
    const due = (s.deadlinesSnapshot?.deadlines || []).filter((d) => d.due > now && d.due - now <= 864e5 && !hidden.has(d.id) && sent[d.id] !== d.due);
    if (!due.length) return;
    for (const d of due) sent[d.id] = d.due;
    for (const [id, at] of Object.entries(sent)) if (at < now) delete sent[id];
    await chrome.storage.local.set({ [SENT]: sent });
    const when = (d) => new Date(d.due).toLocaleString(lang === 'he' ? 'he-IL' : 'en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
    MH.notify(due.map((d) => `${d.title || ''} (${when(d)})`).join('\n'), t('notif.deadline.title'));
  });

  MH.syncReminders = sync;
})(self.MH = self.MH || {});
