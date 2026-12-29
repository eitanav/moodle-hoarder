// Popup: looks at the open tab, shows what can be downloaded from it, and hands
// the work to the service worker. Nothing here has to stay open.
'use strict';
const { h, icon, send, formatSize, itemKey, zoomList } = MH;
const $ = (id) => document.getElementById(id);
const view = $('view'), actions = $('actions');
const MOODLE = 'https://moodlearn.ariel.ac.il';
let settings, tab;
let resync = null; // re-evaluates the buttons of the view on screen
let pickAll = null; // "select all" of the list on screen, for the shortcut

// ----- Building blocks -----
function show(main, footer) {
  resync = pickAll = null;
  view.replaceChildren(...[main].flat().filter(Boolean));
  actions.replaceChildren(...[footer || []].flat().filter(Boolean));
  actions.hidden = !actions.childElementCount;
}
const busy = (key, vars) => show([h('div', { class: 'wait', role: 'status' }, h('div', { class: 'bar wait' }, h('i')), t(key, vars)), h('div', { class: 'ghost', 'aria-hidden': 'true' }, [72, 54, 81, 63, 47].map((w) => h('i', { style: `width:${w}%` })))]);
const button = (label, onclick, cls = '', ic) => h('button', { class: `btn ${cls}`, onclick }, ic && icon(ic), h('span', { class: 'lbl' }, label));
const relabel = (btn, text) => { btn.querySelector('.lbl').textContent = text; };
function message(title, text, ...more) { show(h('div', { class: 'empty' }, h('h2', {}, title), text && h('p', {}, text), more)); }

// Lives until the browser closes, so a stray click outside does not lose the
// user's picks or a finished scan.
const session = {
  get: async (k) => (await chrome.storage.session.get(k))[k],
  set: (k, v) => chrome.storage.session.set({ [k]: v }).catch(() => {}),
};

