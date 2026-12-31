/* The page of the local transcriber: courses, their recordings, one queue.
   State comes from the server over SSE; everything is drawn from it. */
'use strict';

const $ = (id) => document.getElementById(id);
let state = null;
let chosen = null; // id of the course on screen
let rows = new Map(); // file id -> its row, so that a click is never lost to a redraw
let shape = '';
const uploads = []; // { key, course, file, sent, xhr, error }

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}
const btn = (text, onclick, cls = '') => h('button', { type: 'button', className: `btn ${cls}`, onclick }, text);

// ----- Talking to the server -----
const DOWN = 'אין קשר לתוכנת התמלול. ודאו שהחלון השחור שלה פתוח.';
async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  } catch { toast(DOWN); return { ok: false, error: DOWN }; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) toast(data.error || data.message || `שגיאה ${res.status}`);
  return { ...data, ok: res.ok && data.ok !== false };
}
const post = (url, body) => api('POST', url, body);

let toastTimer = 0;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), Math.max(2500, text.length * 70));
}
// A question with an answer (`input`) or just yes/no. Resolves to null when cancelled.
function ask(text, yes, input) {
  $('ask-text').textContent = text;
  $('ask-yes').textContent = yes;
  $('ask-input').hidden = input == null;
  $('ask-input').value = input || '';
  $('ask').returnValue = '';
  $('ask').showModal();
  if (input != null) $('ask-input').select();
  return new Promise((resolve) => $('ask').addEventListener('close', () => resolve($('ask').returnValue ? $('ask-input').value.trim() || 'yes' : null), { once: true }));
}

// ----- Words -----
const STATUS = { queued: 'ממתין', running: 'מתמלל', done: 'מוכן', error: 'נכשל', stopped: 'נעצר', missing: 'חסר' };
const size = (n) => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1)} GB` : n >= 2 ** 20 ? `${Math.round(n / 2 ** 20)} MB` : `${Math.ceil(n / 1024)} KB`);
const clock = (s) => { const m = Math.floor(s / 60); return m < 60 ? `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
function left(seconds) {
  const m = Math.round(seconds / 60);
  if (m < 2) return 'נשארו פחות משתי דקות';
  if (m < 90) return `נשארו בערך ${m} דקות`;
  return `נשארו בערך ${(m / 60).toFixed(1)} שעות`;
}
function saying(f, inQueue) {
  if (f.status === 'error' || f.status === 'missing') return f.error || f.message;
  if (f.status === 'stopped') return 'מה שכבר תומלל נשמר. אפשר להמשיך מאותו מקום.';
  if (f.status === 'queued') return inQueue ? 'ממתין בתור' : '';
  if (f.status !== 'running') return '';
  const where = f.using.startsWith('cuda') ? 'על כרטיס המסך' : f.using ? 'על המעבד' : '';
  if (f.phase === 'prepare') return 'קורא את הקול מהקובץ';
  if (f.phase === 'model') return f.total ? `מוריד את המודל, פעם אחת בלבד: ${size(f.done)} מתוך ${size(f.total)}` : 'בודק שהמודל נמצא במחשב. בפעם הראשונה הוא יורד מהאינטרנט';
  if (f.phase === 'load') return `טוען את המודל ${where}`;
  if (f.phase === 'run') return [`תומללו ${clock(f.done)} מתוך ${clock(f.total)}`, f.eta && left(f.eta), where].filter(Boolean).join(' · ');
  return 'מתחיל';
}

