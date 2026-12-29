// Strips that show what runs in the background. They read the job records the
// service worker keeps in storage, so they are right even if the popup was
// closed the whole time.
(function (MH) {
  'use strict';
  const { h, icon, send } = MH;
  const KEYS = ['course', 'transcripts', 'videos'];

  function describe(key, j) {
    const n = { done: j.done || 0, total: j.total || 0, failed: j.failed || 0 };
    const title = j.title || '';
    if (j.state === 'running') {
      const sub = { scan: 'job.scan', download: 'job.current', extract: 'job.current', capture: 'job.capture', zip: 'job.zip', resolve: 'job.resolve' }[j.phase] || 'job.current';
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
      if (key === 'course') return { title: j.empty && !j.files ? t('job.course.nothing') : t('job.course.done', { n: j.files || 0, size: MH.formatSize(j.bytes) }), sub: j.kind === 'courses' && j.courseCount > 1 ? t('job.courses.done', { n: j.title }) : title };
      const ok = n.total - n.failed;
      const good = j.kind === 'links' ? 'job.links.done' : `job.${key}.done`;
      return { title: t(good, { ok, n: n.total }), sub: j.highlights ? t('job.highlights', { n: j.highlights }) : title };
    }
    if (j.state === 'interrupted') return { title: t('job.interrupted'), sub: `${title} ${n.total ? `(${n.done}/${n.total})` : ''}`.trim() };
    return { title: t('job.error'), sub: j.message ? errText(j.message) : title };
  }

  const errText = (code) => reasonText(document.documentElement.lang, code);

  function failures(j) {
    const list = j.failures?.map((f) => `${f.name}: ${errText(f.message)}`) || Object.entries(j.reasons || {}).map(([k, n]) => `${errText(k)}: ${n}`);
    if (!list.length || j.state === 'running' && j.failures) return null;
    return h('details', {}, h('summary', {}, t('job.failed', { n: j.failed || list.length })), h('ul', {}, list.map((s) => h('li', { dir: 'auto' }, s))));
  }

  function strip(key, j) {
    const d = describe(key, j);
    const running = j.state === 'running';
    const cancel = () => send(key === 'course' ? { type: 'mh-course-cancel' } : { type: 'mh-zoom-cancel', key });
    const resume = async () => { const r = await send(key === 'course' ? { type: 'mh-course-resume' } : { type: 'mh-zoom-resume', key }); if (r.error === 'nothing to resume') hide(); };
    const hide = () => chrome.storage.local.remove([`mhJob_${key}`, key === 'course' ? 'mhCoursePending' : `mhZoomPending_${key}`]);
    const el = h('div', { class: `job ${j.state}` },
      h('div', { class: 'top' },
        icon({ done: 'check', error: 'warn', interrupted: 'warn' }[j.state] || { course: 'down', transcripts: 'text', videos: 'video' }[key]),
        h('span', { class: 'title', title: d.title }, d.title),
        running ? h('span', { class: 'num mut side', dir: 'ltr' }, d.side) : null,
        j.highlights && j.state === 'done' ? h('button', { class: 'btn small', onclick: MH.openHighlights }, t('hl.open')) : null,
        j.state === 'interrupted' || (j.state === 'error' && key === 'course') ? h('button', { class: 'btn small', onclick: resume }, t('job.resume')) : null,
        running ? h('button', { class: 'btn small quiet', onclick: (e) => { e.currentTarget.disabled = true; cancel(); } }, t('job.cancel'))
          : h('button', { class: 'btn icon', title: t('job.hide'), 'aria-label': t('job.hide'), onclick: hide }, icon('x'))),
      running && h('div', { class: 'bar wait', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i')),
      (running || d.sub) && h('div', { class: `sub${running ? '' : ' wrap'}`, dir: 'auto' }, d.sub),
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
        if (was && was.state === j.state && was.id === j.id) { if (j.state === 'running') patch(was.el, describe(k, j)); continue; }
        const el = strip(k, j);
        if (was) was.el.replaceWith(el); else root.append(el);
        shown[k] = { el, state: j.state, id: j.id };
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
    return state;
  }
  Object.assign(MH, { mountJobs, errText });
})(self.MH = self.MH || {});
