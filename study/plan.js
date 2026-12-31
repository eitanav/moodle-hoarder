// Tab "study plan": from exam dates, free hours and the material to a list for
// each day. The plan is made by rules (lib/planner.js) and kept in one note,
// 'plan|main', for all courses together: they share the same evenings.
(function (MH) {
  'use strict';
  const { h, icon, days: D, planner: P } = MH;
  const NOTE = 'plan|main';
  const WEEK = [120, 120, 120, 120, 120, 120, 0]; // minutes, Sunday first; Saturday off
  const PRACTICE = 120, BREAK = 10;
  let view = null, settings = {}, store = {};
  let plan = null;   // the data of the note
  let edit = null;   // what the form holds, while it is open
  let found = null;  // exams found in Moodle's calendar: null | 'busy' | [{ title, course, day }] | { error }
  let shown = '';

  const today = () => D.of(Date.now());
  const { dayText, format } = MH.tasksData; // study/tasks.js
  const span = (min) => (min < 60 ? t('plan.minutes', { n: min }) : min % 60 ? t('plan.hm', { h: Math.floor(min / 60), m: MH.pad2(min % 60) }) : t('plan.hours', { n: min / 60 }));
  const hours = (min) => span(Math.round(min / 5) * 5); // a sum is a guess anyway
  const again = (o = { reload: false }) => { shown = ''; return view.redraw(o); };

  // ----- What there is to study -----
  // "The lecture of 20.10" is enough where the name of the course says the rest.
  const dateOf = (r) => { const d = MH.parseDate(r.date); return d ? format(MH.isoDate(d), { day: 'numeric', month: 'numeric' }) : ''; };
  const recTitle = (r, c) => (dateOf(r) && c.recs.filter((x) => x.topic === r.topic).length > 1 ? (c.topics?.length > 1 ? `${r.topic}, ${dateOf(r)}` : t('plan.lecture', { date: dateOf(r) })) : [r.topic, r.date].filter(Boolean).join(' · '));
  function sourcesOf(c, known) {
    const docs = c.docs.filter((d) => /^(?:file|page|book)$/.test(d.kind) && d.pages?.length);
    return [
      // Slides mostly repeat the lecture, so with recordings they start unticked.
      ...c.recs.map((rec) => ({ id: `rec|${rec.id}`, title: recTitle(rec, c), minutes: P.minutesOf({ rec }, known), on: true, rec })),
      ...docs.map((doc) => ({ id: `doc|${doc.id}`, title: doc.name, minutes: P.minutesOf({ doc }, known), on: !c.recs.length, doc })),
    ];
  }
  const openTasks = () => MH.assignment.sorted(MH.tasksData.gather(view.courses, store, settings)).open.filter((r) => r.due);
  // The last day with time for it; what is due this morning still gets today.
  const until = (due) => { const d = D.lastDay(due); return d < today() ? today() : d; };
  function inputOf(p) {
    const units = [], courses = p.courses.map((c) => ({ key: c.key, name: c.name, exams: c.exams.filter(D.valid) }));
    for (const c of p.courses) {
      const own = view.courses.find((x) => x.key === c.key);
      if (!c.exams.some(D.valid)) continue;
      for (const x of own ? sourcesOf(own, c.known) : []) if (p.skip[x.id] !== undefined ? !p.skip[x.id] : x.on) units.push({ id: x.id, course: c.key, title: x.title, kind: 'learn', minutes: p.minutes[x.id] ?? x.minutes });
      for (const x of p.own.filter((k) => k.course === c.key)) units.push({ id: x.id, course: c.key, title: x.title, kind: 'learn', minutes: x.minutes });
      if (c.practice > 0) units.push({ id: `practice|${c.key}`, course: c.key, title: t('plan.practice'), kind: 'practice', minutes: c.practice });
    }
    for (const r of openTasks()) { const id = `task|${r.key}`; if (!p.skip[id]) units.push({ id, course: r.course.key, title: r.title, kind: 'task', minutes: p.minutes[id] ?? MH.assignment.minutesFor(r), until: until(r.due) }); }
    return { courses, units, week: p.week, off: p.off, extra: p.extra || {} };
  }
  const blank = () => ({ courses: [], week: [...WEEK], off: [], skip: {}, minutes: {}, own: [], start: '17:00', days: [], ticks: {} });

  // A course that was connected to another one since then goes on under its name.
  function settled(p) {
    const home = new Map();
    for (const c of p.courses) if (!view.courses.some((x) => x.key === c.key)) { const x = view.courses.find((k) => k.topics.some((n) => MH.library.courseKey(n) === c.key)); if (x) home.set(c.key, x); }
    if (!home.size) return p;
    const now = (key) => home.get(key)?.key || key, courses = [];
    for (const c of p.courses) {
      const key = now(c.key), same = courses.find((x) => x.key === key);
      if (same) Object.assign(same, { exams: [...new Set([...same.exams, ...c.exams])].sort(), practice: Math.max(same.practice, c.practice) }); else courses.push({ ...c, key, name: home.get(c.key)?.name || c.name });
    }
    return { ...p, courses, own: p.own.map((x) => ({ ...x, course: now(x.course) })), days: (p.days || []).map((d) => ({ ...d, exams: d.exams.map(now), sessions: d.sessions.map((x) => ({ ...x, course: now(x.course) })) })) };
  }
  const noteRow = (data) => ({ id: NOTE, ref: 'plan', kind: 'plan', course: '', courseName: '', title: t('tab.plan'), at: Date.now(), data });

  // change(plan) -> the plan to make days for. It works on what is stored now:
  // things may have been ticked in another window while the form was open.
  async function build(change) {
    await MH.deck.transact(['notes'], async (ask) => {
      const row = await ask('notes', 'get', NOTE), old = row && settled(row.data), from = { ...change(old || blank()), days: old?.days || [], ticks: old?.ticks || {}, left: old?.left || [] };
      const input = inputOf(from), now = today();
      const made = from.days.length ? P.again(input, from.days, from.ticks, now, from.left) : P.make({ ...input, today: now });
      const ids = new Set(made.days.flatMap((d) => d.sessions.map((s) => s.id)));
      plan = {
        ...from, days: made.days, level: made.level, depth: made.depth || 1, crunch: made.crunch || '', missing: made.missing, problems: made.problems,
        left: made.left.map((x) => ({ id: x.unit.id, title: x.unit.title, minutes: x.minutes })), names: Object.fromEntries(input.courses.map((c) => [c.key, c.name]).concat(openTasks().map((r) => [r.course.key, r.course.name]))),
        dues: Object.fromEntries(input.units.filter((u) => u.kind === 'task').map((u) => [u.id, u.until])),
        had: input.units.map((u) => u.id), ticks: Object.fromEntries(Object.entries(from.ticks).filter(([id]) => ids.has(id))), madeOn: now,
      };
      await ask('notes', 'put', noteRow(plan));
    });
  }
  // Ticks go into the stored plan one by one, not with the whole plan of this window.
  async function mark(ids, on) {
    let there = true;
    await MH.deck.transact(['notes'], async (ask) => {
      const row = await ask('notes', 'get', NOTE), all = new Set((row?.data.days || []).flatMap((d) => d.sessions.map((s) => s.id)));
      there = ids.every((id) => all.has(id));
      if (!row) return;
      const ticks = { ...row.data.ticks };
      for (const id of ids) if (on && all.has(id)) ticks[id] = Date.now(); else delete ticks[id];
      plan.ticks = ticks;
      await ask('notes', 'put', { ...row, at: Date.now(), data: { ...row.data, ticks } });
    });
    if (!there) again({ reload: true }); // the plan was made again in another window: show that one
  }

  // ----- The form -----
  const row = (label, ...body) => h('div', { class: 'pl-field' }, h('h2', {}, label), body);
  function courseForm(c) {
    const own = view.courses.find((x) => x.key === c.key), list = own ? sourcesOf(own, c.known) : [];
    const isOn = (x) => (edit.skip[x.id] !== undefined ? !edit.skip[x.id] : x.on);
    const minutesBox = (id, value) => h('span', { class: 'pl-min' }, h('input', { class: 'field num', type: 'number', min: 5, max: 1800, step: 5, value: String(value), 'aria-label': t('plan.minutes.label'), onchange: (e) => { edit.minutes[id] = Math.min(1800, Math.max(5, Math.round(+e.target.value) || value)); drawSum(); } }), t('plan.min'));
    const extras = edit.own.filter((x) => x.course === c.key);
    const more = () => { if (!add.value.trim()) return add.focus(); edit.own.push({ id: `own|${MH.randomId()}`, course: c.key, title: add.value.trim(), minutes: 60 }); drawForm(); };
    const add = h('input', { class: 'field', placeholder: t('plan.own.add'), 'aria-label': t('plan.own.add'), onkeydown: (e) => { if (e.key === 'Enter') more(); } });
    return h('section', { class: 'pl-course', data: { course: c.key } }, h('div', { class: 'pl-top' }, h('strong', { dir: 'auto' }, c.name),
      h('div', { class: 'pl-dates' }, c.exams.map((day, i) => h('input', { class: 'field num', type: 'date', value: day, 'aria-label': t('plan.exam.date', { name: c.name }), onchange: (e) => { c.exams[i] = e.target.value; drawForm(); } })),
        h('button', { class: 'btn small quiet', onclick: () => { c.exams.push(''); drawForm(); } }, icon('plus'), t('plan.exam.more'))),
      h('button', { class: 'btn icon', title: t('plan.course.remove'), 'aria-label': t('plan.course.remove'), onclick: () => { edit.courses = edit.courses.filter((x) => x !== c); drawForm(); } }, icon('x'))),
    c.exams.filter(D.valid).length > 0 && c.exams.filter(D.valid).every((d) => d < today()) && h('p', { class: 'pl-bad' }, t('plan.exam.past')),
    !c.exams.some(D.valid) && h('p', { class: 'mut pl-small' }, t('plan.exam.none')),
    h('details', { class: 'pl-cover', open: !!c.open, ontoggle: (e) => { c.open = e.target.open; } }, h('summary', {}, t('plan.cover'), h('span', { class: 'mut pl-count' }, coverText(c, list, extras, isOn))),
      list.length > 0 && h('div', { class: 'seg pl-seg', role: 'group' }, [false, true].map((k) => h('button', { 'aria-pressed': String(!!c.known === k), onclick: () => { c.known = k; drawForm(); } }, t(k ? 'plan.known' : 'plan.new')))),
      list.length > 0 && own.recs.length > 0 && list.some((x) => x.doc) && h('p', { class: 'mut pl-small' }, t('plan.docs.off')),
      h('ul', { class: 'pl-items' }, list.map((x) => h('li', {}, h('label', {}, h('input', { type: 'checkbox', checked: isOn(x), onchange: (e) => { edit.skip[x.id] = !e.target.checked; drawSum(); } }), h('span', { dir: 'auto' }, x.title)), minutesBox(x.id, edit.minutes[x.id] ?? x.minutes))),
        extras.map((x) => h('li', {}, h('span', { class: 'pl-own', dir: 'auto' }, x.title), h('span', { class: 'pl-min' }, h('input', { class: 'field num', type: 'number', min: 5, step: 5, value: String(x.minutes), 'aria-label': t('plan.minutes.label'), onchange: (e) => { x.minutes = Math.max(5, +e.target.value || 60); drawSum(); } }), t('plan.min')), h('button', { class: 'btn icon', title: t('plan.own.remove'), 'aria-label': t('plan.own.remove'), onclick: () => { edit.own = edit.own.filter((k) => k !== x); drawForm(); } }, icon('x')))),
        h('li', {}, h('label', {}, h('input', { type: 'checkbox', checked: c.practice > 0, onchange: (e) => { c.practice = e.target.checked ? PRACTICE : 0; drawForm(); } }), h('span', {}, t('plan.practice'))), c.practice > 0 && h('span', { class: 'pl-min' }, h('input', { class: 'field num', type: 'number', min: 15, step: 15, value: String(c.practice), 'aria-label': t('plan.minutes.label'), onchange: (e) => { c.practice = Math.max(15, +e.target.value || PRACTICE); drawSum(); } }), t('plan.min')))),
      h('div', { class: 'pl-line' }, add, h('button', { class: 'btn', onclick: more }, icon('plus'), t('plan.off.go')))));
  }
  function coverText(c, list, extras, isOn) {
    const on = list.filter(isOn), min = on.reduce((n, x) => n + (edit.minutes[x.id] ?? x.minutes), 0) + extras.reduce((n, x) => n + x.minutes, 0) + (c.practice || 0);
    return t('plan.cover.count', { n: on.length + extras.length, time: hours(min) });
  }
  // Work against time, while the form is being filled in.
  function sumOf() {
    const input = inputOf(edit), now = today(), dates = input.courses.map((c) => c.exams.sort().find((d) => d > now)).filter(Boolean), last = [...dates, ...input.units.filter((u) => u.kind === 'task').map((u) => u.until)].sort().at(-1);
    let free = 0;
    for (let d = now; last && d < last; d = D.add(d, 1)) if (!edit.off.includes(d)) free += edit.extra?.[d] ?? (edit.week[D.weekday(d)] || 0);
    const need = input.units.filter((u) => u.kind === 'task' || input.courses.find((c) => c.key === u.course)?.exams.some((d) => d > now)).reduce((n, u) => n + u.minutes, 0);
    return { need, free, ready: input.units.length > 0 && !!last };
  }
  function drawSum() {
    const { need, free, ready } = sumOf(), box = document.getElementById('pl-sum'), go = document.getElementById('pl-go');
    if (!box) return;
    box.textContent = !ready ? t('plan.sum.none') : t(need > free ? 'plan.sum.over' : need * 1.25 > free ? 'plan.sum.close' : 'plan.sum.ok', { need: hours(need), free: hours(free) });
    box.className = ready && need > free ? 'pl-bad' : 'mut';
    go.disabled = !ready;
    for (const el of document.querySelectorAll('.pl-course')) {
      const c = edit.courses.find((x) => x.key === el.dataset.course), own = view.courses.find((x) => x.key === c.key), list = own ? sourcesOf(own, c.known) : [];
      el.querySelector('.pl-count').textContent = coverText(c, list, edit.own.filter((x) => x.course === c.key), (x) => (edit.skip[x.id] !== undefined ? !edit.skip[x.id] : x.on));
    }
  }
  function addCourse(key, name, day = '') {
    const c = edit.courses.find((x) => x.key === key);
    if (c) { if (day && !c.exams.includes(day)) c.exams = [...c.exams.filter(Boolean), day].sort(); } else edit.courses.push({ key, name, exams: [day], practice: PRACTICE, known: false });
  }
  // Exams in Moodle's calendar for the coming months, and tests with a date.
  async function search() {
    found = 'busy'; drawForm();
    try {
      const key = await MH.tasksData.sessionKey(settings), now = today(), out = new Map(), EXAM = /מבחן|בחינה|בוחן|מועד\s*[אבג]|\bexam|midterm|\bfinal\b|\btest\b|\bquiz\b/i;
      for (let i = 0; i < 5; i++) {
        const [y, m] = now.split('-').map(Number), month = new Date(Date.UTC(y, m - 1 + i, 1));
        const { weeks = [] } = await MH.tasksData.service(key, 'core_calendar_get_calendar_monthly_view', { year: month.getUTCFullYear(), month: month.getUTCMonth() + 1, courseid: 1, categoryid: 0, includenavigation: false, mini: true, day: 1 });
        for (const e of weeks.flatMap((w) => w.days.flatMap((d) => d.events || []))) {
          const title = MH.squash(e.activityname || e.name), day = D.of(e.timestart * 1000);
          if (day >= now && e.modulename !== 'assign' && EXAM.test(title)) out.set(`${title}|${day}`, { title, day, course: MH.squash(e.course?.fullnamedisplay || e.course?.fullname), courseId: MH.assignment.scoped(settings.moodleUrl, String(e.course?.id || '')) });
        }
      }
      found = [...out.values()].sort((a, b) => a.day.localeCompare(b.day));
    } catch (e) { found = { error: MH.tasksData.codeOf(e) }; }
    if (view.current() && edit) drawForm();
  }
  function foundView() {
    if (found === 'busy') return h('p', { class: 'mut', role: 'status' }, t('plan.find.busy'));
    if (found?.error) return h('p', { class: 'pl-bad', role: 'alert' }, found.error === 'auth' ? t('task.login') : MH.tasksData.why(found.error), found.error === 'auth' && [' ', h('a', { href: `${settings.moodleUrl}/my/`, target: '_blank' }, t('task.login.go'))]);
    if (!found) return null;
    if (!found.length) return h('p', { class: 'mut' }, t('plan.find.none'));
    return h('ul', { class: 'pl-found' }, found.map((x) => {
      const own = view.courses.find((c) => c.courseId && c.courseId === x.courseId) || (x.course && view.courses.find((c) => c.key === MH.library.courseKey(x.course))), key = own?.key || MH.library.courseKey(x.course || x.title), name = own?.name || x.course || x.title;
      const has = edit.courses.some((c) => c.key === key && c.exams.includes(x.day));
      return h('li', {}, h('span', { dir: 'auto' }, x.title), h('span', { class: 'mut', dir: 'auto' }, x.course), h('span', {}, dayText(x.day)), h('button', { class: 'btn small', disabled: has, onclick: () => { addCourse(key, name, x.day); drawForm(); } }, t(has ? 'plan.find.has' : 'plan.find.add')));
    }));
  }
  function drawForm() {
    const old = document.activeElement?.closest?.('.pl-course')?.dataset.course, y = scrollY;
    const free = view.courses.filter((c) => (c.recs.length || c.docs.length) && !edit.courses.some((x) => x.key === c.key));
    const pick = h('select', { class: 'field', id: 'pl-add', 'aria-label': t('plan.course.add'), onchange: () => { const c = view.courses.find((x) => x.key === pick.value); if (pick.value === '+') { const name = prompt(t('plan.course.name'))?.trim(); if (name) addCourse(MH.library.courseKey(name), name); } else if (c) addCourse(c.key, c.name); drawForm(); } },
      h('option', { value: '' }, t('plan.course.add')), free.map((c) => h('option', { value: c.key }, c.name)), h('option', { value: '+' }, t('plan.course.other')));
    const tasks = openTasks(), off = h('input', { class: 'field num', type: 'date', id: 'pl-off', min: today(), 'aria-label': t('plan.off.add') });
    const dayNames = Array.from({ length: 7 }, (_, i) => format(D.add('2027-01-03', i), { weekday: 'long' }));
    view.side.replaceChildren();
    view.main.replaceChildren(...[
      MH.study.heading(t(plan ? 'plan.edit' : 'plan.title'), t('plan.about')),
      row(t('plan.step.exams'), edit.courses.map(courseForm), h('div', { class: 'pl-line' }, pick, h('button', { class: 'btn', disabled: found === 'busy', onclick: search }, icon('calendar'), t('plan.find'))), foundView()),
      tasks.length > 0 && row(t('plan.step.tasks'), h('ul', { class: 'pl-items' }, tasks.map((r) => { const id = `task|${r.key}`; return h('li', {}, h('label', {}, h('input', { type: 'checkbox', checked: !edit.skip[id], onchange: (e) => { edit.skip[id] = !e.target.checked; drawSum(); } }), h('span', {}, h('span', { dir: 'auto' }, r.title), ' ', h('span', { class: 'mut pl-small' }, dayText(until(r.due))))), h('span', { class: 'pl-min' }, h('input', { class: 'field num', type: 'number', min: 15, step: 15, value: String(edit.minutes[id] ?? MH.assignment.minutesFor(r)), 'aria-label': t('plan.minutes.label'), onchange: (e) => { edit.minutes[id] = Math.max(15, +e.target.value || 60); drawSum(); } }), t('plan.min'))); }))),
      row(t('plan.step.hours'), h('p', { class: 'mut pl-small' }, t('plan.hours.hint')), h('div', { class: 'pl-week' }, dayNames.map((name, i) => h('label', {}, h('span', {}, name), h('input', { class: 'field num', type: 'number', min: 0, max: 14, step: 0.5, value: String(edit.week[i] / 60), data: { day: String(i) }, oninput: (e) => { edit.week[i] = Math.round(Math.min(14, Math.max(0, +e.target.value || 0)) * 60); drawSum(); } })))),
        h('div', { class: 'pl-line' }, h('label', { class: 'pl-inline' }, t('plan.start'), h('input', { class: 'field num', type: 'time', id: 'pl-start', value: edit.start, onchange: (e) => { edit.start = e.target.value || '17:00'; } }))),
        h('div', { class: 'pl-line' }, h('span', {}, t('plan.off')), off, h('button', { class: 'btn', onclick: () => { if (D.valid(off.value) && !edit.off.includes(off.value)) { edit.off = [...edit.off, off.value].sort(); drawForm(); } } }, t('plan.off.go'))),
        edit.off.filter((d) => d >= today()).length > 0 && h('div', { class: 'chips' }, edit.off.filter((d) => d >= today()).map((d) => h('button', { class: 'chip', title: t('plan.off.remove'), onclick: () => { edit.off = edit.off.filter((x) => x !== d); drawForm(); } }, dayText(d), ' ', icon('x'))))),
      h('div', { class: 'pl-go' }, h('button', { class: 'btn primary', id: 'pl-go', onclick: async () => { const next = { ...edit, courses: edit.courses.map(({ open, ...c }) => ({ ...c, exams: c.exams.filter(D.valid).sort() })).filter((c) => c.exams.length) }; await build(() => next); edit = null; found = null; scrollTo(0, 0); again(); } }, t(plan ? 'plan.go.again' : 'plan.go')), plan && h('button', { class: 'btn', onclick: () => { edit = null; found = null; again(); } }, t('plan.cancel')), h('p', { class: 'mut', id: 'pl-sum', role: 'status' })),
    ].filter(Boolean));
    if (old) document.querySelector(`.pl-course[data-course="${CSS.escape(old)}"] .pl-dates input:last-of-type`)?.focus({ preventScroll: true });
    scrollTo(0, y);
    drawSum();
  }
  function openForm() {
    edit = structuredClone(plan || blank());
    if (!plan) {
      const c = view.course || view.courses.filter((x) => x.recs.length || x.docs.length);
      for (const x of [c].flat().slice(0, 8)) addCourse(x.key, x.name);
    }
    again();
  }

  // ----- The plan -----
  const nameOf = (key) => plan.names?.[key] || view.courses.find((c) => c.key === key)?.name || '';
  const typeText = (s) => t({ learn: 'plan.type.learn', review: 'plan.type.review', task: 'plan.type.task', practice: 'plan.type.practice', final: 'plan.type.final' }[s.type]);
  // Where to go for it.
  function linkOf(s) {
    const c = view.courses.find((x) => x.key === s.course), q = (o) => new URLSearchParams(o);
    if (s.type === 'task') return `#tasks?${q({ ...(s.course ? { course: s.course } : {}), task: s.unit.slice(5) })}`;
    if (!c) return '';
    if (s.type === 'review') return c.cards.length ? `#cards?${q({ course: c.key })}` : `#summary?${q({ course: c.key })}`;
    if (s.type === 'final') return `#summary?${q({ course: c.key, item: 'sheet' })}`;
    if (s.type === 'learn' && /^(?:rec|doc)\|/.test(s.unit)) return c.notes.some((n) => n.kind === 'summary' && n.ref === s.unit) || s.unit.startsWith('doc|') ? `#summary?${q({ course: c.key, item: s.unit })}` : `#exam?${q({ course: c.key, rec: s.unit.slice(4) })}`;
    return '';
  }
  function titleOf(s) {
    if (s.type === 'review') return s.titles.join(', ');
    if (s.type === 'final') return t('plan.final');
    return s.title;
  }
  function sessionView(s, d) {
    const box = h('input', { type: 'checkbox', checked: !!plan.ticks[s.id], 'aria-label': `${typeText(s)}: ${titleOf(s)}`, onchange: async () => { li.classList.toggle('done', box.checked); await mark([s.id], box.checked); drawProgress(); } });
    const to = linkOf(s), title = titleOf(s);
    const li = h('li', { class: `pl-s ${s.type} ${plan.ticks[s.id] ? 'done' : ''}`, data: { id: s.id } }, box, h('div', {}, h('span', { class: 'pl-type' }, typeText(s)), ' ', to ? h('a', { href: to, dir: 'auto' }, title) : h('span', { dir: 'auto' }, title), s.of ? h('span', { class: 'mut pl-small' }, ` ${t('plan.part', { n: s.part, of: s.of })}`) : '', !title.includes(nameOf(s.course)) && h('span', { class: 'mut pl-from', dir: 'auto' }, nameOf(s.course))), h('span', { class: 'mut num pl-time' }, span(s.minutes)));
    return li;
  }
  const only = (d) => (view.course ? d.sessions.filter((s) => s.course === view.course.key) : d.sessions);
  function marks(d) {
    const exams = d.exams.filter((k) => !view.course || k === view.course.key), due = d.due.map((id) => openTasks().find((r) => `task|${r.key}` === id)).filter((r) => r && (!view.course || r.course.key === view.course.key));
    return [...exams.map((k) => h('p', { class: 'pl-exam' }, icon('star'), t('plan.exam.on', { name: nameOf(k) }))), ...due.map((r) => h('p', { class: 'pl-due' }, icon('assign'), h('span', {}, t('plan.due.on', { name: r.title }))))];
  }
  // "Only an hour today": the hours of one day, and the rest moves around it.
  function hoursButton(d) {
    if (d.exams.length) return null;
    const b = h('button', { class: 'btn icon pl-hours', title: t('plan.day.hours'), 'aria-label': `${t('plan.day.hours')}, ${dayText(d.day)}`, onclick: () => {
      const now = plan.off.includes(d.day) ? 0 : plan.extra?.[d.day] ?? plan.week[D.weekday(d.day)];
      const input = h('input', { class: 'field num', type: 'number', min: 0, max: 14, step: 0.5, value: String(now / 60), 'aria-label': t('plan.day.hours'), onkeydown: (e) => { if (e.key === 'Enter') put(); } });
      const put = async () => {
        await build((p) => ({ ...p, off: p.off.filter((x) => x !== d.day), extra: { ...p.extra, [d.day]: Math.round(Math.min(14, Math.max(0, +input.value || 0)) * 60) } }));
        again();
      };
      b.replaceWith(h('span', { class: 'pl-min' }, input, t('plan.hours.unit'), h('button', { class: 'btn small', onclick: put }, t('plan.day.hours.go'))));
      input.select();
    } }, icon('edit'));
    return b;
  }
  function dayView(d) {
    const list = only(d), sum = list.reduce((n, s) => n + s.minutes, 0), what = marks(d);
    const quiet = !list.length && !what.length;
    return h('section', { class: `pl-day ${quiet ? 'quiet' : ''}`, data: { day: d.day } }, h('div', { class: 'pl-dh' }, h('h3', {}, dayText(d.day)), d.day > today() && hoursButton(d), quiet ? h('span', { class: 'mut' }, t({ off: 'plan.day.off', buffer: 'plan.day.buffer' }[d.kind] || 'plan.day.free')) : sum > 0 && h('span', { class: 'mut num' }, span(sum))), what, list.length > 0 && h('ul', {}, list.map((s) => sessionView(s, d))));
  }
  function drawProgress() {
    const el = document.getElementById('pl-progress');
    if (!el) return;
    const all = plan.days.flatMap(only), of = all.reduce((n, s) => n + s.minutes, 0), done = all.filter((s) => plan.ticks[s.id]).reduce((n, s) => n + s.minutes, 0);
    el.replaceChildren(h('span', { class: 'bar' }, h('i', { style: `width:${of ? Math.round(done / of * 100) : 0}%` })), h('span', { class: 'mut' }, t('plan.progress', { done: hours(done), of: hours(of) })));
  }
  const examsAhead = () => plan.courses.flatMap((c) => c.exams.filter((d) => d >= today()).map((day) => ({ ...c, day }))).filter((c) => !view.course || c.key === view.course.key).sort((a, b) => a.day.localeCompare(b.day));

  function notices() {
    const out = [], lost = P.missed(plan.days, plan.ticks, today()), units = new Map(inputOf(plan).units.map((u) => [u.id, u])), ids = new Set(units.keys()), fresh = [...ids].filter((id) => !(plan.had || []).includes(id));
    const redo = (key) => h('button', { class: 'btn small', onclick: async (e) => { e.currentTarget.disabled = true; await build((p) => p); again(); } }, icon('refresh'), t(key));
    if (lost.length) out.push(h('div', { class: 'warn pl-note', id: 'pl-missed' }, icon('warn'), h('p', {}, t('plan.missed', { n: lost.length, time: hours(lost.reduce((n, s) => n + s.minutes, 0)) })), h('div', { class: 'acts' }, redo('plan.redo'), h('button', { class: 'btn small quiet', onclick: async () => { await mark(lost.map((s) => s.id), true); again(); } }, t('plan.missed.done')))));
    else if (fresh.length) out.push(h('div', { class: 'warn pl-note', id: 'pl-fresh' }, icon('info'), h('p', {}, t('plan.fresh', { n: fresh.length })), redo('plan.redo.add')));
    else {
      // Handed in, removed, or with another date since the plan was made.
      const ahead = new Set(plan.days.filter((d) => d.day >= today()).flatMap((d) => d.sessions).filter((s) => s.type === 'task' && !plan.ticks[s.id]).map((s) => s.unit)), other = [...ahead].filter((id) => units.get(id)?.until !== plan.dues?.[id]);
      if (plan.dues && other.length) out.push(h('div', { class: 'warn pl-note', id: 'pl-changed' }, icon('info'), h('p', {}, t('plan.changed', { n: other.length })), redo('plan.redo.change')));
    }
    const code = (k) => plan.problems?.some((x) => x.code === k);
    if (code('no-time')) out.push(h('div', { class: 'warn pl-note' }, icon('warn'), h('p', {}, t('plan.notime'))));
    else if (plan.missing > 0) out.push(h('div', { class: 'warn bad pl-note' }, icon('warn'), h('div', {}, h('p', {}, t('plan.left', { time: hours(plan.missing) })), h('ul', { class: 'pl-left' }, plan.left.slice(0, 12).map((x) => h('li', {}, h('bdi', {}, x.title), ` (${span(x.minutes)})`)), plan.left.length > 12 && h('li', { class: 'mut' }, t('plan.left.more', { n: plan.left.length - 12 }))), h('p', {}, t('plan.left.what')))));
    if (!code('no-time') && plan.depth < 1) out.push(h('div', { class: 'warn pl-note', id: 'pl-short' }, icon('warn'), h('p', {}, t('plan.short', { n: Math.round(plan.depth * 100), date: dayText(plan.crunch || plan.days.at(-1).day) }))));
    else if (!code('no-time') && !plan.missing && (plan.level === 'tight' || plan.level === 'full')) out.push(h('div', { class: 'warn pl-note' }, icon('warn'), h('p', {}, t('plan.tight'))));
    return out;
  }
  function drawPlan() {
    const now = today(), lost = P.missed(plan.days, plan.ticks, now).length;
    const sign = JSON.stringify([plan, now, view.course?.key, MH_LANG, view.courses.map((c) => [c.key, c.recs.length, c.docs.length, c.notes.length, c.cards.length]), openTasks().map((r) => [r.key, r.due])]);
    if (shown === sign && view.main.firstChild) return;
    shown = sign;
    const past = plan.days.filter((d) => d.day < now && only(d).length), first = plan.days.find((d) => d.day === now), ahead = plan.days.filter((d) => d.day > now), exams = examsAhead();
    const weeks = [];
    for (const d of ahead) { const start = D.add(d.day, -D.weekday(d.day)); if (weeks.at(-1)?.start !== start) weeks.push({ start, days: [] }); weeks.at(-1).days.push(d); }
    view.side.replaceChildren(exams.length ? h('div', { class: 'pl-side' }, exams.map((c) => { const n = D.diff(now, c.day); return h('p', {}, h('b', { class: 'num' }, n === 0 ? t('task.left.today') : n === 1 ? t('task.left.tomorrow') : t('task.left.days', { n })), h('span', { class: 'mut', dir: 'auto' }, c.name)); })) : '');
    const todays = first ? only(first) : [];
    view.main.replaceChildren(...[
      MH.study.heading(t('plan.title'), null, h('button', { class: 'btn', onclick: openForm }, icon('edit'), t('plan.edit')), h('button', { class: 'btn', onclick: exportIcs, disabled: !ahead.length && !todays.length }, icon('calendar'), t('plan.ics')), h('button', { class: 'btn', onclick: () => print() }, icon('page'), t('plan.print'))),
      h('div', { class: 'pl-progress', id: 'pl-progress' }), ...notices(),
      view.course && h('p', { class: 'mut pl-small' }, t('plan.only', { name: view.course.name }), ' ', h('a', { href: '#plan' }, t('plan.only.all'))),
      h('section', { class: 'pl-today' }, h('div', { class: 'pl-dh' }, h('h2', {}, t('plan.today')), h('span', { class: 'mut' }, dayText(now)), first && hoursButton(first), todays.length > 0 && h('span', { class: 'mut num' }, span(todays.reduce((n, s) => n + s.minutes, 0)))), first && marks(first),
        todays.length ? h('ul', {}, todays.map((s) => sessionView(s, first))) : h('p', { class: 'mut' }, t(!first ? (exams.length ? 'plan.today.none' : 'plan.today.over') : { off: 'plan.today.off', buffer: 'plan.today.buffer', exam: 'plan.today.exam' }[first.kind] || 'plan.today.none'))),
      ...weeks.map((w, i) => h('section', { class: 'pl-weekbox' }, h('h2', {}, i === 0 && w.start <= now ? t('plan.week.this') : t('plan.week', { date: format(w.days[0].day, { day: 'numeric', month: 'numeric' }) })), w.days.map(dayView))),
      past.length > 0 && h('details', { class: 'pl-past', open: false }, h('summary', {}, t('plan.past', { n: past.length })), past.map(dayView)),
      !ahead.length && !todays.length && h('p', {}, h('button', { class: 'btn', onclick: startOver }, t('plan.over.new'))),
      plan.days.some((d) => d.sessions.some((s) => s.type === 'review')) && h('p', { class: 'mut pl-small pl-how' }, t('plan.how')),
    ].filter(Boolean));
    drawProgress();
  }
  async function startOver() {
    await MH.idb.del('notes', NOTE);
    plan = null;
    openForm();
  }

  // ----- To a calendar -----
  // Sessions follow each other from the hour the user starts, with short breaks.
  function events() {
    const out = [], [hh, mm] = (plan.start || '17:00').split(':').map(Number);
    for (const d of plan.days) {
      if (d.day < today()) continue;
      const list = d.sessions.filter((s) => !plan.ticks[s.id]), total = list.reduce((n, s) => n + s.minutes + BREAK, -BREAK);
      // A long day starts earlier rather than going on after midnight.
      let at = Math.max(7 * 60, Math.min(hh * 60 + mm, 23 * 60 - total));
      const [y, m, day] = d.day.split('-').map(Number), when = (min) => new Date(y, m - 1, day, Math.floor(min / 60), min % 60);
      for (const s of list) { out.push({ uid: `plan-${s.id.replace(/[^\w-]+/g, '-')}-${hash(s.id)}@moodle-hoarder`, summary: MH.stripBidi(`${typeText(s)}: ${titleOf(s)}`).slice(0, 200), description: nameOf(s.course), start: when(at), end: when(Math.min(at + s.minutes, 24 * 60 - 1)) }); at += s.minutes + BREAK; }
    }
    return out;
  }
  const hash = (x) => [...x].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36);
  // MH.buildICS is for deadlines: half an hour each, and a reminder the day
  // before. A study session has its own length and needs no reminder.
  function icsOf(list) {
    const stamp = (d) => `${d.getFullYear()}${MH.pad2(d.getMonth() + 1)}${MH.pad2(d.getDate())}T${MH.pad2(d.getHours())}${MH.pad2(d.getMinutes())}00`;
    let i = 0;
    return MH.buildICS(list, t('tab.plan')).replace(/DTEND:\S+/g, () => `DTEND:${stamp(list[i++].end)}`).replace(/BEGIN:VALARM[\s\S]*?END:VALARM\r\n/g, '');
  }
  function exportIcs() { MH.study.save(`study-plan_${today()}.ics`, icsOf(events()), 'text/calendar'); }

  // ----- Frame -----
  function drawEmpty() {
    const any = view.courses.some((c) => c.recs.length || c.docs.length);
    view.side.replaceChildren();
    view.main.replaceChildren(MH.study.heading(t('plan.title'), t('plan.about')), MH.study.empty(t('plan.empty.title'), h('p', { class: 'mut' }, t('plan.empty.text')), !any && h('p', { class: 'mut' }, t('plan.empty.nothing')), h('button', { class: 'btn primary', onclick: openForm }, icon('plan'), t('plan.empty.go'))));
  }
  async function draw(v) {
    view = v;
    const s = await getSettings(), [st, note] = await Promise.all([chrome.storage.local.get([MH.tasksData.LIST, MH.tasksData.LINKS, MH.tasksData.snap(s)]), MH.idb.get('notes', NOTE)]);
    if (!v.current()) return;
    settings = s; store = st; plan = note ? settled(note.data) : null;
    // personal:start
    // From the exams of the personal area: the name of one course and its date.
    if (D.valid(v.params.examDate) && v.params.examName) {
      const name = MH.squash(v.params.examName).slice(0, 200), key = MH.library.courseKey(name), like = v.courses.filter((c) => c.name.includes(name)), own = v.courses.find((c) => c.key === key) || (like.length === 1 ? like[0] : null);
      edit = edit || structuredClone(plan || blank());
      addCourse(own?.key || key, own?.name || name, v.params.examDate);
      history.replaceState(null, '', '#plan'); // once, not again on every redraw
      shown = '';
    }
    // personal:end
    if (edit) { if (!shown) { shown = 'form'; drawForm(); } return; } // do not close it under the user's hand
    if (plan) drawPlan(); else { shown = ''; drawEmpty(); }
  }
  (MH.studyTabs = MH.studyTabs || []).push({ id: 'plan', icon: 'plan', draw, leave() { shown = ''; edit = null; found = null; } });
})(self.MH = self.MH || {});
