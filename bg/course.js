// Course downloads. The work itself runs in the offscreen page (offscreen.js),
// so it goes on after the popup closes. This side starts it, saves the ZIPs
// and keeps the books: "seen" items, click counts, history, notifications.
(function (MH) {
  'use strict';
  const { on, setJob, getJob, notify, appendHistory, askOffscreen, saveUrl, strings, itemKey, isoDate } = MH;
  const PENDING = 'mhCoursePending';
  let release = null;

  const engineSettings = (s) => ({ zipLayout: s.zipLayout, includeGrades: s.includeGrades, includeJson: s.includeJson, includeIndex: s.includeIndex, fileTypes: s.fileTypes, smartNames: s.smartNames });

  async function start(job, { resumed = false } = {}) {
    if ((await getJob('course'))?.state === 'running' && (await askOffscreen({ type: 'course-busy' })).busy) return { ok: false, error: 'busy' };
    const { settings } = await strings();
    const seenKeys = job.courses?.map((c) => `seen_${c.courseId}`) || [];
    const seen = seenKeys.length ? await chrome.storage.local.get(seenKeys) : {};
    const payload = {
      ...job, resumed, id: MH.randomId(), settings: { ...engineSettings(settings), shareMode: !!job.shareMode },
      version: chrome.runtime.getManifest().version,
      courses: job.courses?.map((c) => ({ ...c, prevSeen: seen[`seen_${c.courseId}`] || null })),
    };
    await chrome.storage.local.set({ [PENDING]: job });
    await setJob('course', {
      id: payload.id, state: 'running', phase: 'scan', startedAt: Date.now(), done: 0, total: 0, failed: 0, current: '', message: '', failures: [],
      title: job.courses?.length === 1 ? job.courses[0].courseName : '', courseIndex: 1, courseCount: job.courses?.length || 0, kind: job.kind || 'courses',
    }, { fresh: true });
    release?.();
    release = MH.hold('course');
    const r = await askOffscreen({ type: 'course-start', job: payload });
    if (!r.ok) { release(); await setJob('course', { state: 'error', message: r.error || '', finishedAt: Date.now() }); }
    return r;
  }

  on('mh-course-start', (m) => start({ kind: 'courses', courses: m.courses, shareMode: m.shareMode }));
  on('mh-course-resume', async () => {
    const job = (await chrome.storage.local.get(PENDING))[PENDING];
    return job ? start(job, { resumed: true }) : { ok: false, error: 'nothing to resume' };
  });
  on('mh-course-cancel', async () => {
    const r = await askOffscreen({ type: 'course-cancel' });
    if (!r.busy) await setJob('course', { state: 'cancelled', finishedAt: Date.now(), current: '' });
    return { ok: true };
  });

  // ----- From the offscreen page -----
  on('off-course-status', async (m) => {
    const job = await getJob('course');
    if (job?.id === m.id && job.state === 'running') await setJob('course', m.patch);
    if (!release) release = MH.hold('course'); // the worker restarted mid-job
  });

  on('off-course-save', async (m) => {
    const { settings } = await strings();
    const { type, blobUrl, ...meta } = m;
    const saved = await saveUrl({ url: blobUrl, filename: m.filename, saveAs: settings.saveAs, label: m.filename, then: { ...meta, kind: 'course' } });
    return saved.ok ? { ok: true } : { ok: false, cancelled: saved.cancelled, error: saved.error };
  });
  // Chrome accepts a download before the "Save as" window is answered and
  // before anything is written, so the books wait for the file itself.
  MH.afterSave.course = async (m, { url, ok, cancelled, error }) => {
    if (ok) {
      if (m.course) { await rememberCourse(m.course); await forgetPending(m.course); }
      await appendHistory({
        type: m.course ? 'course' : 'queue', title: m.title, courseId: m.course?.courseId, sourceUrl: m.course?.courseUrl || '', startedAt: m.startedAt,
        status: m.failed ? 'partial' : 'success', itemCount: m.itemCount, successCount: m.itemCount - m.failed, failedCount: m.failed, fileCount: m.fileCount, bytes: m.size, filename: m.filename,
      });
      if (m.queueDone) await dropFromQueue(m.queueDone);
    }
    await askOffscreen({ type: 'course-saved', blobUrl: url, ok, cancelled, error });
  };
  // "Continue" must not fetch again a course that is already on the disk.
  async function forgetPending({ courseUrl }) {
    const job = (await chrome.storage.local.get(PENDING))[PENDING];
    if (job?.courses?.length > 1) await chrome.storage.local.set({ [PENDING]: { ...job, courses: job.courses.filter((c) => c.courseUrl !== courseUrl) } });
  }

  on('off-course-end', async (m) => {
    release?.(); release = null;
    const job = await getJob('course');
    if (job?.id !== m.id) return;
    const { t, lang } = await strings();
    if (m.state !== 'error') await chrome.storage.local.remove(PENDING);
    await setJob('course', { state: m.state, finishedAt: Date.now(), current: '', message: m.message || '', ...m.patch });
    const many = job.courseCount > 1;
    if (m.state === 'done' && !m.patch.files) notify(t('job.course.nothing'));
    else if (m.state === 'done') notify(m.patch.failed ? t('notif.course.partial', { title: many ? t('courses.count', { n: Number(m.patch.title) }) : m.patch.title, files: m.patch.files, failed: m.patch.failed }) : t(many ? 'notif.courses.done' : 'notif.course.done', { k: m.patch.title, name: m.patch.title, n: m.patch.files }));
    else if (m.state === 'error') notify(m.message === 'auth' ? t('err.auth') : t('notif.course.failed', { error: reasonText(lang, m.message) }));
  });

  async function rememberCourse({ courseId, courseName, courseUrl, downloaded, known }) {
    if (!courseId) return;
    const key = `seen_${courseId}`;
    const s = await chrome.storage.local.get([key, 'mh-course-clicks']);
    // Merge: downloading only the new files used to forget all the old ones,
    // which then showed up as "new" again.
    const items = new Map((s[key]?.items || []).map((i) => [itemKey(i), i]));
    for (const i of downloaded) items.set(itemKey(i), { ...items.get(itemKey(i)), ...i });
    const clicks = s['mh-course-clicks'] || {};
    await chrome.storage.local.set({
      [key]: { ...s[key], items: [...items.values()], known: [...new Set([...(s[key]?.known || []), ...known])], lastDownload: Date.now(), courseName, courseUrl },
      'mh-course-clicks': { ...clicks, [courseId]: (clicks[courseId] || 0) + 1 },
    });
  }

  // ----- Right-click queue -----
  const QUEUE = 'rightClickQueue';
  const queueKey = (e) => `${e.addedAt}|${e.url}`;
  async function dropFromQueue(keys) {
    const list = (await chrome.storage.local.get(QUEUE))[QUEUE] || [];
    await chrome.storage.local.set({ [QUEUE]: list.filter((e) => !keys.includes(queueKey(e))) });
  }
  on('mh-queue-download', async () => {
    const list = (await chrome.storage.local.get(QUEUE))[QUEUE] || [];
    if (!list.length) return { ok: false, error: 'empty' };
    return start({ kind: 'queue', entries: list.map((e) => ({ ...e, key: queueKey(e) })), filename: `moodle-hoarder-queue_${isoDate()}.zip` });
  });

  Object.assign(MH, { startCourseJob: start });
})(self.MH = self.MH || {});
