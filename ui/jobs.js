// Strips that show what runs in the background. They read the job records the
// service worker keeps in storage, so they are right even if the popup was
// closed the whole time.
(function (MH) {
  'use strict';
  const { h, icon, send } = MH;
  const KEYS = ['course', 'transcripts', 'videos', 'ai', 'local'];

  // Will it go on by itself after a login? bg/session.js waits for half a day.
  const waits = (j) => !!j.waiting && Date.now() - j.finishedAt < 12 * 36e5;

  function describe(key, j) {
    const n = { done: j.done || 0, total: j.total || 0, failed: j.failed || 0 };
    const title = j.title || '';
    if (key === 'ai') return describeAi(j);
    if (key === 'local') return describeLocal(j);
    if (j.state === 'running') {
      const sub = { scan: 'job.scan', download: 'job.current', extract: 'job.current', capture: 'job.capture', zip: 'job.zip', text: 'job.text', resolve: 'job.resolve' }[j.phase] || 'job.current';
      let progress = n.total ? n.done / n.total : 0;
      let extra = '';
      if (key === 'videos' && j.size) {
        extra = `${MH.formatSize(j.received)} / ${MH.formatSize(j.size)}`;
        progress = (n.done + (j.parallel || 1) * (j.received / j.size)) / n.total;
      }
      const where = j.courseCount > 1 ? t('job.course.of', { i: j.courseIndex, n: j.courseCount }) + ' · ' : '';
      return { title: t(`job.${key}.running`, { title }), sub: where + t(sub, { name: j.current || title, i: j.resolved || 0, n: j.toResolve || 0 }), side: extra || (n.total ? `${n.done}/${n.total}` : ''), progress: Math.min(1, progress) };
    }
    if (j.state === 'done') {
      if (key === 'course') return { title: j.empty && !j.files ? t('job.course.nothing') : t('job.course.done', { n: j.files || 0, size: MH.formatSize(j.bytes) }), sub: j.kind === 'courses' && j.courseCount > 1 ? (j.title > 0 ? t('job.courses.done', { n: j.title }) : '') : title };
      const ok = n.total - n.failed;
      const good = j.kind === 'links' ? 'job.links.done' : `job.${key}.done`;
      return { title: t(good, { ok, n: n.total }), sub: j.highlights ? t('job.highlights', { n: j.highlights }) : title };
    }
    if (j.state === 'interrupted' || j.state === 'paused') return { title: t(`job.${j.state}`), sub: `${title} ${n.total ? `(${n.done}/${n.total})` : ''}`.trim() };
    return { title: t('job.error'), sub: waits(j) ? t('job.auth.waiting') : j.message ? errText(j.message) : title };
  }

  function describeAi(j) {
    if (j.state === 'running') {
      const part = j.steps ? j.step / j.steps : 0;
      return { title: t('job.ai.running', { title: j.title || '' }), sub: j.current || t('job.ai.load'), side: j.total > 1 ? `${(j.done || 0) + 1}/${j.total}` : j.steps ? `${j.step}/${j.steps}` : '', progress: j.total ? ((j.done || 0) + part) / j.total : part };
    }
    if (j.state === 'done') return { title: t('job.ai.done', { n: (j.done || 0) - (j.failed || 0) }) };
    if (j.state === 'interrupted') return { title: t('job.ai.interrupted'), sub: j.title };
    return { title: t('job.ai.error'), sub: errText(j.message) };
  }

  // bg/transcriber.js: a recording on its way to the transcription tool, or in it.
  function describeLocal(j) {
    if (j.state === 'running') {
      const moving = (j.step === 'get' || j.step === 'send') && j.size, minutes = j.eta && Math.max(1, Math.round(j.eta / 60));
      const sub = [t(`job.local.step.${j.step}`, { name: j.current }), moving && `${MH.formatSize(j.received)} / ${MH.formatSize(j.size)}`, j.step === 'run' && minutes && t('tr.left', { n: minutes }), j.notice && j.step === 'run' && t(/^cpu/.test(j.notice) ? 'tr.notice.cpu' : 'tr.notice.less')].filter(Boolean).join(' · ');
      return { title: t('job.local.running', { title: j.title || '' }), sub, side: j.total > 1 ? `${j.done}/${j.total}` : '', progress: moving ? j.received / j.size : j.share || 0 };
    }
    if (j.state === 'done') return { title: j.total > j.failed ? t('job.local.done', { ok: j.total - j.failed, n: j.total }) : t('job.local.failed'), sub: j.title || '' };
    return { title: t('job.local.stopped') };
  }

  const errText = (code) => reasonText(document.documentElement.lang, code);

  function failures(j) {
    const list = j.failures?.map((f) => `${f.name}: ${errText(f.message)}`) || Object.entries(j.reasons || {}).map(([k, n]) => `${errText(k)}: ${n}`);
    if (!list.length || j.state === 'running' && j.failures) return null;
    return h('details', {}, h('summary', {}, t(j.kind === 'local' ? 'job.local.failed.n' : 'job.failed', { n: j.failed || list.length })), h('ul', {}, list.map((s) => h('li', { dir: 'auto' }, s))));
  }

  function strip(key, j) {
    const d = describe(key, j);
    const running = j.state === 'running';
    const own = key === 'course' || key === 'ai' || key === 'local';
    const cancel = () => send(own ? { type: `mh-${key}-cancel` } : { type: 'mh-zoom-cancel', key });
    const canPause = running && key !== 'ai' && key !== 'local';
    const pause = () => send(own ? { type: `mh-${key}-pause` } : { type: 'mh-zoom-pause', key });
    const resume = async () => { const r = await send(own ? { type: `mh-${key}-resume` } : { type: 'mh-zoom-resume', key }); if (r.error === 'nothing to resume') hide(); else if (!r.ok && r.error) say(errText(r.error)); };
    const say = (text) => { const sub = el.querySelector('.sub'); if (sub) sub.textContent = text; else el.append(h('div', { class: 'sub wrap' }, text)); };
    const hide = () => chrome.storage.local.remove([`mhJob_${key}`, { course: 'mhCoursePending', ai: 'mhAiQueue', local: 'mhLocalQueue' }[key] || `mhZoomPending_${key}`]);
    const el = h('div', { class: `job ${j.state}` },
      h('div', { class: 'top' },
        icon({ done: key === 'local' && j.failed === j.total ? 'warn' : 'check', error: 'warn', interrupted: 'warn' }[j.state] || { course: 'down', transcripts: 'text', videos: 'video', ai: 'spark', local: 'text' }[key]),
        h('span', { class: 'title', title: d.title }, d.title),
        running ? h('span', { class: 'num mut side', dir: 'ltr' }, d.side) : null,
        j.highlights && j.state === 'done' ? h('button', { class: 'btn small', onclick: () => MH.openStudy('exam') }, t('hl.open')) : null,
        j.noTranscript && j.state === 'done' ? h('button', { class: 'btn small', onclick: () => MH.openTranscribe() }, t('tr.here')) : null,
        key === 'local' && j.state === 'done' && j.total > j.failed ? h('button', { class: 'btn small', onclick: () => MH.openStudy('exam') }, t('tr.open.study')) : null,
        canPause ? h('button', { class: 'btn small quiet', onclick: (e) => { e.currentTarget.disabled = true; pause(); } }, t('job.pause')) : null,
        key === 'course' ? MH.jobHelp?.(j, resume) : null,
        j.state === 'interrupted' || j.state === 'paused' || (j.state === 'error' && own && !waits(j)) ? h('button', { class: 'btn small', onclick: resume }, t('job.resume')) : null,
        running ? h('button', { class: 'btn small quiet', onclick: (e) => { e.currentTarget.disabled = true; cancel(); } }, t('job.cancel'))
          : h('button', { class: 'btn icon', title: t('job.hide'), 'aria-label': t('job.hide'), onclick: hide }, icon('x'))),
      running && h('div', { class: 'bar wait', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i')),
      (running || d.sub) && h('div', { class: `sub${running && key !== 'local' ? '' : ' wrap'}`, dir: 'auto' }, d.sub),
      failures(j));
    el.dataset.key = key;
    if (running) patch(el, d);
    return el;
  }
  // Progress arrives several times a second. Updating in place keeps the
  // cancel button under the cursor; replacing it swallowed clicks.
  function patch(el, d) {
    el.querySelector('.title').textContent = d.title;
    el.querySelector('.side').textContent = d.side || '';
    el.querySelector('.sub').textContent = d.sub || '\u00a0';
    const bar = el.querySelector('.bar');
    bar.classList.toggle('wait', !d.progress);
    bar.firstChild.style.width = d.progress ? `${d.progress * 100}%` : '';
    bar.setAttribute('aria-valuenow', String(Math.round(d.progress * 100)));
  }

  // onchange(running keys) is called when a job starts or ends.
  function mountJobs(root, onchange) {
    const state = {};
    let before = '';
    const shown = {};
    const draw = () => {
      for (const k of KEYS) {
        const j = state[k], was = shown[k];
        if (!j || j.state === 'cancelled') { was?.el.remove(); delete shown[k]; continue; }
        if (was && was.state === j.state && was.id === j.id && was.waiting === waits(j)) { if (j.state === 'running') patch(was.el, describe(k, j)); continue; }
        const el = strip(k, j);
        if (was) was.el.replaceWith(el); else root.append(el);
        shown[k] = { el, state: j.state, id: j.id, waiting: waits(j) };
      }
      const running = KEYS.filter((k) => state[k]?.state === 'running');
      if (before !== running.join()) { before = running.join(); onchange?.(running); }
    };
    // A finished job is news once. After that it only takes room from the list
    // (one with failures stays for a day, since its details may be needed).
    const SEEN = 'mhJobsSeen';
    let seen = [];
    const remember = () => {
      const now = KEYS.map((k) => state[k]).filter((j) => j?.state === 'done' && j.id && !seen.includes(j.id)).map((j) => j.id);
      if (now.length) chrome.storage.session.set({ [SEEN]: seen = [...seen, ...now].slice(-20) });
    };
    Promise.all([chrome.storage.local.get(KEYS.map((k) => `mhJob_${k}`)), chrome.storage.session.get(SEEN)]).then(([s, x]) => {
      seen = x[SEEN] || [];
      for (const k of KEYS) {
        const j = s[`mhJob_${k}`];
        const old = j?.state === 'done' && (seen.includes(j.id) || Date.now() - j.finishedAt > 864e5);
        if (old && (!j.failed || Date.now() - j.finishedAt > 864e5)) chrome.storage.local.remove(`mhJob_${k}`); else state[k] = j;
      }
      draw(); remember();
    });
    chrome.storage.onChanged.addListener((c, area) => {
      if (area !== 'local') return;
      let hit = false;
      for (const k of KEYS) if (c[`mhJob_${k}`]) { state[k] = c[`mhJob_${k}`].newValue; hit = true; }
      if (hit) { draw(); remember(); }
    });
    // Without a page the tool is asked twice a minute, see bg/transcriber.js.
    setInterval(() => { if (state.local?.state === 'running' && !document.hidden) send({ type: 'mh-local-poll' }); }, 4000);
    return state;
  }
  // One tab for the page of the local transcription, see options/transcribe.js.
  async function openTranscribe() {
    const url = chrome.runtime.getURL('options/transcribe.html');
    const open = (await chrome.runtime.getContexts({ contextTypes: ['TAB'] }).catch(() => [])).find((c) => c.documentUrl?.split('#')[0] === url);
    if (!open) return chrome.tabs.create({ url });
    await chrome.tabs.update(open.tabId, { active: true });
    return chrome.windows.update(open.windowId, { focused: true });
  }
  Object.assign(MH, { mountJobs, errText, openTranscribe });
})(self.MH = self.MH || {});
