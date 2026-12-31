// The page of the local transcription: recordings Zoom has no transcript for,
// files that are already on this computer, and what is in the queue. The work
// goes on after the page is closed (bg/transcriber.js).
(async (MH) => {
  'use strict';
  const { h, icon, send, formatSize } = MH;
  const MEDIA = /\.(?:mp4|m4v|mov|mkv|webm|avi|wmv|mpe?g|mp3|m4a|aac|wav|flac|ogg|opus|wma)$/i; // what the tool takes, server.py
  const STATE = { 'no-server': 'tr.setup.off', 'other-program': 'tr.setup.off' }; // the rest: not set up yet
  const settings = await MH.boot();
  const files = []; // chosen and not sent yet: { file, course, when, match }
  let status = null, queue = [], wanted = [], courses = [];

  const main = document.getElementById('main'), ready = () => status?.state === 'ready';
  const nameOf = (x) => [x.topic, x.date].filter(Boolean).join(', ');
  const live = (x) => x.stage !== 'done' && x.stage !== 'failed';
  document.title = `${t('opt.transcriber')} - Moodle Hoarder`;
  const boxes = { need: h('div'), queue: h('div'), wanted: h('div'), files: h('div') };
  main.replaceChildren(
    h('div', { class: 'brand' }, h('img', { class: 'logo', src: 'icons/logo.svg', alt: '', width: 26, height: 26 }), h('h1', {}, t('opt.transcriber'))),
    h('p', { class: 'lead' }, t('tr.page.about')), h('p', { class: 'lead mut' }, t('tr.rule')), ...Object.values(boxes));

  // ----- Giving a file to the queue -----
  // The offscreen page keeps the file, so this one may be closed. A File is a
  // reference: nothing is copied here.
  const channel = new BroadcastChannel('mh-local-files');
  function handOver(id, file) {
    return new Promise((resolve) => {
      const done = (ok) => { clearTimeout(timer); channel.removeEventListener('message', got); resolve(ok); };
      const got = ({ data }) => { if (data?.got === id) done(true); }, timer = setTimeout(() => done(false), 5000);
      channel.addEventListener('message', got);
      channel.postMessage({ id, file });
    });
  }
  // list: [{ rec, file }]
  async function submit(list) {
    const items = [];
    await send({ type: 'mh-local-ready' });
    for (const { rec, file } of list) if (await handOver(rec.id, file)) items.push({ ...rec, from: 'file', name: file.name });
    if (!items.length) { MH.toast(MH.errText('other'), { bad: true }); return false; }
    const r = await send({ type: 'mh-local-add', items });
    if (r.ok) MH.toast(t('tr.added', { n: r.n })); else MH.toast(MH.errText(r.error), { bad: true });
    return !!r.ok;
  }
  const isMedia = (f) => MEDIA.test(f.name) || /^(?:video|audio)\//.test(f.type);
  function onlyMedia(list) {
    const good = [...list].filter(isMedia), odd = [...list].find((f) => !isMedia(f));
    if (odd) MH.toast(t('tr.not.media', { name: odd.name }), { bad: true });
    return good;
  }
  function pick(multiple, use) {
    const input = h('input', { type: 'file', accept: 'video/*,audio/*,.mkv', multiple, onchange: () => use(onlyMedia(input.files)) });
    input.click();
  }
  // A drop next to the target would replace the page with the video.
  for (const name of ['dragover', 'drop']) addEventListener(name, (e) => e.preventDefault());
  function takesDrops(el, use) {
    el.addEventListener('dragover', (e) => { if (ready()) { e.dataTransfer.dropEffect = 'copy'; el.classList.add('over'); } });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
    el.addEventListener('drop', (e) => { el.classList.remove('over'); if (ready() && e.dataTransfer.files.length) use(onlyMedia(e.dataTransfer.files)); });
    return el;
  }

  // ----- What a name of a file tells -----
  // Zoom writes GMT20260519-054200_Recording.mp4, this extension
  // course_2026-05-19_08-42.mp4.
  function about(file) {
    const stem = MH.splitExt(file.name)[0], gmt = stem.match(/GMT(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/), own = stem.match(/^(.*?)[_ ]*(\d{4}-\d\d-\d\d)(?:[_ T](\d\d)[-:.](\d\d))?/);
    const date = gmt ? new Date(Date.UTC(gmt[1], gmt[2] - 1, gmt[3], gmt[4], gmt[5], gmt[6])) : own ? MH.parseDate(`${own[2]}${own[3] ? ` ${own[3]}:${own[4]}` : ''}`) : null;
    const day = date && MH.isoDate(date), same = day ? wanted.filter((r) => { const d = MH.parseDate(r.date); return d && MH.isoDate(d) === day; }) : [];
    if (same.length === 1) return { course: same[0].topic, when: same[0].date, match: same[0] };
    return { course: own?.[1].replace(/_/g, ' ').trim() || '', when: day ? `${day}${gmt || own[3] ? ` ${MH.pad2(date.getHours())}:${MH.pad2(date.getMinutes())}` : ''}` : stem };
  }
  // A recording of its own, unless the fields still say it is one of Zoom's.
  function recOf(x) {
    const topic = MH.squash(x.course), date = MH.squash(x.when);
    if (x.match && topic === MH.squash(x.match.topic) && date === MH.squash(x.match.date)) return x.match;
    return { id: `file|${topic}|${date}|${x.file.name}`, topic, date, duration: '', url: '' };
  }

  // ----- Drawing -----
  const btn = (label, onclick, props = {}) => h('button', { type: 'button', ...props, class: `btn ${props.class || ''}`, onclick }, props.icon ? icon(props.icon) : null, label);

  function drawNeed() {
    if (!status || ready()) return boxes.need.replaceChildren();
    boxes.need.replaceChildren(h('section', { class: 'need', role: 'status' }, h('p', {}, t(STATE[status.state] || 'tr.setup')), h('a', { class: 'btn', href: 'options.html#transcriber' }, t('tr.setup.btn'))));
  }

  function drawWanted() {
    const waiting = new Set(queue.filter(live).map((x) => x.id)), list = wanted.filter((r) => !waiting.has(r.id));
    const row = (r) => {
      const use = async ([file]) => { if (file) await submit([{ rec: r, file }]); };
      const acts = [];
      // video:start
      if (r.url) acts.push(btn(t('tr.fetch'), async (e) => { e.currentTarget.disabled = true; const a = await send({ type: 'mh-local-add', items: [{ ...r, from: 'zoom' }] }); if (!a.ok) MH.toast(MH.errText(a.error), { bad: true }); }, { disabled: !ready(), class: 'small' }));
      // video:end
      acts.push(btn(t('tr.file'), () => pick(false, use), { disabled: !ready(), class: 'small', 'aria-label': t('tr.file.for', { name: nameOf(r) }) }),
        btn('', () => send({ type: 'mh-local-forget', id: r.id }), { class: 'icon', icon: 'x', title: t('tr.forget', { name: nameOf(r) }), 'aria-label': t('tr.forget', { name: nameOf(r) }) }));
      return takesDrops(h('div', { class: 'line' }, h('div', { class: 'what' }, h('strong', { dir: 'auto' }, r.topic || '?'), h('p', {}, [r.date, r.duration].filter(Boolean).join(' · '))), h('div', { class: 'acts' }, acts)), use);
    };
    boxes.wanted.replaceChildren(h('section', {}, h('h2', {}, t('tr.wanted')), list.length ? list.map(row) : h('p', { class: 'mut' }, t('tr.wanted.none'))));
  }

  function addFiles(list) {
    for (const file of list) if (!files.some((x) => x.file.name === file.name && x.file.size === file.size)) files.push({ file, ...about(file) });
    drawFiles();
    boxes.files.querySelector('.new input')?.focus();
  }
  function drawFiles() {
    const form = (x) => {
      const field = (key, prop, more) => h('label', {}, t(key), h('input', { class: 'field', dir: 'auto', value: x[prop], oninput: (e) => { x[prop] = e.target.value; e.target.removeAttribute('aria-invalid'); }, ...more }));
      return h('div', { class: 'new' }, h('div', { class: 'file' }, h('bdi', {}, x.file.name), h('span', { class: 'mut num', dir: 'ltr' }, formatSize(x.file.size))),
        field('tr.course', 'course', { list: 'courses', 'data-need': '' }), field('tr.when', 'when'),
        btn('', () => { files.splice(files.indexOf(x), 1); drawFiles(); }, { class: 'icon', icon: 'x', title: t('tr.forget', { name: x.file.name }), 'aria-label': t('tr.forget', { name: x.file.name }) }));
    };
    const go = async (e) => {
      const empty = [...boxes.files.querySelectorAll('[data-need]')].find((i) => !i.value.trim());
      if (empty) { empty.setAttribute('aria-invalid', 'true'); empty.focus(); return MH.toast(t('tr.course.missing'), { bad: true }); }
      e.currentTarget.disabled = true;
      const list = [...files];
      if (await submit(list.map((x) => ({ rec: recOf(x), file: x.file })))) for (const x of list) files.splice(files.indexOf(x), 1);
      drawFiles();
    };
    boxes.files.replaceChildren(h('section', {}, h('h2', {}, t('tr.files')), files.map(form),
      files.length ? h('div', { class: 'send' }, btn(t('tr.go'), go, { class: 'primary', disabled: !ready(), id: 'go' })) : null,
      takesDrops(h('div', { class: 'drop' }, h('span', {}, t('tr.drop')), btn(t('tr.files.pick'), () => pick(true, addFiles), { icon: 'upload', disabled: !ready(), id: 'pick' })), addFiles),
      h('datalist', { id: 'courses' }, courses.map((c) => h('option', { value: c })))));
  }

  // The queue is redrawn while it moves: the button under the pointer stays.
  let drawn = '';
  const job = { step: '', received: 0, size: 0 };
  function lineOf(x) {
    if (x.stage === 'done') return t('tr.queue.done');
    // The tool explains in Hebrew what is wrong with a file.
    if (x.stage === 'failed') return x.detail && document.documentElement.lang === 'he' ? `${MH.errText(x.error)}. ${x.detail}` : MH.errText(x.error);
    const now = job.step === 'off' || job.step === 'pair' || job.step === 'room' ? job.step : x.stage === 'sent' ? (x.status === 'running' ? x.phase || 'start' : 'queue') : x.stage;
    const minutes = x.eta && Math.max(1, Math.round(x.eta / 60)), moving = ['get', 'send'].includes(now) && job.step === now && job.size;
    return [t(`job.local.step.${now}`, { name: x.date || x.topic }), moving && `${formatSize(job.received)} / ${formatSize(job.size)}`, now === 'run' && minutes && t('tr.left', { n: minutes }), now === 'run' && x.notice && t(/^cpu/.test(x.notice) ? 'tr.notice.cpu' : 'tr.notice.less')].filter(Boolean).join(' · ');
  }
  function drawQueue() {
    const shape = JSON.stringify(queue.map((x) => [x.id, live(x) ? 1 : x.stage]));
    if (shape !== drawn) {
      drawn = shape;
      const row = (x) => h('div', { class: 'line', data: { id: x.id } }, h('div', { class: 'what' }, h('strong', { dir: 'auto' }, x.topic || x.name), h('p', { class: x.stage === 'failed' ? 'bad say' : 'say' })),
        h('div', { class: 'acts' },
          x.stage === 'done' ? btn(t('tr.open.study'), () => MH.openStudy(`exam?${new URLSearchParams({ rec: x.id })}`), { class: 'small' }) : null,
          x.stage === 'failed' ? btn(t('tr.queue.retry'), async (e) => { e.currentTarget.disabled = true; const r = await send({ type: 'mh-local-retry', id: x.id }); if (!r.ok) { MH.toast(MH.errText(r.error), { bad: true }); drawn = ''; drawQueue(); } }, { class: 'small' }) : null,
          live(x) ? btn(t('look.cancel'), (e) => { e.currentTarget.disabled = true; send({ type: 'mh-local-cancel', id: x.id }); }, { class: 'small', 'aria-label': t('tr.queue.cancel', { name: nameOf(x) }) }) : null),
        live(x) ? h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': nameOf(x) }, h('i')) : null);
      boxes.queue.replaceChildren(queue.length ? h('section', {}, h('h2', {}, t('tr.queue')), queue.map(row)) : '');
    }
    for (const x of queue) {
      const el = boxes.queue.querySelector(`[data-id="${CSS.escape(x.id)}"]`), bar = el?.querySelector('.bar'), say = el?.querySelector('.say'), text = lineOf(x);
      if (say && say.textContent !== text) say.textContent = text;
      if (!bar) continue;
      const part = x.stage === 'sent' ? (x.progress || 0) / 100 : job.step === x.stage && job.size ? job.received / job.size : 0;
      bar.firstChild.style.width = `${part * 100}%`;
      bar.setAttribute('aria-valuenow', String(Math.round(part * 100)));
    }
  }

  // ----- Following -----
  async function look() {
    const next = await MH.transcriber.status(settings);
    if (JSON.stringify(next.state) === JSON.stringify(status?.state)) return;
    status = next;
    drawNeed(); drawWanted(); drawFiles();
  }
  function takeIn({ mhLocalQueue, mhLocalWanted, mhJob_local }) {
    if (mhLocalQueue) { const was = queue.map((x) => x.id + live(x)).join(); queue = mhLocalQueue.newValue?.items || []; if (was !== queue.map((x) => x.id + live(x)).join()) drawWanted(); }
    if (mhLocalWanted) { wanted = mhLocalWanted.newValue || []; drawWanted(); }
    if (mhJob_local) Object.assign(job, { step: '', received: 0, size: 0 }, mhJob_local.newValue);
    drawQueue();
  }
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== 'local') return;
    if (c.settings) getSettings().then((s) => { Object.assign(settings, s); look(); });
    if (c.mhLocalQueue || c.mhLocalWanted || c.mhJob_local) takeIn(c);
  });

  const s = await chrome.storage.local.get(['mhLocalQueue', 'mhLocalWanted', 'mhJob_local']);
  courses = (await MH.library.courses().catch((e) => { console.warn('[MH] courses', e); return []; })).map((c) => c.name);
  takeIn(Object.fromEntries(['mhLocalQueue', 'mhLocalWanted', 'mhJob_local'].map((k) => [k, { newValue: s[k] }])));
  drawFiles();
  await look();
  setInterval(() => { if (document.hidden) return; if (queue.some(live)) send({ type: 'mh-local-poll' }); look(); }, 3000);
  send({ type: 'mh-local-poll' });
})(self.MH = self.MH || {});