// A searchable list with checkboxes. groups: [{ name?, items }], where an item
// is { key, name, sub?, icon?, search?, tags?, extra? }. `touched` collects
// what the user ticked or cleared by hand: { key: true | false }.
function checklist({ groups, checked, touched = {}, onchange, placeholder, picks = [], filters }) {
  const rows = new Map(), groupEls = [];
  const visible = () => [...rows.values()].filter((r) => !r.el.hidden);
  const list = h('div', { class: 'list' });
  for (const g of groups) {
    const ul = h('ul');
    for (const it of g.items) {
      const box = h('input', { type: 'checkbox', checked: checked.has(it.key) });
      const sz = h('span', { class: 'sz num', dir: 'ltr' }, it.size ? formatSize(it.size) : '');
      const tags = h('span', {}, it.tags || []);
      const el = h('li', {}, h('label', { class: 'item' }, box, it.icon && icon(it.icon),
        h('span', { class: 'txt' }, h('span', { class: 'nm', dir: 'auto', title: it.name }, it.name), it.sub && h('span', { class: 'sb' }, it.sub)), tags, sz, it.extra));
      box.addEventListener('change', () => { touched[it.key] = box.checked; if (box.checked) checked.add(it.key); else checked.delete(it.key); sync(true); });
      ul.append(el);
      rows.set(it.key, { el, box, it, sz, tags, find: `${it.name} ${it.sub || ''} ${g.name || ''}`.toLowerCase() });
    }
    let el = ul;
    if (g.name) {
      const all = h('input', { type: 'checkbox', 'aria-label': g.name });
      const head = h('button', { type: 'button', 'aria-expanded': 'true', onclick: () => { const shut = el.classList.toggle('shut'); head.setAttribute('aria-expanded', String(!shut)); } }, h('span', { dir: 'auto' }, g.name), h('span', { class: 'mut num' }, String(g.items.length)), icon('chevron'));
      el = h('div', { class: 'group' }, h('div', { class: 'gh' }, all, head), ul);
      const mine = () => g.items.map((i) => rows.get(i.key)).filter((r) => !r.el.hidden);
      all.addEventListener('change', () => { for (const r of mine()) hand(r, all.checked); sync(true); });
      groupEls.push({ el, all, mine });
    }
    list.append(el);
  }
  const set = (r, on) => { r.box.checked = on; if (on) checked.add(r.it.key); else checked.delete(r.it.key); };
  const hand = (r, on) => { if (r.box.checked !== on) touched[r.it.key] = on; set(r, on); };
  function sync(byUser = false) {
    for (const g of groupEls) {
      const rs = g.mine(), on = rs.filter((r) => r.box.checked).length;
      g.all.checked = on > 0 && on === rs.length; g.all.indeterminate = on > 0 && on < rs.length;
    }
    onchange(byUser);
  }
  const search = h('input', { class: 'field', type: 'search', list: 'searchHistory', placeholder, 'aria-label': placeholder });
  search.addEventListener('change', () => rememberSearch(search.value));
  function filter() {
    const q = search.value.trim().toLowerCase();
    for (const r of rows.values()) r.el.hidden = !!q && !r.find.includes(q);
    for (const g of groupEls) g.el.hidden = !g.mine().length;
    if (q) for (const g of groupEls) g.el.classList.remove('shut');
    sync();
  }
  search.addEventListener('input', filter);
  // Quick picks act on what is on screen, so "all" after a search means "all
  // of these results".
  const pick = (test) => { for (const r of visible()) hand(r, test(r.it)); sync(true); };
  const all = button(t('pick.all'), () => pick(() => true), 'small quiet');
  all.title = 'Ctrl+A';
  const fold = groupEls.length > 1 && h('button', { class: 'btn icon small quiet fold', type: 'button', title: t('pick.fold'), 'aria-label': t('pick.fold'), onclick: () => {
    const shut = groupEls.every((g) => !g.el.classList.contains('shut'));
    for (const g of groupEls) { g.el.classList.toggle('shut', shut); g.el.querySelector('.gh button').setAttribute('aria-expanded', String(!shut)); }
  } }, icon('fold'));
  const tools = h('div', { class: 'tools' }, rows.size > 6 && h('div', { class: 'search' }, icon('search'), search),
    h('div', { class: 'picks' }, all, button(t('pick.none'), () => pick(() => false), 'small quiet'), picks.map((p) => button(p.label, () => pick(p.test), 'small quiet')), fold), filters);
  sync();
  return { tools, list, rows, sync, set, all };
}

// The last searches come back as suggestions under every search box.
const SEARCHES = 'mh-search-history';
async function rememberSearch(q = '') {
  const old = (await chrome.storage.local.get(SEARCHES))[SEARCHES];
  let list = Array.isArray(old) ? old : [];
  q = q.trim();
  if (q.length > 1) await chrome.storage.local.set({ [SEARCHES]: list = [q, ...list.filter((x) => x !== q)].slice(0, 12) });
  $('searchHistory').replaceChildren(...list.map((value) => h('option', { value })));
}

// Physical keys (e.code), so they work with a Hebrew keyboard layout too.
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.target.matches?.('input:not([type="checkbox"]), textarea, select')) return;
  const run = { KeyA: pickAll, KeyD: () => actions.querySelector('.btn.primary:not([disabled])')?.click(), KeyS: () => { if (!view.querySelector('.wait')) rescan(); } }[e.code];
  if (run) { e.preventDefault(); run(); }
});

