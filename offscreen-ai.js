// Runs one AI task at a time for bg/ai.js. The kinds of work register here:
//   MH.aiTasks.summary = async (ctx) => { ... }   saves its own result
// ctx: { task, lang, signal, ai, exam, step(name, fn), progress(done, of, current) }
// exam: options for findHighlights as the user set them (this page has no
// chrome.storage); read when the task starts, so the latest corrections count.
// step() keeps what fn returned until the task ends, so that a long lecture
// goes on from the middle after the browser was closed.
(function (MH) {
  'use strict';
  const { MHError } = MH;
  const tell = (msg) => chrome.runtime.sendMessage(msg).catch(() => undefined);
  MH.aiTasks = MH.aiTasks || {};
  let now = null;  // { id, ctl }
  let last = null; // how the previous task ended, until the worker knows it

  // Steps of a task that failed or was stopped wait for another try, but not
  // for ever.
  async function dropOldSteps() {
    const old = Date.now() - 14 * 864e5;
    for (const n of await MH.idb.byIndex('notes', 'ref', IDBKeyRange.bound('step|', 'step|\uffff'))) if (n.at < old) await MH.idb.del('notes', n.id);
  }

  async function run(task, lang, exam) {
    const ctl = new AbortController();
    now = { id: task.id, ctl }; last = null;
    const beat = setInterval(() => tell({ type: 'off-ai-status', patch: {} }), 15000);
    const prefix = `step|${task.kind}|${task.ref}|`;
    let error = '';
    try {
      const fn = MH.aiTasks[task.kind];
      if (!fn) throw new Error(`unknown task ${task.kind}`);
      await dropOldSteps().catch(() => {});
      const st = await MH.ai.status();
      if (st.state !== 'ready') throw new MHError({ 'no-server': 'ai-server', blocked: 'ai-blocked', 'no-model': 'ai-model' }[st.state] || 'ai-server');
      await fn({
        task, lang, exam, signal: ctl.signal, ai: MH.ai,
        async step(name, make) {
          if (ctl.signal.aborted) throw new MHError('cancelled');
          const id = `${prefix}${MH.ai.config.model}|${name}`;
          const kept = await MH.idb.get('notes', id);
          if (kept) return kept.data;
          const data = await make();
          await MH.idb.put('notes', { id, ref: prefix, kind: 'step', data, at: Date.now() });
          return data;
        },
        progress: (step, steps, current = '') => tell({ type: 'off-ai-status', patch: { step, steps, current } }),
      });
      await MH.idb.deleteByIndex('notes', 'ref', prefix);
    } catch (e) {
      error = ctl.signal.aborted ? 'cancelled' : e.code || e.message || 'other';
      if (error !== 'cancelled') console.error('[MH] ai', task.kind, e);
    }
    clearInterval(beat);
    const end = last = { id: task.id, error, title: task.title };
    now = null;
    // The message wakes the worker. When Chrome stops it in that very moment the
    // message is lost, and nothing else would wake it: say it again until it is
    // confirmed. Hearing it twice does no harm (settle in bg/ai.js).
    for (let wait = 500; last === end; wait = Math.min(wait * 2, 30000)) {
      const heard = await Promise.race([tell({ type: 'off-ai-end', ...end }), MH.sleep(20000)]);
      if (last !== end) break; // the next task began
      if (heard) last = null; else await MH.sleep(wait);
    }
  }

  const handlers = {
    'ai-busy': () => ({ busy: !!now, last: now ? null : last }),
    'ai-run': ({ task, lang, config, exam }) => {
      if (now) return { ok: false, error: 'busy' };
      MH.ai.configure(config);
      run(task, lang, exam);
      return { ok: true };
    },
    'ai-cancel': () => { now?.ctl.abort(); return { ok: true }; },
  };
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.to !== 'offscreen' || !MH.site.fromUs(sender) || !handlers[msg.type]) return;
    Promise.resolve().then(() => handlers[msg.type](msg)).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.code || e?.message || e) }));
    return true;
  });
})(self.MH = self.MH || {});
