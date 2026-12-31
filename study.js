// The study page: one place for everything made from the lectures. This file is
// the frame; each tab lives in study/*.js and registers itself:
//   MH.studyTabs.push({ id, icon, draw(view), leave?() })
// The address is #tab?course=<key>&..., so links and "back" work.
'use strict';
(function () {
  const { h, icon } = MH;
  const $ = (id) => document.getElementById(id);
  const ORDER = ['exam', 'ask', 'summary', 'cards', 'tasks', 'plan'];
  let courses = [], tab = null, turn = 0;

  function where() {
    const [id, query] = location.hash.slice(1).split('?');
    const params = Object.fromEntries(new URLSearchParams(query || ''));
    return { id: MH.studyTabs.some((x) => x.id === id) ? id : MH.studyTabs[0].id, params };
  }
  function go(id, params = {}) {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''));
    location.hash = id + (String(q) ? `?${q}` : '');
  }

  // Draws the current tab. `reload` reads the library again first.
  async function draw({ reload = true } = {}) {
    const mine = ++turn;
    if (reload || !courses.length) courses = await MH.library.courses();
    if (mine !== turn) return;
    const { id, params } = where();
    const next = MH.studyTabs.find((x) => x.id === id);
    if (tab && tab !== next) tab.leave?.();
    const moved = tab !== next;
    tab = next;
    const course = courses.find((c) => c.key === params.course) || null;
    document.title = `${t(`tab.${id}`)} - Moodle Hoarder`;
    $('tabs').replaceChildren(...MH.studyTabs.map((x) => h('a', { href: `#${x.id}${params.course ? `?course=${encodeURIComponent(params.course)}` : ''}`, 'aria-current': x.id === id ? 'page' : null }, icon(x.icon), h('span', {}, t(`tab.${x.id}`)))));
    $('course').replaceChildren(h('option', { value: '' }, t('study.course.all')), ...courses.map((c) => h('option', { value: c.key, selected: c === course }, c.name)));
    $('course').closest('.pick').hidden = !courses.length;
    drawBelongs(course);
    if (moved) { $('main').replaceChildren(); $('side').replaceChildren(); scrollTo(0, 0); }
    // `current()` turns false when the user has moved on, so that a slow tab
    // does not draw over the next one.
    await tab.draw({ main: $('main'), side: $('side'), courses, course, params, go, redraw: (o) => draw(o), current: () => mine === turn });
  }

  // Recordings know only their Zoom topic. Where the name does not settle which
  // course they are from, the user does.
  let belongsOf = '';
  function drawBelongs(c) {
    const box = $('belongs'), others = courses.filter((x) => x !== c && (x.courseId || x.recs.length)), sign = c ? `${c.key}|${c.topics.join('|')}|${c.maybe}|${others.length}` : '';
    if (sign === belongsOf && box.firstChild) return; // do not close it under the user's hand
    belongsOf = sign;
    if (!c?.recs.length || (!others.length && c.topics.length < 2 && !c.courseId)) return box.replaceChildren();
    const move = async (topics, key) => {
      for (const x of topics) await MH.library.link(x, key);
      courses = await MH.library.courses();
      const { id, params } = where();
      if (key && key !== params.course) go(id, { ...params, course: key }); else await draw({ reload: false }); // go() draws by itself
    };
    const near = courses.find((x) => x.key === c.maybe);
    if (near) return box.replaceChildren(h('div', { class: 'belongs' }, h('p', {}, t('link.maybe', { name: near.name })), h('div', { class: 'acts' },
      h('button', { class: 'btn small', onclick: () => move(c.topics, near.key) }, t('link.yes')), h('button', { class: 'btn small quiet', onclick: () => move(c.topics, '') }, t('link.no')))));
    const pick = h('select', { class: 'field', 'aria-label': t('link.pick'), onchange: () => move(c.topics, pick.value) }, h('option', { value: '' }, t('link.pick')), others.map((x) => h('option', { value: x.key }, x.name)));
    box.replaceChildren(h('details', { class: 'belongs' }, h('summary', { class: 'mut' }, t('link.title')), others.length ? pick : null,
      c.courseId || c.topics.length > 1 ? h('ul', {}, c.topics.map((x) => h('li', {}, h('span', { dir: 'auto', title: x }, x), h('button', { class: 'btn icon', title: t('link.split'), 'aria-label': t('link.split'), onclick: () => move([x], '') }, icon('x'))))) : null));
  }

  function save(filename, text, type = 'text/plain') {
    const a = h('a', { href: URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type: `${type};charset=utf-8` })), download: filename });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  // Heading of a tab: title, one line of explanation, buttons.
  const heading = (title, text, ...actions) => h('div', { class: 'heading' }, h('div', {}, h('h1', { dir: 'auto' }, title), text && h('p', { class: 'mut' }, text)), actions.length ? h('div', { class: 'acts' }, actions) : null);
  const empty = (title, ...body) => h('div', { class: 'empty' }, h('h2', {}, title), body);
  Object.assign(MH, { study: { go, draw, save, heading, empty } });

  (async () => {
    await MH.boot();
    for (const [id, name] of [['toOptions', 'gear'], ['toPersonal', 'user']]) $(id)?.prepend(icon(name));
    MH.studyTabs.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
    $('course').onchange = (e) => { const { id, params } = where(); go(id, { ...params, course: e.target.value }); };
    let busy = false;
    MH.mountJobs($('jobs'), (running) => { const was = busy; busy = running.includes('ai') || running.includes('transcripts') || running.includes('local'); if (was && !busy) draw(); });
    addEventListener('hashchange', () => draw({ reload: false }));
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !document.activeElement?.matches('input, textarea')) draw(); });
    await draw();
  })();
})();