// ----- Drawing -----
const course = () => state?.warehouses.find((w) => w.id === chosen) || null;
function draw() {
  document.documentElement.dataset.theme = state.settings.theme;
  try { localStorage.setItem('mh-tr-theme', state.settings.theme); } catch { /* private window */ }
  $('missing').hidden = !state.missing.length;
  $('missing').textContent = `ספריות התמלול לא מותקנות (${state.missing.join(', ')}). ב־Windows: סוגרים את התוכנה ומפעילים את run_web_windows.bat.`;
  if (!course()) chosen = state.active_warehouse_id || state.warehouses[0]?.id || null;
  drawCourses();
  drawPairing();
  const wh = course();
  const next = JSON.stringify([chosen, wh?.name, wh?.output_dir, state.settings.output_dir, wh?.files.map((f) => f.id), uploads.map((u) => u.key)]);
  if (next !== shape) { shape = next; drawMain(wh); }
  update(wh);
}
function drawCourses() {
  const at = document.activeElement?.dataset?.course;
  $('courses').replaceChildren(...state.warehouses.map((wh) => {
    const done = wh.files.filter((f) => f.status === 'done').length;
    const text = state.active_warehouse_id === wh.id ? 'מתמלל עכשיו' : state.run_ids.includes(wh.id) ? 'בתור' : wh.files.length ? `${done} מתוך ${wh.files.length} מוכנים` : 'ריק';
    return h('li', {}, h('button', { type: 'button', 'data-course': wh.id, 'aria-current': String(wh.id === chosen), onclick: () => { chosen = wh.id; draw(); } }, h('span', { dir: 'auto' }, wh.name), h('small', {}, text)));
  }));
  if (at) document.querySelector(`[data-course="${at}"]`)?.focus();
}
function drawMain(wh) {
  rows = new Map();
  const drop = h('button', { type: 'button', className: 'drop', id: 'drop', onclick: () => $('picker').click() },
    h('b', {}, 'גוררים לכאן הקלטות, או לוחצים לבחירה'), h('span', { className: 'mut' }, 'וידאו או קול: MP4, M4A, MP3, WAV, MKV ועוד'));
  if (!wh) {
    $('main').replaceChildren(drop, h('p', { className: 'mut', style: 'margin-top:12px' }, 'מקבלים קובץ טקסט, וגם כתוביות שאפשר לפתוח יחד עם הסרטון. שעת הרצאה לוקחת כמה דקות עם כרטיס מסך של NVIDIA, ובערך שעה בלעדיו.'));
    return;
  }
  const folder = `${(wh.output_dir || state.settings.output_dir || state.meta.default_output_dir).replace(/[\\/]+$/, '')}`;
  $('main').replaceChildren(
    h('div', { className: 'head' },
      h('div', { className: 'grow' }, h('h2', { dir: 'auto' }, wh.name),
        h('p', { className: 'where' }, 'התמלולים נשמרים ב־', h('bdi', { dir: 'ltr' }, folder), ' · ', h('button', { type: 'button', className: 'link', onclick: () => openFolder(folder) }, 'פתיחה'), ' · ', h('button', { type: 'button', className: 'link', onclick: () => changeFolder(wh) }, 'שינוי'))),
      btn('שינוי שם', () => rename(wh), 'small quiet'), btn('מחיקה', () => remove(wh), 'small quiet')),
    drop,
    h('ul', { className: 'files' }, uploads.filter((u) => u.course === wh.id).map(uploadRow), wh.files.map(fileRow)),
    h('div', { className: 'row go' }, h('span', { id: 'count', className: 'grow mut', role: 'status' }), btn('להתחיל', () => start(wh), 'primary'), btn('לעצור', () => post(`/api/warehouses/${wh.id}/stop`))),
    h('details', {}, h('summary', {}, 'פרטים טכניים'), h('pre', { id: 'log', tabIndex: 0 }), h('div', { className: 'row', style: 'margin-top:8px' }, btn('לשמור דוח תקלה', saveReport, 'small'), h('span', { className: 'mut' }, 'קובץ לקריאה או לשליחה בעצמכם. הוא לא נשלח לשום מקום.'))));
}
function fileRow(f) {
  const row = h('li', { className: 'file' },
    h('div', { className: 'row' }, h('span', { className: 'name grow', dir: 'auto' }, f.name), h('span', { className: 'mut num', dir: 'ltr' }, size(f.size)), h('span', { className: 'tag' })),
    h('div', { className: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': f.name }, h('i')),
    h('p', { className: 'note' }), h('p', { className: 'say num' }), h('div', { className: 'row acts' }));
  rows.set(f.id, row);
  return row;
}
function update(wh) {
  if (!wh) return;
  const inQueue = state.run_ids.includes(wh.id);
  for (const f of wh.files) {
    const row = rows.get(f.id), live = f.status === 'running', q = (s) => row.querySelector(s);
    q('.tag').className = `tag ${f.status}`;
    q('.tag').textContent = STATUS[f.status] || f.status;
    q('.bar').hidden = !live;
    q('.bar').classList.toggle('wait', ['', 'load', 'model'].includes(f.phase) && !f.total);
    const part = f.phase === 'model' && f.total ? f.done / f.total * 100 : f.progress;
    q('.bar i').style.width = `${part}%`;
    q('.bar').setAttribute('aria-valuenow', String(Math.round(part)));
    q('.note').textContent = f.note;
    q('.note').hidden = !f.note;
    q('.say').textContent = saying(f, inQueue);
    q('.say').hidden = !q('.say').textContent;
    q('.say').classList.toggle('bad', f.status === 'error' || f.status === 'missing');
    const acts = `${f.status}${inQueue}`;
    if (row.dataset.acts === acts) continue;
    row.dataset.acts = acts;
    q('.acts').replaceChildren(...[
      ...(f.status === 'done' ? Object.entries(f.outputs).map(([kind, path]) => h('a', { className: 'btn small', href: `/api/download?path=${encodeURIComponent(path)}`, download: '' }, kind.toUpperCase())) : []),
      live || (inQueue && f.status === 'queued') ? btn('ביטול', (e) => { e.currentTarget.disabled = true; post(`/api/files/${f.id}/cancel`); }, 'small')
        : btn('להסיר', () => api('DELETE', `/api/warehouses/${wh.id}/files/${f.id}`), 'small quiet'),
    ]);
  }
  const waiting = wh.files.filter((f) => ['queued', 'error', 'stopped'].includes(f.status)), done = wh.files.filter((f) => f.status === 'done').length;
  const [go, stop] = document.querySelectorAll('.go .btn');
  go.hidden = inQueue;
  go.disabled = !waiting.length;
  go.textContent = waiting.some((f) => f.status === 'stopped') ? 'להמשיך' : 'להתחיל';
  stop.hidden = !inQueue;
  $('count').textContent = inQueue && state.active_warehouse_id !== wh.id ? 'הקורס הזה בתור, אחרי מה שמתמלל עכשיו' : wh.files.length ? `${done} מתוך ${wh.files.length} מוכנים` : '';
  const log = $('log'), end = log.scrollTop + log.clientHeight >= log.scrollHeight - 24;
  log.textContent = state.log.join('\n');
  if (end) log.scrollTop = log.scrollHeight;
}

// ----- Uploading -----
function uploadRow(u) {
  u.row = h('li', { className: 'file' },
    h('div', { className: 'row' }, h('span', { className: 'name grow', dir: 'auto' }, u.file.name), h('span', { className: 'mut num', dir: 'ltr' }, size(u.file.size)), h('span', { className: 'tag' }, 'מעתיק')),
    h('div', { className: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': u.file.name }, h('i')), h('p', { className: 'say num' }),
    h('div', { className: 'row' }, btn(u.error ? 'להסיר' : 'ביטול', () => { u.xhr?.abort(); uploads.splice(uploads.indexOf(u), 1); draw(); }, 'small')));
  uploadProgress(u);
  return u.row;
}
function uploadProgress(u) {
  if (!u.row) return;
  const part = u.file.size ? u.sent / u.file.size : 0, say = u.row.querySelector('.say');
  u.row.querySelector('.bar').hidden = !!u.error;
  u.row.querySelector('.bar i').style.width = `${part * 100}%`;
  u.row.querySelector('.bar').setAttribute('aria-valuenow', String(Math.round(part * 100)));
  say.textContent = u.error || (u.xhr ? `הועתקו ${size(u.sent)} מתוך ${size(u.file.size)}` : 'ממתין להעתקה');
  say.classList.toggle('bad', !!u.error);
}
let uploading = false;
async function upload(files) {
  if (!files.length) return;
  if (!course()) {
    const made = await post('/api/warehouses', { name: 'הקלטות' });
    if (!made.ok) return;
    chosen = made.warehouse.id;
  }
  uploads.push(...files.map((file) => ({ key: crypto.randomUUID(), course: chosen, file, sent: 0 })));
  if (state.warehouses.some((w) => w.id === chosen)) draw();
  if (uploading) return;
  uploading = true;
  for (let u; (u = uploads.find((x) => !x.error)); draw()) {
    // Ask first: an answer after a gigabyte was copied is a waste of time.
    const room = await api('POST', '/api/space', { size: u.file.size });
    if (!uploads.includes(u)) continue;
    const error = room.ok ? await send(u) : room.error;
    if (error) u.error = error; else if (uploads.includes(u)) uploads.splice(uploads.indexOf(u), 1);
    shape = '';
  }
  uploading = false;
}
// XMLHttpRequest, because fetch does not tell how much was sent.
function send(u) {
  return new Promise((resolve) => {
    const xhr = u.xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/warehouses/${u.course}/files`);
    xhr.setRequestHeader('X-Filename', encodeURIComponent(u.file.name));
    xhr.upload.onprogress = (e) => { u.sent = e.loaded; uploadProgress(u); };
    xhr.onload = () => { let data = {}; try { data = JSON.parse(xhr.responseText); } catch { /* not ours */ } resolve(xhr.status === 200 ? '' : data.error || `שגיאה ${xhr.status}`); };
    xhr.onerror = () => resolve(DOWN);
    xhr.onabort = () => resolve('');
    xhr.send(u.file);
  });
}
addEventListener('beforeunload', (e) => { if (uploading) e.preventDefault(); });

// ----- What the buttons do -----
async function newCourse() {
  const name = await ask('שם הקורס. הוא עוזר למודל לזהות את המונחים.', 'ליצור', '');
  if (!name) return;
  const made = await post('/api/warehouses', { name: name === 'yes' ? '' : name });
  if (made.ok) { chosen = made.warehouse.id; draw(); }
}
async function rename(wh) {
  const name = await ask('שם חדש לקורס', 'לשמור', wh.name);
  if (name && name !== wh.name) await post(`/api/warehouses/${wh.id}/rename`, { name });
}
async function remove(wh) {
  if (await ask(`למחוק את הקורס "${wh.name}" מהרשימה? התמלולים שכבר נוצרו נשארים בתיקייה שלהם.`, 'למחוק')) await api('DELETE', `/api/warehouses/${wh.id}`);
}
async function start(wh) {
  const r = await post(`/api/warehouses/${wh.id}/start`);
  if (r.ok && r.message.includes('תור')) toast(r.message);
}
async function openFolder(path) {
  const r = await post('/api/open-folder', { path });
  if (r.status !== 0 && !r.ok) toast('התיקייה עוד לא קיימת. היא נוצרת בתמלול הראשון.');
}
async function pickFolder(initial) {
  const r = await post('/api/pick-folder', { initial });
  if (r.ok) return r.path || null;
  const typed = await ask('כתובת מלאה של התיקייה', 'לשמור', initial);
  return typed === 'yes' ? '' : typed;
}
async function changeFolder(wh) {
  const path = await pickFolder(wh.output_dir || state.settings.output_dir);
  if (path != null) await post(`/api/warehouses/${wh.id}/rename`, { output_dir: path });
}
async function saveReport() {
  const res = await fetch('/api/debug-report', { method: 'POST' }).catch(() => null);
  if (!res?.ok) return toast(DOWN);
  const a = h('a', { href: URL.createObjectURL(await res.blob()), download: 'transcriber-report.json' });
  a.click();
  URL.revokeObjectURL(a.href);
}

// ----- Pairing -----
async function openPairing() {
  $('pair-code').textContent = '······';
  if (!$('pair').open) $('pair').showModal();
  const r = await post('/api/pair');
  if (r.ok) $('pair-code').textContent = r.code;
}
let pairedBefore = null;
function drawPairing() {
  $('unpair').hidden = !state.paired;
  $('pair-state').textContent = state.paired ? 'תוסף אחד או יותר כבר מחוברים.' : '';
  if (pairedBefore != null && state.paired > pairedBefore && $('pair').open) { $('pair').close(); toast('התוסף מחובר'); }
  pairedBefore = state.paired;
}

// ----- Settings -----
const MODELS = {
  auto: 'אוטומטי: המתאים לשפה ולמחשב', 'ivrit-turbo': 'עברית, מהיר (ivrit.ai turbo, 1.6 GB)', 'ivrit-large': 'עברית, מדויק ואיטי (ivrit.ai large, 3.1 GB)',
  'large-v3-turbo': 'כל השפות, מהיר (large-v3-turbo, 1.6 GB)', 'large-v3': 'כל השפות, מדויק ואיטי (large-v3, 3.1 GB)', medium: 'בינוני (medium, 1.5 GB)', small: 'קטן, למחשב חלש (small, 0.5 GB)', base: 'קטן מאוד, לבדיקה (base, 0.15 GB)',
};
const LANGUAGES = { he: 'עברית', en: 'אנגלית', ar: 'ערבית', ru: 'רוסית', '': 'זיהוי אוטומטי' };
function openSettings() {
  const s = state.settings, m = state.meta;
  const select = (id, values, value, words = {}) => h('select', { id }, values.map((v) => h('option', { value: v, selected: v === value }, words[v] || v)));
  const field = (label, hint, id, ...control) => h('div', { className: 'field' }, h('label', { htmlFor: id }, label), control, hint && h('small', {}, hint));
  const languages = s.language in LANGUAGES ? Object.keys(LANGUAGES) : [...Object.keys(LANGUAGES), s.language];
  $('settings-form').replaceChildren(
    field('מודל', 'המודל יורד פעם אחת, בתמלול הראשון.', 'set-model', select('set-model', m.models, s.model, MODELS)),
    field('שפת ההקלטות', '', 'set-language', select('set-language', languages, s.language, LANGUAGES)),
    field('תיקיית התמלולים', 'לכל קורס נוצרת בה תיקייה.', 'set-output', h('div', { className: 'row' }, h('input', { type: 'text', id: 'set-output', className: 'path grow', value: s.output_dir }), btn('בחירה', async () => { const p = await pickFolder($('set-output').value); if (p != null) $('set-output').value = p; }, 'small'))),
    h('div', { className: 'field' }, h('b', {}, 'קבצים לכל הקלטה'), h('div', { className: 'checks' }, m.formats.map((f) => h('label', {}, h('input', { type: 'checkbox', name: 'format', value: f, checked: s.formats.includes(f) }), ' ', { txt: 'טקסט (TXT)', srt: 'כתוביות (SRT)', vtt: 'כתוביות לדפדפן (VTT)', json: 'נתונים (JSON)' }[f] || f)))),
    field('מראה', '', 'set-theme', select('set-theme', m.themes, s.theme, { system: 'כמו המחשב', light: 'בהיר', dark: 'כהה' })),
    h('details', { className: 'field' }, h('summary', {}, 'למתקדמים'),
      field('איפה לחשב', 'אוטומטי משתמש בכרטיס מסך של NVIDIA אם יש, ועובר לבד למעבד כשהוא לא מתאים.', 'set-device', select('set-device', m.devices, s.device, { auto: 'אוטומטי', cuda: 'כרטיס מסך (cuda)', cpu: 'מעבד (cpu)' })),
      field('סוג חישוב', '', 'set-compute', select('set-compute', m.compute_types, s.compute_type, { auto: 'אוטומטי' })),
      field('Beam size', 'גבוה יותר: מעט יותר מדויק, ואיטי יותר.', 'set-beam', h('input', { type: 'number', id: 'set-beam', min: 1, max: 10, value: s.beam_size }))),
    h('div', { className: 'row end' }, h('button', { className: 'btn quiet', type: 'button', onclick: () => $('settings').close() }, 'ביטול'), h('button', { className: 'btn primary', type: 'button', onclick: saveSettings }, 'שמירה')));
  $('settings').showModal();
}
async function saveSettings() {
  const r = await post('/api/settings', {
    model: $('set-model').value, language: $('set-language').value, output_dir: $('set-output').value, theme: $('set-theme').value, device: $('set-device').value, compute_type: $('set-compute').value,
    beam_size: Number($('set-beam').value) || 5, formats: [...document.querySelectorAll('[name="format"]:checked')].map((x) => x.value),
  });
  if (r.ok) $('settings').close();
}

// ----- Start -----
$('new-course').onclick = newCourse;
$('open-settings').onclick = openSettings;
$('open-pair').onclick = openPairing;
$('unpair').onclick = async () => { if ((await post('/api/unpair')).ok) { $('pair').close(); toast('התוסף נותק'); } };
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
$('picker').onchange = (e) => { upload([...e.target.files]); e.target.value = ''; };
let depth = 0;
const over = (on) => $('drop')?.classList.toggle('over', on);
addEventListener('dragenter', () => { depth++; over(true); });
addEventListener('dragleave', () => { if (!--depth) over(false); });
addEventListener('dragover', (e) => e.preventDefault());
// Anywhere on the page: next to the frame the browser would open the file instead.
addEventListener('drop', (e) => { e.preventDefault(); depth = 0; over(false); upload([...e.dataTransfer.files]); });

const events = new EventSource('/api/events');
events.onmessage = (e) => { state = JSON.parse(e.data); $('offline').hidden = true; draw(); if (location.hash === '#pair') { history.replaceState(null, '', '/'); openPairing(); } };
events.onerror = () => { $('offline').hidden = false; };
addEventListener('hashchange', () => { if (state && location.hash === '#pair') { history.replaceState(null, '', '/'); openPairing(); } });
