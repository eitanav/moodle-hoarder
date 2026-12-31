// Options page. The sections are described as data below and drawn from it, so
// a new setting is one line here plus its text in i18n.js.
'use strict';
const { h, icon, formatSize } = MH;
const $ = (id) => document.getElementById(id);
const LINKS = {
  donate: 'https://ko-fi.com/moodlehoarder',
  issues: 'https://github.com/eitanav/moodle-hoarder/issues',
  privacy: 'https://github.com/eitanav/moodle-hoarder/blob/main/PRIVACY.md',
  changelog: 'https://github.com/eitanav/moodle-hoarder/blob/main/CHANGELOG.md',
};
// Web3Forms key: anonymous, tied on their side to the developer's inbox.
const FEEDBACK = { url: 'https://api.web3forms.com/submit', key: '5c375fcc-f783-40eb-a951-9f48741568ba' };
let settings;

const SECTIONS = [
  { id: 'look', items: [
    { key: 'uiLanguage', seg: ['auto', 'he', 'en'] }, { key: 'theme', seg: ['auto', 'light', 'dark'] },
    { key: 'compactMode' }, // the colours: options/appearance.js
  ] },
  { id: 'zip', items: [{ key: 'zipLayout', seg: ['sections', 'flat', 'both'] }, { key: 'smartNames' }, { key: 'unpackFolders' }, { key: 'shortSections' }, { key: 'includeIndex' }, { key: 'includeGrades' }, { key: 'exportMarkdown' }, { key: 'includeJson' }] },
  { id: 'download', items: [{ key: 'saveAs' }, { key: 'downloadSubfolder', text: 'Moodle/2026' }, { key: 'maxFileSizeMB', number: true }, { key: 'fileTypes', types: true }] },
  { id: 'menu', items: [{ key: 'rightClickBehavior', seg: ['immediate', 'queue', 'ask'] }, { key: 'rightClickSaveAs' }] },
  { id: 'zoom', items: [{ key: 'transcriptFormats', seg: ['txt', 'vtt', 'both'] }, { key: 'examHighlights' }, { key: 'examSmart' }, { key: 'transcriptConcurrency', seg: [1, 2, 3] }] },
  { id: 'study', items: [{ key: 'keepCourseText' }] },
  { id: 'ai' },
  { id: 'transcriber' },
  { id: 'moodle', items: [{ key: 'keepSession' }, { key: 'resumeAfterLogin' }, { key: 'checkNews' }] },
  { id: 'deadlines', items: [{ key: 'deadlineReminders' }] },
  { id: 'storage', draw: drawStorage },
  { id: 'history', draw: drawHistory },
  { id: 'feedback', draw: drawFeedback },
  { id: 'about', draw: drawAbout },
];
SECTIONS.find((s) => s.id === 'zoom').items.push({ key: 'videoConcurrency', seg: [1, 2, 3] }); // video-only

function flash() {
  $('saved').replaceChildren(icon('check'), t('opt.saved'));
  $('saved').classList.add('on');
  clearTimeout(flash.t);
  flash.t = setTimeout(() => $('saved').classList.remove('on'), 1200);
}
async function set(key, value) {
  settings = await updateSetting(key, value);
  if (key === 'theme') applyTheme(value);
  if (key.startsWith('campus')) { await MH.campus.apply(settings); draw(); }
  if (key === 'uiLanguage') { applyLanguage(resolveLanguage(value, MH.courseLang)); draw(); }
  flash();
}

function control(it) {
  const id = `s-${it.key}`, value = settings[it.key];
  if (it.seg) {
    return h('div', { class: 'seg', role: 'radiogroup', 'aria-labelledby': `${id}-n` }, it.seg.map((v) => h('label', {},
      h('input', { type: 'radio', name: id, checked: String(value) === String(v), onchange: () => set(it.key, v) }), h('span', {}, typeof v === 'number' ? String(v) : t(`set.${it.key}.${v}`)))));
  }
  if (it.text || it.number) {
    let timer;
    const input = h('input', { id, class: `field ${it.number ? 'num' : ''}`, type: it.number ? 'number' : 'text', dir: 'ltr', placeholder: it.text, min: it.number ? '0' : null, value: String(value || (it.number ? 0 : '')) });
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => set(it.key, it.number ? Math.max(0, Number(input.value) || 0) : input.value.trim()), 400); });
    return input;
  }
  return h('input', { id, type: 'checkbox', role: 'switch', class: 'switch', checked: !!value, onchange: (e) => set(it.key, e.target.checked) });
}
function row(it) {
  const id = `s-${it.key}`;
  const about = h('div', { class: 'about' }, h(it.seg || it.types ? 'span' : 'label', { class: 'name', id: `${id}-n`, for: it.seg || it.types ? null : id }, t(`set.${it.key}`)), h('p', {}, t(`set.${it.key}.hint`)));
  if (!it.types) return h('div', { class: 'set' }, about, control(it));
  return h('div', { class: 'set' }, about, h('div', { class: 'types' }, Object.keys(SETTINGS_DEFAULTS.fileTypes).map((k) => h('label', {},
    h('input', { type: 'checkbox', checked: settings.fileTypes[k] !== false, onchange: (e) => set('fileTypes', { ...settings.fileTypes, [k]: e.target.checked }) }), icon(k), t(`ft.${k}`)))));
}