// ----- Where are we? -----
const rescan = () => detect({ force: true }).catch(fail);
async function detect({ force = false } = {}) {
  const url = tab?.url || '';
  if (/^https:\/\/(?:[\w-]+\.)*zoom\.us\//.test(url)) return zoomView({ force });
  if (!url.startsWith(MOODLE)) return (await hasZoomFrame()) ? zoomView({ force }) : home();
  const path = new URL(url).pathname;
  if (/^\/login\//.test(path)) return message(t('home.login.title'), t('err.auth'));
  if (path.startsWith('/my/courses.php')) return coursesView();
  if (/^\/my\/?(?:index\.php)?$/.test(path)) return deadlinesView();
  if (/^\/course\/view\.php/.test(path)) return courseView(new URL(url).searchParams.get('id'));
  if (await hasZoomFrame()) return zoomView({ force });
  // Any page inside a course (a file, an assignment, one section) will do.
  const id = await inTab(() => (document.body.className.match(/(?:^|\s)course-(\d+)(?:\s|$)/) || [])[1]);
  return Number(id) > 1 ? courseView(id) : home();
}
async function inTab(func, args = []) {
  try { return (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args }))[0]?.result; } catch { return undefined; }
}
const hasZoomFrame = () => inTab(() => [...document.querySelectorAll('iframe')].some((f) => /^https:\/\/([\w-]+\.)*zoom\.us\//.test(f.src)));

function home() {
  const link = (ic, href, title, sub) => h('a', { href, target: '_blank' }, icon(ic), h('span', {}, title, h('small', {}, sub)), icon('open'));
  show(h('div', { class: 'empty' }, h('h2', {}, t('home.title')), h('p', {}, t('home.text')),
    h('div', { class: 'links' },
      link('folder', `${MOODLE}/my/courses.php`, t('home.courses'), t('home.courses.sub')),
      link('calendar', `${MOODLE}/my/`, t('home.deadlines'), t('home.deadlines.sub'))),
    h('p', {}, t('home.zoom'))));
}

function fail(e) {
  console.error('[MH]', e);
  const auth = e.code === 'auth';
  message(t(auth ? 'home.login.title' : 'err.title'), auth ? t('err.auth') : t('err.scan', { msg: e.message }), button(t('err.retry'), () => detect().catch(fail), '', 'refresh'));
}

// ----- One course -----
async function courseView(id) {
  busy('scan.course');
  const courseUrl = `${MOODLE}/course/view.php?id=${id}`;
  const c = await MH.scanCourse(courseUrl);
  c.courseId = c.courseId || id;
  const items = c.sections.flatMap((s) => s.items);
  if (!items.length) return message(t('course.empty.title'), t('course.empty.text'), button(t('err.retry'), () => detect().catch(fail), '', 'refresh'));

  const stored = await chrome.storage.local.get(`seen_${c.courseId}`);
  const prev = stored[`seen_${c.courseId}`];
  const byDefault = new Set(items.filter((it) => MH.defaultChecked(it, settings)).map(itemKey));
  const status = new Map(items.map((it) => [itemKey(it), MH.diffStatus(prev, it, byDefault.has(itemKey(it)))]));
  const fresh = (it) => ['new', 'updated'].includes(status.get(it.key));
  const memory = `mhPick_${c.courseId}`;
  // Kept between openings: only what the user changed, so a new file from the
  // lecturer still starts out ticked.
  const touched = (await session.get(memory)) || {};
  const checked = new Set(items.map(itemKey).filter((k) => touched[k] ?? byDefault.has(k)));
  const sizes = (await session.get('mhSizes')) || {};
  const tagFor = (k) => { const s = status.get(k); return s === 'new' || s === 'updated' ? h('span', { class: `tag ${s}` }, t(`tag.${s}`)) : null; };

  let share = false;
  const go = button('', async () => {
    const picked = items.filter((it) => checked.has(itemKey(it)));
    go.disabled = true;
    const r = await send({ type: 'mh-course-start', shareMode: share, courses: [{ courseName: c.courseName, courseId: c.courseId, courseUrl, sections: c.sections.map((s) => ({ name: s.name })), items: picked, known: items.map(itemKey), missing: c.missing }] });
    session.set(memory, null);
    afterStart(r, go);
  }, 'primary', 'down');
  const list = checklist({
    groups: c.sections.map((s) => ({ name: s.name, items: s.items.map((it) => ({ key: itemKey(it), name: it.name, icon: it.type, size: sizes[it.id], tags: [tagFor(itemKey(it))].filter(Boolean) })) })),
    checked, touched, placeholder: t('course.search'),
    picks: [{ label: t('pick.default'), test: (it) => byDefault.has(it.key) }, prev && { label: t('pick.new'), test: fresh }].filter(Boolean),
    onchange(byUser) {
      const picked = items.filter((it) => checked.has(itemKey(it)));
      const bytes = picked.reduce((n, it) => n + (sizes[it.id] || 0), 0);
      relabel(go, picked.length ? t('course.go', { n: picked.length }) + (bytes ? ` (\u2068${formatSize(bytes)}\u2069)` : '') : t('course.go.none'));
      go.disabled = !picked.length;
      if (byUser) session.set(memory, touched);
    },
  });
  list.list.classList.toggle('compact', settings.compactMode);
  const news = items.filter((it) => status.get(itemKey(it)) === 'new').length;
  show([
    h('div', { class: 'head' }, h('h2', { dir: 'auto' }, c.courseName),
      h('p', {}, prev?.lastDownload ? t(news ? 'course.prev.new' : 'course.prev', { date: MH.dateTime(prev.lastDownload, { dateStyle: 'short' }), n: news }) : t('course.count', { n: items.length }))),
    c.missing.length ? h('p', { class: 'warn' }, h('span', {}, t('course.missing', { n: c.missing.length, names: c.missing.map((s) => s.name).join(', ') })), button(t('err.retry'), () => detect({ force: true }).catch(fail), 'quiet', 'refresh')) : null,
    list.tools, list.list,
  ], [
    h('label', { class: 'check', title: t('course.share.hint') }, h('input', { type: 'checkbox', onchange: (e) => { share = e.target.checked; } }), h('span', {}, t('course.share'))),
    h('div', { class: 'row' }, go),
  ]);
  resync = list.sync; pickAll = () => list.all.click();
  probeSizes(items, { sizes, prev, status, touched, list, tagFor });
}

// Asking for a size counts in Moodle as viewing the file. So ask only about
// files that were already downloaded (a new size means the lecturer replaced
// it), and about the rest only for a user who set a size limit.
async function probeSizes(items, { sizes, prev, status, touched, list, tagFor }) {
  const limit = settings.maxFileSizeMB > 0 ? settings.maxFileSizeMB * 1048576 : 0;
  const asked = (await session.get('mhSizesAt')) || {};
  const last = (it) => prev?.items?.find((p) => itemKey(p) === itemKey(it));
  const lastSize = (it) => (['resource', 'file'].includes(it.type) && last(it)?.size) || 0;
  const updated = (key) => { status.set(key, 'updated'); list.rows.get(key).tags.replaceChildren(tagFor(key)); };
  // Folders, assignments and pages: only those already downloaded, so that
  // nothing gets marked as viewed.
  MH.pool(items.filter((it) => MH.hasPrint(it) && last(it)?.print), 4, async (it) => {
    const recent = Date.now() - asked[`p${it.id}`] < 6e5 && !(asked[`p${it.id}`] < prev.lastDownload);
    const print = recent ? sizes[`p${it.id}`] : await MH.contentPrint(it, { retries: 0 }).catch(() => '');
    if (!print) return;
    if (!recent) { asked[`p${it.id}`] = Date.now(); sizes[`p${it.id}`] = print; session.set('mhSizes', sizes); session.set('mhSizesAt', asked); }
    if (print !== last(it).print) updated(itemKey(it));
  });
  await MH.pool(items.filter((it) => MH.sizeProbeUrl(it) && (limit || lastSize(it))), 4, async (it) => {
    const key = itemKey(it), row = list.rows.get(key);
    // Good for ten minutes, and never from before the last download.
    const recent = Date.now() - asked[it.id] < 6e5 && !(asked[it.id] < prev?.lastDownload);
    const size = (recent && sizes[it.id]) || await MH.probeItemSize(it);
    if (!size) return;
    if (!recent) asked[it.id] = Date.now();
    sizes[it.id] = size;
    row.sz.textContent = formatSize(size);
    const before = lastSize(it);
    if (before && before !== size) updated(key);
    if (limit && size > limit) { row.el.firstChild.classList.add('big'); row.el.title = t('course.big', { mb: settings.maxFileSizeMB }); if (!(key in touched)) list.set(row, false); }
    list.sync();
  });
  session.set('mhSizes', sizes); session.set('mhSizesAt', asked);
}

function afterStart(r, btn) {
  if (r.ok) return; // stays off until the job ends, see mountJobs below
  btn.disabled = false;
  actions.querySelector('.tag.bad')?.remove();
  actions.prepend(h('p', { class: 'tag bad', role: 'alert', style: 'white-space:normal;margin-bottom:8px;padding:4px 10px' }, MH.errText(r.error)));
}

// ----- My courses -----
async function coursesView() {
  busy('scan.courses');
  let courses = [], stable = 0;
  for (let i = 0; i < 16 && stable < 2; i++) { // cards are drawn by script, a few at a time
    const now = (await inTab(readCourses)) || [];
    stable = now.length && now.length === courses.length ? stable + 1 : 0;
    courses = now;
    if (stable < 2) await MH.sleep(400);
  }
  if (!courses.length) return message(t('courses.empty.title'), t('courses.empty.text'), button(t('err.retry'), () => detect().catch(fail), '', 'refresh'));

  const s = await chrome.storage.local.get(['mh-course-pins', 'mh-course-clicks', ...courses.map((c) => `seen_${c.id}`)]);
  const pins = new Set(Array.isArray(s['mh-course-pins']) ? s['mh-course-pins'] : Object.keys(s['mh-course-pins'] || {}));
  const clicks = s['mh-course-clicks'] || {};
  const rank = (c) => (pins.has(c.id) ? 1e6 : 0) + (clicks[c.id] || 0);
  courses.sort((a, b) => rank(b) - rank(a));
  const checked = new Set();
  let onlyNew = false;
  const go = button('', async () => {
    go.disabled = true;
    const picked = courses.filter((c) => checked.has(c.id));
    afterStart(await send({ type: 'mh-course-start', courses: picked.map((c) => ({ courseName: c.name, courseId: c.id, courseUrl: c.url, onlyNew })) }), go);
  }, 'primary', 'down');
  const list = checklist({
    groups: [{
      items: courses.map((c) => {
        const last = s[`seen_${c.id}`]?.lastDownload;
        const pin = h('button', { class: 'btn icon', type: 'button', 'aria-pressed': String(pins.has(c.id)), title: t('courses.pin'), 'aria-label': t('courses.pin'), onclick: async (e) => {
          e.preventDefault(); e.stopPropagation();
          const b = e.currentTarget;
          if (!pins.delete(c.id)) pins.add(c.id);
          b.setAttribute('aria-pressed', String(pins.has(c.id)));
          await chrome.storage.local.set({ 'mh-course-pins': [...pins] });
        } }, icon('pin'));
        return { key: c.id, name: c.name, sub: last ? t('courses.last', { date: MH.dateTime(last, { dateStyle: 'short' }) }) : '', extra: pin };
      }),
    }],
    checked, placeholder: t('courses.search'),
    onchange() { relabel(go, checked.size ? t('courses.go', { n: checked.size }) : t('courses.go.none')); go.disabled = !checked.size; },
  });
  show([h('div', { class: 'head' }, h('h2', {}, t('courses.title')), h('p', {}, t('courses.count', { n: courses.length }))), list.tools, list.list], [
    h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { onlyNew = e.target.checked; } }), h('span', {}, t('courses.onlynew'))),
    h('div', { class: 'row' }, go),
  ]);
  resync = list.sync; pickAll = () => list.all.click();
}
function readCourses() {
  const out = new Map();
  for (const a of document.querySelectorAll('a[href*="/course/view.php?"]')) {
    const id = (a.href.match(/[?&]id=(\d+)/) || [])[1];
    if (!id || id === '1' || a.closest('nav, header, footer, .breadcrumb')) continue;
    const el = a.querySelector('.coursename .multiline, .coursename, .text-truncate, .multiline') || a;
    const c = el.cloneNode(true);
    c.querySelectorAll('.sr-only, .visually-hidden, .accesshide').forEach((n) => n.remove());
    const name = (c.textContent.trim() || a.getAttribute('aria-label') || a.title || '').replace(/\s+/g, ' ').trim();
    if (!name || /^(view|more|פרטים|מידע נוסף|הצג עוד)$/i.test(name)) continue;
    // The picture and the title link to the same course; keep the longer text.
    if (!out.has(id) || out.get(id).name.length < name.length) out.set(id, { id, name, url: `${location.origin}/course/view.php?id=${id}` });
  }
  return [...out.values()];
}

