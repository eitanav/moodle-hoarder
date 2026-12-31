// Popup: looks at the open tab, shows what can be downloaded from it, and hands
// the work to the service worker. Nothing here has to stay open.
'use strict';
const { h, icon, send, formatSize, itemKey, zoomList } = MH;
const $ = (id) => document.getElementById(id);
const view = $('view'), actions = $('actions');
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
// What to say while the page is read. `of` (0 to 1) when it is known how much is
// left. Later calls change the text and keep the bar moving where it was.
function busy(key, vars, of = 0) {
  let box = view.querySelector('.wait');
  if (!box) {
    box = h('div', { class: 'wait', role: 'status' }, h('div', { class: 'bar wait' }, h('i')), h('span'));
    show([box, h('div', { class: 'ghost', 'aria-hidden': 'true' }, [72, 54, 81, 63, 47].map((w) => h('div', { class: 'card' }, h('span', { class: 'skel' }), h('span', { class: 'skel', style: `width:${w}%` }))))]);
  }
  const bar = box.firstChild;
  bar.classList.toggle('wait', !of);
  bar.firstChild.style.width = of ? `${of * 100}%` : '';
  box.lastChild.textContent = t(key, vars);
}
const button = (label, onclick, cls = '', ic) => h('button', { class: `btn ${cls}`, onclick }, ic && icon(ic), h('span', { class: 'lbl' }, label));
const relabel = (btn, text) => { btn.querySelector('.lbl').textContent = text; };
const card = (mark, title, text, more, bad) => h('div', { class: `empty${bad ? ' bad' : ''}` }, h('span', { class: 'mark' }, icon(mark)), h('h2', { dir: 'auto' }, title), text && h('p', {}, text), more);
function message(title, text, ...more) { show(card('info', title, text, more)); }

// Lives until the browser closes, so a stray click outside does not lose the
// user's picks or a finished scan.
const session = {
  get: async (k) => (await chrome.storage.session.get(k))[k],
  set: (k, v) => chrome.storage.session.set({ [k]: v }).catch(() => {}),
};

// Something Moodle keeps closed: shown, so that nobody looks for it, but there
// is nothing to tick.
const lockedRow = (it) => h('li', {}, h('div', { class: 'item locked' }, h('input', { type: 'checkbox', disabled: true, 'aria-label': `${it.name}: ${t('look.locked')}` }), icon('lock'),
  h('span', { class: 'txt' }, h('span', { class: 'nm', dir: 'auto', title: it.name }, it.name), h('span', { class: 'sb', dir: 'auto' }, it.locked === true ? t('look.locked') : it.locked))));

// What Moodle names on the course page in front but keeps closed for this user:
// until a date, for another group, after a grade. It has no link, and nothing is
// asked of Moodle about it.
const closedInTab = () => inTab(() => {
  const text = (e) => { const c = e?.cloneNode(true); c?.querySelectorAll('.accesshide, .sr-only, .visually-hidden').forEach((x) => x.remove()); return (c?.textContent || '').replace(/\s+/g, ' ').trim(); };
  return [...document.querySelectorAll('li.activity')].flatMap((li) => {
    const why = li.querySelector('.availabilityinfo, [data-region="availabilityinfo"]');
    // The reason may itself link to another activity.
    if (!why || [...li.querySelectorAll('a[href*="/mod/"]')].some((a) => !why.contains(a))) return [];
    const name = text(li.querySelector('.instancename')) || li.querySelector('[data-activityname]')?.dataset.activityname || '';
    return name ? [{ name, why: text(why).slice(0, 160), section: text(li.closest('li.section, [data-region="course-section"]')?.querySelector('.sectionname')) }] : [];
  });
});
// They go to the end of their own section.
function withLocked(groups, locked = []) {
  for (const { name, section, why } of locked) {
    let g = groups.find((x) => x.name === section);
    if (!g) groups.push(g = { name: section, items: [] });
    g.items.push({ name, locked: why || true });
  }
  return groups;
}