function draw() {
  const at = document.activeElement, back = at?.id ? `#${CSS.escape(at.id)}` : at?.name && `[name="${at.name}"]:checked`; // a redraw keeps the focus
  document.title = `${t('options.title')} - Moodle Hoarder`;
  $('version').textContent = `v${chrome.runtime.getManifest().version}`;
  $('nav').replaceChildren(...SECTIONS.map((s) => h('a', { href: `#${s.id}` }, t(`opt.${s.id}`))));
  $('main').replaceChildren(...SECTIONS.map((s) => {
    const el = h('section', { id: s.id }, h('h2', {}, t(`opt.${s.id}`)), s.items?.map(row));
    s.draw?.(el);
    // options/*.js add what needs more than a switch: { study: (el, tools) => ... }
    MH.optionExtras?.[s.id]?.forEach((fn) => fn(el, { set, row, flash, redraw: draw, get settings() { return settings; } }));
    return el;
  }));
  self.drawDevSections?.(); // dev-only
  spy();
  if (back) document.querySelector(back)?.focus({ preventScroll: true });
}

// The list at the side says which section is on screen.
let watcher = null;
function spy() {
  const on = new Set();
  watcher?.disconnect();
  watcher = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) on.add(e.target.id); else on.delete(e.target.id);
    const now = SECTIONS.find((s) => on.has(s.id))?.id;
    if (now) for (const a of $('nav').children) if (a.hash === `#${now}`) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  }, { rootMargin: '-24px 0px -60% 0px' });
  for (const el of $('main').children) watcher.observe(el);
}

// ----- Storage -----
async function drawStorage(el) {
  const [ck, tr, docs, est] = await Promise.all([...['checkpoints', 'transcripts', 'docs'].map((x) => MH.idb.count(x).catch(() => 0)), navigator.storage.estimate().catch(() => ({}))]);
  const line = (name, hint, label, n, fn) => h('div', { class: 'set' }, h('div', { class: 'about' }, h('span', { class: 'name' }, t(name)), h('p', {}, t(hint, { n, size: formatSize(est.usage) }))),
    h('button', { class: 'btn', disabled: !n, onclick: async () => { if (!(await MH.ask(t(label + '.confirm'), { yes: t(label), danger: true }))) return; await fn(); draw(); flash(); } }, t(label)));
  // With what the search by meaning made from them.
  const wipe = async (store, kind) => { await MH.idb.clear(store); for (const v of await MH.idb.all('vectors')) if (v.id.startsWith(`${kind}|`)) await MH.idb.del('vectors', v.id); };
  el.append(
    line('opt.storage.temp', 'opt.storage.temp.hint', 'opt.storage.temp.clear', ck, () => MH.idb.clear('checkpoints')),
    line('opt.storage.tr', 'opt.storage.tr.hint', 'opt.storage.tr.clear', tr, () => wipe('transcripts', 'rec')),
    line('opt.storage.docs', 'opt.storage.docs.hint', 'opt.storage.docs.clear', docs, () => wipe('docs', 'doc')),
    line('opt.reset', 'opt.reset.hint', 'opt.reset.btn', 1, async () => { settings = await resetSettings(); applyTheme(settings.theme); await MH.campus.apply(settings); applyLanguage(resolveLanguage(settings.uiLanguage, MH.courseLang)); }));
}