// ----- Deadlines -----
async function deadlinesView() {
  busy('scan.deadlines');
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/util.js', 'lib/dates.js', 'lib/deadlines.js'] });
  const read = () => inTab(() => MH.deadlines.readDeadlines());
  let list = (await read()) || [];
  for (let i = 0; i < 8 && !list.length; i++) { await MH.sleep(400); list = (await read()) || []; }
  for (let i = 0; i < 10 && list.length; i++) { // "show more" until nothing is added
    const clicked = await inTab(() => {
      const root = document.querySelector('[data-block="timeline"], .block_timeline') || document;
      const b = root.querySelector('[data-region="view-more"] button:not([disabled]), [data-action="more-events"]:not([disabled]), [data-action="view-more"]:not([disabled])')
        || [...root.querySelectorAll('button:not([disabled])')].find((x) => /show\s*more|view\s*more|load\s*more|הצג(?:ת)?\s*(?:עוד|פעילויות)|פעילויות\s*נוספות|טען\s*עוד/i.test(x.textContent));
      b?.click();
      return !!b;
    });
    if (!clicked) break;
    const before = list.length;
    for (let w = 0; w < 8 && list.length === before; w++) { await MH.sleep(300); list = (await read()) || list; }
    if (list.length === before) break;
  }
  const s = await chrome.storage.local.get(['hiddenDeadlines', 'deadlinesSnapshot']);
  const rows = MH.deadlines.annotate(list, { hidden: s.hiddenDeadlines, prev: s.deadlinesSnapshot?.deadlines });
  if (list.length) await chrome.storage.local.set({ deadlinesSnapshot: { date: Date.now(), deadlines: list.map(({ id, due, title, course }) => ({ id, due, title, course })) } });
  if (!rows.length) return message(t('deadlines.empty.title'), t('deadlines.empty.text'), h('div', { class: 'links' }, h('a', { href: `${MOODLE}/my/courses.php`, target: '_blank' }, icon('folder'), h('span', {}, t('home.courses')), icon('open'))));

  const checked = new Set(rows.filter((d) => d.due && d.kind !== 'late').map((d) => d.id));
  const go = button('', async () => {
    const picked = rows.filter((d) => checked.has(d.id) && d.due);
    const ics = MH.buildICS(picked.map((d) => ({ uid: `dashboard-${d.id}@moodle-hoarder`, summary: d.course ? `${d.title} (${d.course})` : d.title, start: new Date(d.due), url: d.url, description: d.course })), 'Moodle');
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    try { await chrome.downloads.download({ url, filename: MH.withSubfolder(settings.downloadSubfolder, `moodle-deadlines_${MH.isoDate()}.ics`), saveAs: settings.saveAs }); relabel(go, t('deadlines.saved')); } catch (e) { if (!/cancel/i.test(e.message)) afterStart({ error: e.message }, go); }
  }, 'primary', 'calendar');
  const groups = ['late', 'thisWeek', 'future', 'unknown'].map((k) => ({
    name: t(`deadlines.${k}`),
    items: rows.filter((d) => d.kind === k).map((d) => ({ key: d.id, name: d.title || '?', sub: [d.due && MH.dateTime(d.due, { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }), d.course].filter(Boolean).join(' · '), tags: d.change ? [h('span', { class: `tag ${d.change}` }, t(`tag.${d.change}`))] : [] })),
  })).filter((g) => g.items.length);
  const cl = checklist({
    groups, checked, placeholder: t('deadlines.search'),
    onchange() { const n = rows.filter((d) => checked.has(d.id) && d.due).length; relabel(go, n ? t('deadlines.go', { n }) : t('deadlines.go.none')); go.disabled = !n; },
  });
  show([h('div', { class: 'head' }, h('h2', {}, t('deadlines.title')), h('p', {}, t('deadlines.hint'))), cl.tools, cl.list], h('div', { class: 'row' }, go));
  resync = cl.sync; pickAll = () => cl.all.click();
}

