// Queue for long AI work (summaries, cards, analyses). One task at a time: a
// model on a laptop has no room for two. The work itself runs in the offscreen
// page (offscreen-ai.js), because Chrome stops a service worker that waits more
// than 30 seconds for an answer.
//   task: { kind, ref, title, course, courseName, params }
(function (MH) {
  'use strict';
  const { on, setJob, getJob, askOffscreen, strings, notify, randomId } = MH;
  const QUEUE = 'mhAiQueue'; // { tasks, done, failed }
  // Nothing after these can work either, so the queue waits for the user.
  const FATAL = /^ai-(?:server|blocked|model|memory|off)$/;
  let release = null; // while tasks run
  function hold() {
    if (release) return;
    const free = MH.hold('ai'), timer = setInterval(look, 20000);
    release = () => { free(); clearInterval(timer); release = null; };
  }

  // Two tabs may add work together, and an ended task may report while this
  // worker is still starting: whatever touches the queue waits for its turn.
  let chain = Promise.resolve();
  const inTurn = (fn) => (chain = chain.catch(() => {}).then(fn));
  const read = async () => (await chrome.storage.local.get(QUEUE))[QUEUE] || { tasks: [], done: 0, failed: 0 };
  const write = (q) => chrome.storage.local.set({ [QUEUE]: q });
  const same = (a, b) => a.kind === b.kind && a.ref === b.ref;
  const running = async () => (await getJob('ai'))?.state === 'running';

  async function pump() {
    const { busy, last } = await askOffscreen({ type: 'ai-busy' });
    if (busy) return hold();
    // Chrome may have stopped this worker just before the task ended; without
    // this the finished task would start again from the beginning.
    if (last) { await settle(last); if (!(await running())) return; }
    const q = await read(), task = q.tasks[0];
    if (!task) return finish(q);
    const { settings, lang } = await strings();
    if (!settings.aiEnabled || !(await MH.ai.prepare(settings))) return stop('ai-off');
    hold();
    await setJob('ai', { state: 'running', phase: 'work', title: task.title || '', kind: task.kind, ref: task.ref, step: 0, steps: 0, done: q.done, failed: q.failed, total: q.done + q.tasks.length, current: '' });
    const r = await askOffscreen({ type: 'ai-run', task, lang, exam: await MH.examOptions(), config: { url: settings.aiUrl, model: settings.aiModel, embedModel: settings.aiEmbedModel } });
    if (!r.ok && r.error !== 'busy') await stop(r.error || 'other');
  }
  // The page that does the work can disappear, for one when it runs out of
  // memory. The task goes on from its last step, but not again and again.
  const look = () => inTurn(async () => {
    if (!(await running())) return;
    const { busy, last } = await askOffscreen({ type: 'ai-busy' }), q = await read(), task = q.tasks[0];
    if (busy || last || !task) return;
    task.lost = (task.lost || 0) + 1;
    await write(q);
    if (task.lost > 2) await settle({ id: task.id, error: 'other', title: task.title });
    if (await running()) await pump();
  });
  async function stop(message) {
    release?.();
    await setJob('ai', { state: 'error', message, finishedAt: Date.now(), current: '' });
  }
  async function finish({ done, failed }) {
    release?.();
    await chrome.storage.local.remove(QUEUE);
    if (!(await running())) return;
    await setJob('ai', { state: 'done', done, failed, total: done, finishedAt: Date.now(), current: '' });
    const { t } = await strings();
    if (done > failed) notify(t('notif.ai.done', { n: done - failed }));
  }
  // A task ended. Safe to call twice for the same one.
  async function settle({ id, error, title }) {
    const q = await read();
    if (error === 'cancelled' || !q.tasks.some((x) => x.id === id) || !(await running())) return;
    if (FATAL.test(error)) {
      await stop(error);
      const { t } = await strings();
      return notify(`${t('job.ai.error')}. ${t(`err.${error}`)}`);
    }
    await write({ tasks: q.tasks.filter((x) => x.id !== id), done: q.done + 1, failed: q.failed + (error ? 1 : 0) });
    if (error) await setJob('ai', { failures: [...((await getJob('ai'))?.failures || []), { name: title || '', message: error }].slice(-20) });
  }

  on('mh-ai-add', async ({ tasks }) => {
    if (!(await strings()).settings.aiEnabled) return { ok: false, error: 'ai-off' };
    return inTurn(async () => {
      const q = await read(), fresh = !(await running());
      if (fresh) q.done = q.failed = 0;
      for (const x of tasks) if (!q.tasks.some((y) => same(x, y))) q.tasks.push({ id: randomId(), ...x });
      await write(q);
      if (fresh) await setJob('ai', { id: randomId(), startedAt: Date.now(), failures: [], state: 'running', phase: 'load', title: q.tasks[0]?.title || '', message: '' }, { fresh: true });
      await setJob('ai', { total: q.done + q.tasks.length });
      await pump();
      return { ok: true };
    });
  });
  on('mh-ai-resume', () => inTurn(async () => {
    if (!(await read()).tasks.length) return { ok: false, error: 'nothing to resume' };
    await setJob('ai', { state: 'running', message: '' });
    await pump();
    return { ok: true };
  }));
  on('mh-ai-cancel', () => inTurn(async () => {
    await chrome.storage.local.remove(QUEUE);
    await askOffscreen({ type: 'ai-cancel' });
    release?.();
    await setJob('ai', { state: 'cancelled', finishedAt: Date.now(), current: '' });
    return { ok: true };
  }));

  on('off-ai-status', async ({ patch }) => {
    if (!(await running())) return;
    hold(); // the worker restarted in between
    await setJob('ai', patch);
  });
  // Also after a cancelled one: new work may be waiting for it to let go.
  on('off-ai-end', (msg) => inTurn(async () => { await settle(msg); if (await running()) await pump(); return { ok: true }; }));

  // After Chrome stopped this worker: the offscreen page usually went on.
  const resume = () => inTurn(async () => { if (await running()) await pump(); });
  Object.assign(MH, { resumeAi: resume, checkAi: look });
})(self.MH = self.MH || {});