// A searchable list with checkboxes. groups: [{ name?, items }], where an item
// is { key, name, sub?, icon?, search?, tags?, extra?, locked? }. `touched` collects
// what the user ticked or cleared by hand: { key: true | false }.
function checklist({ groups, checked, touched = {}, onchange, placeholder, picks = [], filters }) {
  const rows = new Map(), groupEls = [], locked = [];
  const visible = () => [...rows.values()].filter((r) => !r.el.hidden);
  const list = h('div', { class: 'list' });
  for (const g of groups) {
    const ul = h('ul');
    for (const it of g.items) {
      if (it.locked) { const el = lockedRow(it); ul.append(el); locked.push({ el, find: `${it.name} ${g.name || ''}`.toLowerCase() }); continue; }
      const box = h('input', { type: 'checkbox', checked: checked.has(it.key) });
      const sz = h('span', { class: 'sz num', dir: 'ltr' }, it.size ? formatSize(it.size) : '');
      const tags = h('span', { class: 'tags' }, it.tags || []);
      const el = h('li', {}, h('label', { class: 'item' }, box, it.icon && icon(it.icon),
        h('span', { class: 'txt' }, h('span', { class: 'nm', dir: 'auto', title: it.name }, it.name), it.sub && h('span', { class: 'sb' }, it.sub)), tags, sz, it.extra));
      box.addEventListener('change', () => { touched[it.key] = box.checked; if (box.checked) checked.add(it.key); else checked.delete(it.key); sync(true); });
      ul.append(el);
      rows.set(it.key, { el, box, it, sz, tags, find: `${it.name} ${it.sub || ''} ${g.name || ''}`.toLowerCase() });
    }
    let el = ul;
    if (g.name) {
      const all = h('input', { type: 'checkbox', 'aria-label': g.name });
      const head = h('button', { type: 'button', 'aria-expanded': 'true', onclick: () => { const shut = el.classList.toggle('shut'); head.setAttribute('aria-expanded', String(!shut)); } }, h('span', { dir: 'auto' }, g.name), h('span', { class: 'num', dir: 'ltr' }), icon('chevron'));
      el = h('div', { class: 'group' }, h('div', { class: 'gh' }, h('label', { class: 'all' }, all), head), h('div', { class: 'fold-in' }, ul));
      const mine = () => g.items.map((i) => rows.get(i.key)).filter((r) => r && !r.el.hidden);
      all.addEventListener('change', () => { for (const r of mine()) hand(r, all.checked); sync(true); });
      groupEls.push({ el, all, mine, count: head.children[1] });
    }
    list.append(el);
  }
  const set = (r, on) => { r.box.checked = on; if (on) checked.add(r.it.key); else checked.delete(r.it.key); };
  const hand = (r, on) => { if (r.box.checked !== on) touched[r.it.key] = on; set(r, on); };
  function sync(byUser = false) {
    for (const g of groupEls) {
      const rs = g.mine(), on = rs.filter((r) => r.box.checked).length;
      g.all.checked = on > 0 && on === rs.length; g.all.indeterminate = on > 0 && on < rs.length;
      g.all.disabled = !rs.length; g.count.textContent = `${on}/${rs.length}`;
    }
    onchange(byUser);
  }
  const search = h('input', { class: 'field', type: 'search', list: 'searchHistory', placeholder, 'aria-label': placeholder });
  search.addEventListener('change', () => rememberSearch(search.value));
  function filter() {
    const q = search.value.trim().toLowerCase();
    for (const r of [...rows.values(), ...locked]) r.el.hidden = !!q && !r.find.includes(q);
    for (const g of groupEls) g.el.hidden = !g.el.querySelector('li:not([hidden])');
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
  const site = await moodleOf(url);
  if (!site) return (await hasZoomFrame()) ? zoomView({ force }) : (await offerSite()) || home();
  MH.site.use(site);
  const path = url.slice(site.length).split(/[?#]/)[0] || '/';
  if (/^\/login\//.test(path)) return message(t('home.login.title'), t('err.auth'));
  if (path.startsWith('/my/courses.php')) return coursesView();
  if (/^\/my\/?(?:index\.php)?$/.test(path)) return deadlinesView();
  if (/^\/course\/view\.php/.test(path)) return courseView(new URL(url).searchParams.get('id'));
  if (await hasZoomFrame()) return zoomView({ force });
  // Any page inside a course (a file, an assignment, one section) will do.
  const id = await inTab(() => (document.body.className.match(/(?:^|\s)course-(\d+)(?:\s|$)/) || [])[1]);
  return Number(id) > 1 ? courseView(id) : home();
}
// The Moodle of the open tab, or ''. Beside the one from the settings there may
// be others on the same host, such as the courses of past years.
async function moodleOf(url) {
  const base = MH.site.baseOf(url);
  if (!base || !(await MH.site.hasAccess(url))) return '';
  if (base === MH.site.ARIEL || base === MH.site.baseOf(settings.moodleUrl)) return base;
  return (await pageSite()) === base ? base : '';
}
// The address a page of Moodle gives as its own, or ''.
const pageCfg = () => inTab(() => [...document.scripts].find((s) => s.text.includes('M.cfg'))?.text.slice(0, 50000));
async function pageSite() {
  const own = MH.site.readPage(await pageCfg());
  return own && MH.site.baseOf(own.url);
}
// A Moodle the extension does not know. Opening the popup lets it look at this
// one page (activeTab), which is enough to recognise it.
async function offerSite() {
  const site = await pageSite();
  return site ? MH.offerSite(site, { show, message, done: () => detect().catch(fail) }) : false;
}
async function inTab(func, args = []) {
  try { return (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args }))[0]?.result; } catch { return undefined; }
}
const hasZoomFrame = () => inTab(() => [...document.querySelectorAll('iframe')].some((f) => /^https:\/\/([\w-]+\.)*zoom\.us\//.test(f.src)));

function home() {
  const link = (ic, href, title, sub) => h('a', { href, target: '_blank' }, icon(ic), h('span', {}, title, h('small', {}, sub)), icon('open'));
  show(h('div', { class: 'empty' }, h('h2', {}, t('home.title')), h('p', {}, t('home.text')),
    h('div', { class: 'links' },
      link('folder', MH.site.page('/my/courses.php'), t('home.courses'), t('home.courses.sub')),
      link('calendar', MH.site.page('/my/'), t('home.deadlines'), t('home.deadlines.sub')),
      // personal:start
      // The page is read there, by this click; opening the popup has allowed this one tab.
      /^https?:/.test(tab?.url || '') && link('upload', `personal.html#data?tab=${tab.id}`, t('me.read'), t('me.read.sub')),
      link('user', 'personal.html', t('me.open'), t('me.open.sub')),
      // personal:end
    ),
    h('p', {}, t('home.zoom'))));
}

function fail(e) {
  console.error('[MH]', e);
  const auth = e.code === 'auth';
  show(card(auth ? 'user' : 'warn', t(auth ? 'home.login.title' : 'err.title'), auth ? t('err.auth') : t('err.scan', { msg: e.message }), button(t('err.retry'), () => detect().catch(fail), '', 'refresh'), !auth));
}

// ----- One course -----
async function courseView(id) {
  busy('scan.course');
  const courseUrl = MH.site.courseUrl(id);
  const [c, closed] = await Promise.all([MH.scanCourse(courseUrl), closedInTab()]);
  c.courseId = c.courseId || id;
  const items = c.sections.flatMap((s) => s.items);
  if (!items.length) return message(t('course.empty.title'), t('course.empty.text'), button(t('err.retry'), () => detect().catch(fail), '', 'refresh'));

  const own = MH.site.scoped(courseUrl, c.courseId);
  const prev = (await chrome.storage.local.get(`seen_${own}`))[`seen_${own}`];
  const byDefault = new Set(items.filter((it) => MH.defaultChecked(it, settings)).map(itemKey));
  const status = new Map(items.map((it) => [itemKey(it), MH.diffStatus(prev, it, byDefault.has(itemKey(it)))]));
  const fresh = (it) => ['new', 'updated'].includes(status.get(it.key));
  const memory = `mhPick_${own}`;
  // Kept between openings: only what the user changed, so a new file from the
  // lecturer still starts out ticked.
  const touched = (await session.get(memory)) || {};
  const checked = new Set(items.map(itemKey).filter((k) => touched[k] ?? byDefault.has(k)));
  const sizes = (await session.get(MH.site.key('mhSizes'))) || {};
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
    groups: withLocked(c.sections.map((s) => ({ name: s.name, items: s.items.map((it) => ({ key: itemKey(it), name: it.name, icon: it.type, size: sizes[it.id], tags: [tagFor(itemKey(it))].filter(Boolean) })) })), closed),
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
    h('div', { class: 'head' }, h('h2', { dir: 'auto', title: c.courseName }, c.courseName),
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
  const SIZES = MH.site.key('mhSizes'), ASKED = MH.site.key('mhSizesAt');
  const asked = (await session.get(ASKED)) || {};
  const before = new Map((prev?.items || []).map((p) => [itemKey(p), p])), last = (it) => before.get(itemKey(it));
  const lastSize = (it) => (['resource', 'file'].includes(it.type) && last(it)?.size) || 0;
  const updated = (key) => { status.set(key, 'updated'); list.rows.get(key).tags.replaceChildren(tagFor(key)); };
  // Folders, assignments and pages: only those already downloaded, so that
  // nothing gets marked as viewed.
  MH.pool(items.filter((it) => MH.hasPrint(it) && last(it)?.print), 4, async (it) => {
    const recent = Date.now() - asked[`p${it.id}`] < 6e5 && !(asked[`p${it.id}`] < prev.lastDownload);
    const print = recent ? sizes[`p${it.id}`] : await MH.contentPrint(it, { retries: 0 }).catch(() => '');
    if (!print) return;
    if (!recent) { asked[`p${it.id}`] = Date.now(); sizes[`p${it.id}`] = print; session.set(SIZES, sizes); session.set(ASKED, asked); }
    if (!MH.samePrint(last(it).print, print)) updated(itemKey(it));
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
    if (lastSize(it) && lastSize(it) !== size) updated(key);
    if (limit && size > limit) { row.el.firstChild.classList.add('big'); row.el.title = t('course.big', { mb: settings.maxFileSizeMB }); if (!(key in touched)) list.set(row, false); }
    list.sync();
  });
  session.set(SIZES, sizes); session.set(ASKED, asked);
}

function afterStart(r, btn) {
  if (r.ok) return; // stays off until the job ends, see mountJobs below
  btn.disabled = false;
  actions.querySelector('.fault')?.remove();
  actions.prepend(h('p', { class: 'fault', role: 'alert' }, icon('warn'), h('span', {}, MH.errText(r.error))));
}

// ----- My courses -----
async function coursesView() {
  busy('scan.courses');
  let courses = [], stable = 0;
  for (let i = 0; i < 16 && stable < 2; i++) { // cards are drawn by script, a few at a time
    const now = (await inTab(readCourses, [MH.site.url])) || [];
    stable = now.length && now.length === courses.length ? stable + 1 : 0;
    courses = now;
    if (stable < 2) await MH.sleep(400);
  }
  if (!courses.length) return message(t('courses.empty.title'), t('courses.empty.text'), button(t('err.retry'), () => detect().catch(fail), '', 'refresh'));

  for (const c of courses) c.id = MH.site.scoped(c.url, c.id);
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
    afterStart(await send({ type: 'mh-course-start', courses: picked.map((c) => ({ courseName: c.name, courseId: MH.site.plainId(c.id), courseUrl: c.url, onlyNew })) }), go);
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
function readCourses(site) {
  const out = new Map();
  for (const a of document.querySelectorAll('a[href*="/course/view.php?"]')) {
    const id = (a.href.match(/[?&]id=(\d+)/) || [])[1];
    if (!id || id === '1' || !a.href.startsWith(`${site}/course/`) || a.closest('nav, header, footer, .breadcrumb')) continue;
    const el = a.querySelector('.coursename .multiline, .coursename, .text-truncate, .multiline') || a;
    const c = el.cloneNode(true);
    c.querySelectorAll('.sr-only, .visually-hidden, .accesshide').forEach((n) => n.remove());
    const name = (c.textContent.trim() || a.getAttribute('aria-label') || a.title || '').replace(/\s+/g, ' ').trim();
    if (!name || /^(view|more|פרטים|מידע נוסף|הצג עוד)$/i.test(name)) continue;
    // The picture and the title link to the same course; keep the longer text.
    if (!out.has(id) || out.get(id).name.length < name.length) out.set(id, { id, name, url: `${site}/course/view.php?id=${id}` });
  }
  return [...out.values()];
}

// ----- Deadlines -----
// What the page itself shows, for a Moodle whose service did not answer.
async function shownDeadlines() {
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
  return list;
}
async function deadlinesView() {
  busy('scan.deadlines');
  const told = await MH.news.timeline(MH.site.url, MH.site.readPage(await pageCfg())?.key).catch(() => null), list = told || await shownDeadlines();
  const HIDDEN = MH.site.key('hiddenDeadlines'), LAST = MH.site.key('deadlinesSnapshot');
  const s = await chrome.storage.local.get([HIDDEN, LAST]);
  const rows = MH.deadlines.annotate(list, { hidden: s[HIDDEN], prev: s[LAST]?.deadlines });
  // With nothing left to hand in there is also nothing to be reminded of. An
  // empty page alone proves nothing.
  if (told || list.length) await chrome.storage.local.set({ [LAST]: { date: Date.now(), deadlines: list.map(({ id, due, title, course, url }) => ({ id, due, title, course, url })) } });
  if (!rows.length) return message(t('deadlines.empty.title'), t('deadlines.empty.text'), h('div', { class: 'links' }, h('a', { href: MH.site.page('/my/courses.php'), target: '_blank' }, icon('folder'), h('span', {}, t('home.courses')), icon('open'))));

  const checked = new Set(rows.filter((d) => d.due && d.kind !== 'late').map((d) => d.id));
  const go = button('', async () => {
    const picked = rows.filter((d) => checked.has(d.id) && d.due);
    const ics = MH.buildICS(picked.map((d) => ({ uid: `${MH.site.key(`dashboard-${d.id}`)}@moodle-hoarder`, summary: d.course ? `${d.title} (${d.course})` : d.title, start: new Date(d.due), url: d.url, description: d.course })), 'Moodle');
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
  const buttons = [start('transcripts', t('zoom.go.transcripts'), 'primary', 'text')];
  buttons.push(start('videos', t('zoom.go.videos'), '', 'video')); // video-only
  buttons.push(start('links', t('zoom.go.links'), '', 'url'));
  if (settings.localTranscriber) buttons.push(localButton(() => recs.filter((r) => checked.has(r.id) && !have.has(r.id)), { tabId: tab.id, frameId: data.frameId, pageUrl: data.pageUrl }));
  const notes = [t('zoom.hint')];
  notes.push(t('zoom.videos.note')); // video-only
  const topic = MH.dominant(recs.map((r) => r.topic));
  const cl = checklist({
    // The heading already names the course, so rows lead with what differs: the date.
    groups: [{ items: recs.map((r) => ({ key: r.id, ...(topic.share >= 0.7 && r.topic === topic.value && r.date ? { name: r.date, sub: r.duration } : { name: r.topic || '?', sub: [r.date, r.duration].filter(Boolean).join(' · ') }), icon: 'video', tags: have.has(r.id) ? [h('span', { class: 'tag ok' }, t('zoom.have'))] : [] })) }],
    checked, placeholder: t('zoom.search'), picks: have.size ? [{ label: t('zoom.pick.missing'), test: (it) => !have.has(it.key) }] : [],
    onchange() { for (const b of buttons) b.disabled = !checked.size; const c = document.getElementById('zoomCount'); if (c) c.textContent = t('zoom.count', { k: checked.size, n: recs.length }); },
  });
  show([
    h('div', { class: 'head' }, h('h2', { dir: 'auto', title: topic.value }, topic.share >= 0.7 ? topic.value : t('zoom.title')),
      h('p', {}, h('span', { id: 'zoomCount' }, t('zoom.count', { k: checked.size, n: recs.length })), ' ', h('button', { class: 'btn small quiet', onclick: () => zoomView({ force: true }).catch(fail) }, t('zoom.rescan')))),
    data.partial ? h('p', { class: 'warn' }, h('span', {}, t('zoom.partial'))) : null,
    cl.tools, cl.list,
  ], [h('p', { class: 'hint' }, notes.join(' ')), h('div', { class: 'row' }, buttons)]);
  resync = cl.sync; pickAll = () => cl.all.click();
}

// Zoom's own transcript when there is one, otherwise the tool on this computer
// (bg/transcriber.js). What has no transcript is known only after asking Zoom.
function localButton(picked, from) {
  const b = button(t('tr.here'), async () => {
    const recs = picked();
    if (!recs.length) return MH.toast(t('tr.all.have'));
    let ask = t('tr.ask.file', { n: recs.length });
    ask = t('tr.ask.video', { n: recs.length }); // video-only
    if (!(await MH.ask(ask, { yes: t('tr.ask.yes') }))) return;
    b.disabled = true;
    afterStart(await send({ type: 'mh-zoom-start', mode: 'transcripts', local: true, ...from, recordings: recs }), b);
  }, 'local', 'spark');
  return b;
}
// The user is watching one recording: offer that one.
function singleRecording() {
  const topic = (tab.title || '').replace(/\s*[-–|]\s*Zoom.*$/i, '').trim() || 'Zoom';
  const rec = { id: `url|${new URL(tab.url).pathname.slice(0, 90)}`, topic, date: '', url: tab.url };
  const start = (mode, label, cls, ic) => { const b = button(label, async () => { b.disabled = true; afterStart(await send({ type: 'mh-zoom-start', mode, recordings: [rec] }), b); }, cls, ic); return b; };
  const buttons = [start('transcripts', t('zoom.go.transcripts'), 'primary', 'text')];
  buttons.push(start('videos', t('zoom.go.videos'), '', 'video')); // video-only
  if (settings.localTranscriber) buttons.push(localButton(() => [rec], {}));
  show(h('div', { class: 'empty' }, h('h2', { dir: 'auto' }, topic), h('p', {}, t('zoom.single'))), h('div', { class: 'row' }, buttons));
}

// ----- Right-click queue -----
async function drawQueue() {
  const list = (await chrome.storage.local.get('rightClickQueue')).rightClickQueue || [];
  $('queue').replaceChildren(...(!list.length ? [] : [h('div', { class: 'job' }, h('div', { class: 'top' }, icon('down'), h('span', { class: 'title' }, t('queue.count', { n: list.length })),
    button(t('queue.go'), async (e) => { e.currentTarget.disabled = true; const r = await send({ type: 'mh-queue-download' }); if (!r.ok) { MH.toast(MH.errText(r.error), { bad: true }); drawQueue(); } }, 'small'),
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
  // Everything that can be asked at once is: this is the time the user waits.
  let accepted;
  [[tab], settings, { mhDisclaimerAccepted: accepted }] = await Promise.all([chrome.tabs.query({ active: true, currentWindow: true }), getSettings(), chrome.storage.local.get('mhDisclaimerAccepted'), MH.site.ready]);
  const site = await moodleOf(tab?.url);
  if (site) { MH.site.use(site); await MH.campus.apply(settings, tab.url); } // before anything that takes time, so the colours do not change under the eyes
  $('origin').replaceChildren(h('bdi', { dir: 'ltr' }, site ? MH.site.label(site) : ''));
  const lang = site ? await inTab(() => document.documentElement.lang) : '';
  if (lang) chrome.storage.local.set({ mhLastLang: lang });
  await MH.boot(lang, site ? tab.url : '', settings);
  $('openStudy').append(icon('book'), t('study.title'));
  $('openStudy').onclick = () => MH.openStudy();
  $('openOptions').append(icon('gear'));
  $('openOptions').title = t('options.title');
  $('openOptions').setAttribute('aria-label', t('options.title'));
  $('openOptions').onclick = () => chrome.runtime.openOptionsPage();
  if (!accepted) await consent();
  rememberSearch();
  MH.mountJobs($('jobs'), (running) => { if (!running.includes('course')) resync?.(); });
  drawQueue();
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.rightClickQueue) drawQueue(); });
  // News belong to the dashboard, and to a popup that has nothing else to show.
  if (site ? /^\/my\b/.test(tab.url.slice(site.length)) : !/^https:\/\/[^/]*zoom\.us\//.test(tab?.url || '')) MH.mountNews($('news'), { site: MH.site.url, dash: !!site, cfg: pageCfg });
  await detect();
})().catch(fail);