// ----- Zoom recordings -----
async function zoomView({ force = false } = {}) {
  const cacheKey = `mhZoomScan_${tab.id}`;
  if (/\/rec\/(?:play|share)\//.test(tab.url)) return singleRecording();
  const cached = !force && await session.get(cacheKey);
  let data = cached && cached.tabUrl === tab.url && Date.now() - cached.at < 20 * 60000 ? cached : null;
  if (data) {
    data.frameId = await zoomList.findScanned(tab.id, data);
    if (data.frameId == null) data = null;
  }
  if (!data) {
    const running = await chrome.storage.local.get(['mhJob_transcripts', 'mhJob_videos']);
    if (Object.values(running).some((j) => j?.state === 'running' && (j.resolving || j.phase === 'resolve'))) return message(t('zoom.busy.title'), t('zoom.busy.text'));
    busy('scan.zoom');
    data = await zoomList.scanAllPages(tab.id, ({ page, total }) => busy('scan.zoom.page', { page, n: total }));
    if (!data.recordings.length) {
      console.warn('[MH] zoom scan', data);
      return message(t('zoom.empty.title'), t('zoom.empty.text'), button(t('err.retry'), () => zoomView({ force: true }).catch(fail), '', 'refresh'));
    }
    data.at = Date.now(); data.tabUrl = tab.url;
    if (!data.partial) session.set(cacheKey, data);
  }
  const recs = data.recordings;
  const have = new Set((await MH.idb.all('transcripts').catch(() => [])).filter((r) => !r.temp).map((r) => r.id));
  const checked = new Set(recs.map((r) => r.id));
  const start = (mode, label, cls, ic) => {
    const b = button(label, async () => {
      b.disabled = true;
      afterStart(await send({ type: 'mh-zoom-start', mode, tabId: tab.id, frameId: data.frameId, pageUrl: data.pageUrl, recordings: recs.filter((r) => checked.has(r.id)) }), b);
      setTimeout(() => cl.sync(), 1500);
    }, cls, ic);
    return b;
  };
  const buttons = [start('transcripts', t('zoom.go.transcripts'), 'primary', 'text'), start('videos', t('zoom.go.videos'), '', 'video'), start('links', t('zoom.go.links'), '', 'url')];
  const topic = MH.dominant(recs.map((r) => r.topic));
  const cl = checklist({
    // The heading already names the course, so rows lead with what differs: the date.
    groups: [{ items: recs.map((r) => ({ key: r.id, ...(topic.share >= 0.7 && r.topic === topic.value && r.date ? { name: r.date, sub: r.duration } : { name: r.topic || '?', sub: [r.date, r.duration].filter(Boolean).join(' · ') }), icon: 'video', tags: have.has(r.id) ? [h('span', { class: 'tag ok' }, t('zoom.have'))] : [] })) }],
    checked, placeholder: t('zoom.search'), picks: have.size ? [{ label: t('zoom.pick.missing'), test: (it) => !have.has(it.key) }] : [],
    onchange() { for (const b of buttons) b.disabled = !checked.size; const c = document.getElementById('zoomCount'); if (c) c.textContent = t('zoom.count', { k: checked.size, n: recs.length }); },
  });
  show([
    h('div', { class: 'head' }, h('h2', { dir: 'auto' }, topic.share >= 0.7 ? topic.value : t('zoom.title')),
      h('p', {}, h('span', { id: 'zoomCount' }, t('zoom.count', { k: checked.size, n: recs.length })), ' ', h('button', { class: 'btn small quiet', onclick: () => zoomView({ force: true }).catch(fail) }, t('zoom.rescan')))),
    data.partial ? h('p', { class: 'warn' }, h('span', {}, t('zoom.partial'))) : null,
    cl.tools, cl.list,
  ], [h('p', { class: 'mut', style: 'font-size:13px;margin-bottom:9px' }, t('zoom.hint')), h('div', { class: 'row' }, buttons)]);
  resync = cl.sync; pickAll = () => cl.all.click();
}

// The user is watching one recording: offer that one.
function singleRecording() {
  const topic = (tab.title || '').replace(/\s*[-–|]\s*Zoom.*$/i, '').trim() || 'Zoom';
  const rec = { id: `url|${new URL(tab.url).pathname.slice(0, 90)}`, topic, date: '', url: tab.url };
  const start = (mode, label, cls, ic) => { const b = button(label, async () => { b.disabled = true; afterStart(await send({ type: 'mh-zoom-start', mode, recordings: [rec] }), b); }, cls, ic); return b; };
  show(h('div', { class: 'empty' }, h('h2', { dir: 'auto' }, topic), h('p', {}, t('zoom.single'))), h('div', { class: 'row' }, start('transcripts', t('zoom.go.transcripts'), 'primary', 'text'), start('videos', t('zoom.go.videos'), '', 'video')));
}

// ----- Right-click queue -----
async function drawQueue() {
  const list = (await chrome.storage.local.get('rightClickQueue')).rightClickQueue || [];
  $('queue').replaceChildren(...(!list.length ? [] : [h('div', { class: 'job' }, h('div', { class: 'top' }, icon('down'), h('span', { class: 'title' }, t('queue.count', { n: list.length })),
    button(t('queue.go'), async (e) => { e.currentTarget.disabled = true; const r = await send({ type: 'mh-queue-download' }); if (!r.ok) { alert(MH.errText(r.error)); drawQueue(); } }, 'small'),
    button(t('queue.clear'), () => chrome.storage.local.set({ rightClickQueue: [] }), 'small quiet')))]));
}

// ----- First run -----
function consent() {
  return new Promise((resolve) => {
    show(h('div', { class: 'empty' }, h('h2', {}, t('disc.title')), h('p', {}, t('disc.body')), h('ul', {}, ['disc.li1', 'disc.li2', 'disc.li3'].map((k) => h('li', {}, t(k))))),
      h('div', { class: 'row' }, button(t('disc.accept'), async () => { await chrome.storage.local.set({ mhDisclaimerAccepted: true }); resolve(); }, 'primary')));
  });
}

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const lang = tab?.url?.startsWith(MOODLE) ? await inTab(() => document.documentElement.lang) : '';
  if (lang) await chrome.storage.local.set({ mhLastLang: lang });
  settings = await MH.boot(lang);
  $('openHighlights').append(icon('star'), t('hl.title'));
  $('openHighlights').onclick = MH.openHighlights;
  $('openOptions').append(icon('gear'));
  $('openOptions').title = t('options.title');
  $('openOptions').setAttribute('aria-label', t('options.title'));
  $('openOptions').onclick = () => chrome.runtime.openOptionsPage();
  if (!(await chrome.storage.local.get('mhDisclaimerAccepted')).mhDisclaimerAccepted) await consent();
  rememberSearch();
  MH.mountJobs($('jobs'), (running) => { if (!running.includes('course')) resync?.(); });
  drawQueue();
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.rightClickQueue) drawQueue(); });
  await detect();
})().catch(fail);