// ----- History -----
const SECONDS_PER_ITEM = 25; // open, click, save, rename: a cautious guess
async function loadHistory() {
  const all = await chrome.storage.local.get(null);
  const list = Array.isArray(all.downloadHistory) ? [...all.downloadHistory] : [];
  const known = new Set(list.map((e) => String(e.courseId || '')));
  for (const [k, v] of Object.entries(all)) { // courses from before there was a history
    const id = k.startsWith('seen_') && k.slice(5);
    if (id && !known.has(id)) list.push({ type: 'course', title: v.courseName || id, courseId: id, sourceUrl: v.courseUrl, finishedAt: v.lastDownload, status: 'success', itemCount: v.items?.length || 0, successCount: v.items?.length || 0 });
  }
  return list.sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0));
}
async function drawHistory(el) {
  const list = await loadHistory();
  const items = list.reduce((n, e) => n + (e.successCount ?? e.itemCount ?? 0), 0);
  if (!items) return el.append(h('p', { class: 'mut' }, t('opt.history.empty')));
  const min = Math.max(1, Math.round(items * SECONDS_PER_ITEM / 60));
  const link = (e) => { const u = e.sourceUrl || (e.courseId && MH.site.courseUrl(e.courseId, MH.site.ARIEL)); return /^https:\/\//.test(u || '') ? h('a', { href: u, target: '_blank', dir: 'auto' }, e.title || e.filename || '?') : e.title || '?'; };
  el.append(
    h('div', { class: 'set', style: 'border-top:0' }, h('div', { class: 'about' }, h('div', { class: 'stat' }, min < 90 ? t('opt.saved.m', { n: min }) : t('opt.saved.h', { n: Math.round(min / 60) })), h('p', {}, t('opt.saved.note', { items, n: list.length, sec: SECONDS_PER_ITEM }))),
      h('button', { class: 'btn', onclick: async () => {
        if (!(await MH.ask(t('opt.history.clear.confirm'), { yes: t('opt.history.clear'), danger: true }))) return;
        const all = await chrome.storage.local.get(null);
        const jobs = { course: 'mhCoursePending', transcripts: 'mhZoomPending_transcripts', videos: 'mhZoomPending_videos' };
        await chrome.storage.local.remove(['downloadHistory', 'mh-search-history', 'mh-course-clicks', ...Object.keys(all).filter((k) => k.startsWith('seen_')),
          ...Object.entries(jobs).filter(([k]) => all[`mhJob_${k}`]?.state !== 'running').flatMap(([k, pending]) => [`mhJob_${k}`, pending])]);
        draw(); flash();
      } }, t('opt.history.clear'))),
    h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['what', 'type', 'items', 'size', 'date'].map((c) => h('th', {}, t(`opt.history.${c}`))))),
      h('tbody', {}, list.slice(0, 100).map((e) => h('tr', {}, h('td', {}, link(e)), h('td', {}, t(`opt.history.type.${{ 'zoom-links': 'transcripts', 'zoom-videos': 'videos', queue: 'queue' }[e.type] || 'course'}`)),
        h('td', { class: 'num', 'data-label': t('opt.history.items') }, `${e.successCount ?? e.itemCount ?? 0}`, e.failedCount ? h('span', { class: 'tag bad', style: 'margin-inline-start:6px' }, t('opt.history.failed', { n: e.failedCount })) : null),
        h('td', { class: 'num', style: 'white-space:nowrap' }, h('span', { dir: 'ltr' }, e.bytes ? formatSize(e.bytes) : '')), h('td', { class: 'num', style: 'white-space:nowrap' }, e.finishedAt ? MH.dateTime(e.finishedAt) : '')))))));
}

// ----- Feedback -----
function drawFeedback(el) {
  const type = h('select', { class: 'field', 'aria-label': t('opt.feedback.type') }, ['bug', 'feature', 'other'].map((k) => h('option', { value: k }, t(`opt.feedback.${k}`))));
  const mail = h('input', { class: 'field', type: 'email', dir: 'auto', placeholder: t('opt.feedback.contact'), 'aria-label': t('opt.feedback.contact') });
  const text = h('textarea', { class: 'field', style: 'width:100%', placeholder: t('opt.feedback.text'), 'aria-label': t('opt.feedback.text') });
  const status = h('span', { role: 'status' });
  const send = h('button', { class: 'btn primary', onclick: async () => {
    if (!text.value.trim()) { status.textContent = t('opt.feedback.none'); text.focus(); return; }
    send.disabled = true; status.textContent = t('opt.feedback.sending');
    try {
      const version = chrome.runtime.getManifest().version;
      const res = await fetch(FEEDBACK.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ access_key: FEEDBACK.key, subject: `Moodle Hoarder feedback [${type.value}] v${version}`, from_name: 'Moodle Hoarder', message: text.value.trim(), feedback_type: type.value, contact: mail.value.trim() || '(none)', version, language: document.documentElement.lang, botcheck: '' }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || `HTTP ${res.status}`);
      text.value = ''; mail.value = ''; status.textContent = t('opt.feedback.sent');
    } catch (e) { status.replaceChildren(t('opt.feedback.failed', { error: e.message }), ' ', h('a', { href: LINKS.issues, target: '_blank' }, 'GitHub')); }
    send.disabled = false;
  } }, t('opt.feedback.send'));
  el.append(h('p', { class: 'mut' }, t('opt.feedback.about')), h('div', { class: 'form' }, h('div', { class: 'row' }, type, mail), text, h('div', { class: 'row', style: 'align-items:center' }, send, status)));
}

function drawAbout(el) {
  const a = (href, key) => h('a', { class: 'btn', href, target: '_blank' }, t(key));
  el.append(h('p', { style: 'max-width:62ch;margin-bottom:12px' }, t('opt.about.story')), h('p', { class: 'mut', style: 'max-width:62ch;margin-bottom:14px' }, t('opt.about.unofficial')),
    h('div', { style: 'display:flex;flex-wrap:wrap;gap:8px' }, a(LINKS.donate, 'opt.about.donate'), a(LINKS.privacy, 'opt.about.privacy'), a(LINKS.changelog, 'opt.about.changelog')),
    h('p', { class: 'mut', style: 'margin-top:14px;font-size:13px' }, `© ${new Date().getFullYear()} E.A`));
}

(async () => { settings = await MH.boot(); draw(); })();
