// Course downloads. The work itself runs in the offscreen page (offscreen.js),
// so it goes on after the popup closes. This side starts it, saves the ZIPs
// and keeps the books: "seen" items, click counts, history, notifications.
(function (MH) {
  'use strict';
  const { on, setJob, getJob, notify, appendHistory, askOffscreen, saveUrl, strings, itemKey, isoDate } = MH;
  const PENDING = 'mhCoursePending';
  // Two Moodles can both have a course 101, see lib/site.js.
  const seenKey = (c) => `seen_${MH.site.scoped(c.courseUrl, c.courseId)}`;

  const engineSettings = (s) => ({ zipLayout: s.zipLayout, includeGrades: s.includeGrades, includeJson: s.includeJson, includeIndex: s.includeIndex, fileTypes: s.fileTypes, smartNames: s.smartNames, unpackFolders: s.unpackFolders, shortSections: s.shortSections, exportMarkdown: s.exportMarkdown, keepCourseText: s.keepCourseText });

  // Starting, stopping and looking after a job come one after the other. Making
  // the offscreen page takes a moment, and a click on "cancel" in that moment
  // found nothing to cancel.
  let chain = Promise.resolve();
  const inTurn = (fn) => (chain = chain.catch(() => {}).then(fn));

  let release = null; // while a job runs
  function hold() {
    if (release) return;
    const free = MH.hold('course'), timer = setInterval(check, 20000);
    release = () => { free(); clearInterval(timer); release = null; };
  }
  // The page that does the work can disappear, for one when it runs out of
  // memory. Then nothing else would ever end the job.
  const check = () => inTurn(async () => {
    const job = await getJob('course');
    if (job?.state !== 'running') return;
    if (await chrome.offscreen.hasDocument()) { const r = await askOffscreen({ type: 'course-busy' }); if (r.error || r.id === job.id) return; }
    if ((await getJob('course'))?.id === job.id) await MH.markInterrupted('course');
    release?.();
  });

  const start = (job, options) => inTurn(() => begin(job, options));
  async function begin(job, { resumed = false } = {}) {
    if ((await getJob('course'))?.state === 'running' && (await askOffscreen({ type: 'course-busy' })).busy) return { ok: false, error: 'busy' };
    const urls = (job.courses || job.entries || []).map((x) => x.courseUrl || x.url).filter((u) => MH.site.isMoodle(u));
    for (const u of new Set(urls.map(MH.site.baseOf))) if (!(await MH.site.hasAccess(u))) return { ok: false, error: 'permission' };
    const { settings, lang } = await strings();
    const seenKeys = job.courses?.map(seenKey) || [];
    const seen = seenKeys.length ? await chrome.storage.local.get(seenKeys) : {};
    const payload = {
      ...job, resumed, lang, id: MH.randomId(), settings: { ...engineSettings(settings), shareMode: !!job.shareMode },
      version: chrome.runtime.getManifest().version,
      courses: job.courses?.map((c) => ({ ...c, prevSeen: seen[seenKey(c)] || null })),
    };
    await chrome.storage.local.set({ [PENDING]: job });
    await setJob('course', {
      id: payload.id, state: 'running', phase: 'scan', startedAt: Date.now(), done: 0, total: 0, failed: 0, current: '', message: '', failures: [],
      title: job.courses?.length === 1 ? job.courses[0].courseName : '', courseIndex: 1, courseCount: job.courses?.length || 0, kind: job.kind || 'courses', site: MH.site.baseOf(urls[0]),
    }, { fresh: true });
    hold();
    const r = await askOffscreen({ type: 'course-start', job: payload });
    if (!r.ok) { release?.(); await setJob('course', { state: 'error', message: r.error || '', finishedAt: Date.now() }); }
    return r;
  }

  on('mh-course-start', (m) => start({ kind: 'courses', courses: m.courses, shareMode: m.shareMode }));
  on('mh-course-resume', async () => {
    const job = (await chrome.storage.local.get(PENDING))[PENDING];
    return job ? start(job, { resumed: true }) : { ok: false, error: 'nothing to resume' };
  });
  // With nothing at work there, nobody else will write down how the job ended.
  async function halt(end) {
    const r = await askOffscreen({ type: 'course-cancel' });
    if (r.busy || (await getJob('course'))?.state !== 'running') return;
    await setJob('course', { ...end, finishedAt: Date.now(), current: '' });
    release?.();
  }
  on('mh-course-cancel', () => inTurn(() => halt({ state: 'cancelled' })));

  // Files already fetched stay in the cache for a day, so going on later does
  // not start from the beginning. The mark is kept in the job itself: this
  // worker may be stopped before the offscreen page answers.
  on('mh-course-pause', () => inTurn(async () => {
    if ((await getJob('course'))?.state !== 'running') return { ok: false };
    await setJob('course', { pausing: true });
    await halt({ state: 'paused' });
    return { ok: true };
  }));

  // Stopped by something that went wrong here, not by the user: `reason` is
  // what the strip says, and the download can go on once it is gone.
  const stop = (reason) => inTurn(async () => {
    await setJob('course', { stopping: reason });
    await halt({ state: 'error', message: reason });
  });

  // ----- From the offscreen page -----
  on('off-course-status', async (m) => {
    const job = await getJob('course');
    if (job?.id !== m.id || job.state !== 'running') return; // a last word from a job that is over
    hold(); // the worker may have restarted
    await setJob('course', m.patch);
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
        type: m.course ? 'course' : 'queue', title: m.title, courseId: m.course && MH.site.scoped(m.course.courseUrl, m.course.courseId), sourceUrl: m.course?.courseUrl || '', startedAt: m.startedAt,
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

  // May come twice, see runJob in offscreen.js.
  on('off-course-end', async (m) => {
    const job = await getJob('course');
    if (job?.id !== m.id || !['running', 'interrupted'].includes(job.state)) return;
    if (m.state === 'cancelled' && job.stopping) { m.state = 'error'; m.message = job.stopping; }
    const { t, lang, settings } = await strings();
    const state = m.state === 'cancelled' && job.pausing ? 'paused' : m.state;
    if (state !== 'error' && state !== 'paused') await chrome.storage.local.remove(PENDING);
    await setJob('course', { state, finishedAt: Date.now(), current: '', message: m.message || '', ...m.patch });
    release?.();
    const many = job.courseCount > 1;
    if (m.state === 'done' && !m.patch.files) notify(t('job.course.nothing'));
    else if (m.state === 'done') notify(m.patch.failed ? t('notif.course.partial', { title: many ? t('courses.count', { n: Number(m.patch.title) }) : m.patch.title, files: m.patch.files, failed: m.patch.failed }) : t(many ? 'notif.courses.done' : 'notif.course.done', { k: m.patch.title, name: m.patch.title, n: m.patch.files }));
    // With "continue after login" bg/session.js says it, after its own try.
    else if (m.state === 'error' && !(m.message === 'auth' && settings.resumeAfterLogin && job.site)) notify(m.message === 'auth' ? t('err.auth') : t('notif.course.failed', { error: reasonText(lang, m.message) }));
  });

  async function rememberCourse({ courseId, courseName, courseUrl, downloaded, known }) {
    if (!courseId) return;
    const key = seenKey({ courseId, courseUrl }), own = key.slice(5);
    const s = await chrome.storage.local.get([key, 'mh-course-clicks']);
    // Merge: downloading only the new files used to forget all the old ones,
    // which then showed up as "new" again.
    const items = new Map((s[key]?.items || []).map((i) => [itemKey(i), i]));
    for (const i of downloaded) items.set(itemKey(i), { ...items.get(itemKey(i)), ...i });
    const clicks = s['mh-course-clicks'] || {};
    await chrome.storage.local.set({
      [key]: { ...s[key], items: [...items.values()], known: [...new Set([...(s[key]?.known || []), ...known])], lastDownload: Date.now(), courseName, courseUrl },
      'mh-course-clicks': { ...clicks, [own]: (clicks[own] || 0) + 1 },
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

  Object.assign(MH, { startCourseJob: start, stopCourseJob: stop, checkCourseJob: check });
})(self.MH = self.MH || {});
