// Tab "timetable": the week, which courses are in it, the semester with its
// breaks and one-off changes, and the calendar file.
(function (MH) {
  'use strict';
  const { h, icon, me, days: D, timetable: T, tableReader: R, grades: G } = MH;
  let view = null, editing = '', picked = '', calendar = false, changing = false, typed = 0, dirty = false;

  const keyOf = (l) => `${l.year || ''}|${l.term || ''}`;
  function model(data) {
    const terms = me.read(data, 'terms'), keys = [...new Set(data.lessons.map(keyOf))].sort((a, b) => { const x = (k) => { const [year, term] = k.split('|'); return G.yearRank(year) * 10 + G.termRank(term); }; return x(b) - x(a); });
    const key = keys.includes(picked) ? picked : keys.includes(terms.current) ? terms.current : keys[0] || '|', [year, term] = key.split('|');
    const lessons = data.lessons.filter((l) => keyOf(l) === key).sort((a, b) => a.day - b.day || a.from.localeCompare(b.from));
    return { terms, keys, key, year, term, lessons, on: lessons.filter((l) => l.on !== false), plan: { start: '', end: '', breaks: [], moves: [], ...terms.map[key] } };
  }
  const savePlan = (m, fn) => me.change('meta', (_, data) => { const terms = me.metaOf(data, 'terms'); terms.current = m.key; terms.map[m.key] = { start: '', end: '', breaks: [], moves: [], ...terms.map[m.key] }; fn(terms.map[m.key], terms); });
  const setPlan = (m, fn) => savePlan(m, fn).then(() => view.redraw());
  const nameOf = (l) => l.name || l.code;

  // ----- The week -----
  // Lessons at the same hour share the width of their day.
  function lanes(list) {
    const out = new Map(); let group = [], end = '';
    const close = () => { const free = []; for (const l of group) { let i = free.findIndex((x) => x <= l.from); if (i < 0) i = free.push('') - 1; free[i] = l.to; out.set(l, { i }); } for (const l of group) out.get(l).of = free.length; group = []; };
    for (const l of [...list].sort((a, b) => a.from.localeCompare(b.from) || b.to.localeCompare(a.to))) { if (group.length && l.from >= end) { close(); end = ''; } group.push(l); if (l.to > end) end = l.to; }
    close();
    return out;
  }
  function week(m) {
    const first = Math.min(8 * 60, ...m.on.map((l) => T.minutes(l.from))), start = Math.floor(first / 60), end = Math.max(16, Math.ceil(Math.max(...m.on.map((l) => T.minutes(l.to))) / 60)), of = (end - start) * 60;
    const names = [...new Set(m.on.map((l) => l.code || nameOf(l)))], days = m.on.some((l) => l.day === 6) ? 7 : 6;
    return h('div', { class: 'me-week', style: `--hours:${end - start};--days:${days}`, role: 'group', 'aria-label': t('me.wk.title') },
      h('div', { class: 'me-hours', 'aria-hidden': 'true' }, Array.from({ length: end - start }, (_, i) => h('span', { class: 'num' }, `${MH.pad2(start + i)}:00`))),
      Array.from({ length: days }, (_, d) => {
        const list = m.on.filter((l) => l.day === d), at = lanes(list);
        return h('div', { class: 'me-day', data: { day: String(d) } }, h('h2', {}, me.weekday(d)), h('div', { class: 'me-slots' }, list.map((l) => {
          const { i, of: n } = at.get(l), top = (T.minutes(l.from) - start * 60) / of * 100, high = (T.minutes(l.to) - T.minutes(l.from)) / of * 100;
          return h('button', { type: 'button', class: 'me-lesson', style: `top:${top}%;height:${high}%;inset-inline-start:${i / n * 100}%;width:${100 / n}%`, data: { c: String(names.indexOf(l.code || nameOf(l)) % 6), k: `l-${l.id}` }, 'aria-label': `${me.weekday(d)}, ${l.from}–${l.to}, ${nameOf(l)}`, title: [nameOf(l), l.kind, l.place, l.lecturer].filter(Boolean).join('\n'), onclick: () => { editing = l.id; changing = false; view.paint(); } },
            h('b', { dir: 'auto' }, nameOf(l)), h('span', { class: 'num', dir: 'ltr' }, n > 1 ? l.from : `${l.from}–${l.to}`), l.place && h('span', { dir: 'auto' }, l.place));
        })));
      }));
  }
  function chooser(m) {
    const courses = new Map();
    for (const l of m.lessons) { const k = l.code || nameOf(l); courses.set(k, [...(courses.get(k) || []), l]); }
    return h('div', { class: 'chips', role: 'group', 'aria-label': t('me.wk.courses') }, [...courses].map(([k, list]) => { const on = list.some((l) => l.on !== false); return h('button', { type: 'button', class: 'chip', dir: 'auto', 'aria-pressed': String(on), data: { k: `c-${k}` }, onclick: () => { const ids = new Set(list.map((l) => l.id)); me.change('lessons', (rows) => { for (const l of rows) if (ids.has(l.id)) l.on = !on; }).then(() => view.redraw()); } }, nameOf(list[0])); }));
  }

  // ----- One lesson -----
  function lessonForm(m, l) {
    const close = () => { editing = ''; view.redraw(); }, day = Array.from({ length: 7 }, (_, i) => [String(i), me.weekday(i)]);
    const el = me.form({
      title: l ? nameOf(l) : t('me.wk.add'),
      fields: [
        { k: 'name', label: t('me.col.name'), value: l?.name, need: true, wide: true }, { k: 'day', label: t('me.col.day'), type: 'select', options: day, value: String(l?.day ?? 0) }, { k: 'from', label: t('me.col.time'), type: 'time', value: l?.from, need: true }, { k: 'to', label: t('me.col.end'), type: 'time', value: l?.to, need: true },
        { k: 'place', label: t('me.col.place'), value: l?.place }, { k: 'kind', label: t('me.col.kind'), value: l?.kind }, { k: 'lecturer', label: t('me.col.lecturer'), value: l?.lecturer }, { k: 'code', label: t('me.col.code'), value: l?.code },
        { k: 'year', label: t('me.col.year'), value: l ? l.year : m.year }, { k: 'term', label: t('me.col.term'), type: 'select', options: ['', 'א', 'ב', 'קיץ', 'שנתי'].map((v) => [v, me.termName(v) || t('me.term.pick')]), value: l ? l.term : m.term },
      ],
      cancel: close,
      remove: l && (async () => { if (!(await MH.ask(t('me.wk.delete', { name: nameOf(l) }), { yes: t('me.delete'), danger: true }))) return; await me.change('lessons', (rows, data) => { data.lessons = rows.filter((x) => x.id !== l.id); }); close(); }),
      save: async (v) => {
        if (v.to <= v.from) return t('me.form.hours');
        const y = R.term(v.year), next = { ...v, day: Number(v.day), year: y.year || v.year };
        await me.change('lessons', (rows) => { const old = l && rows.find((x) => x.id === l.id); if (old) Object.assign(old, next); else rows.push({ id: crypto.randomUUID(), group: '', on: true, at: Date.now(), ...next }); });
        picked = keyOf(next); close();
        return null;
      },
    });
    if (l && T.daysOf(l, m.plan).on.length) el.querySelector('.acts').append(me.button(t('me.wk.once'), () => { changing = true; view.paint(); }, 'quiet', 'calendar'));
    return el;
  }
  // Only one date: not this week, or at another time.
  function onceForm(m, l) {
    const close = () => { changing = false; editing = ''; view.redraw(); }, dates = T.daysOf(l, m.plan).on;
    return me.form({
      title: t('me.wk.once.of', { name: nameOf(l) }),
      fields: [
        { k: 'date', label: t('me.once.which'), type: 'select', options: dates.map((d) => [d, me.dayText(d)]), value: dates.find((d) => d >= me.today()) || dates[0] }, { k: 'what', label: t('me.once.what'), type: 'select', options: [['off', t('me.once.off')], ['move', t('me.once.move')]], value: 'off' },
        { k: 'to', label: t('me.once.to'), type: 'date', value: '', check: me.checkDate }, { k: 'from', label: t('me.col.time'), type: 'time', value: l.from }, { k: 'until', label: t('me.col.end'), type: 'time', value: l.to }, { k: 'place', label: t('me.col.place'), value: l.place },
      ],
      cancel: close,
      save: async (v) => {
        if (v.what === 'move' && v.until <= v.from) return t('me.form.hours');
        await setPlan(m, (plan) => { plan.moves = [...plan.moves.filter((x) => !(x.lesson === l.id && x.date === v.date)), v.what === 'off' ? { lesson: l.id, date: v.date, off: true } : { lesson: l.id, date: v.date, to: v.to || v.date, from: v.from, until: v.until, place: v.place }]; });
        close();
        return null;
      },
    });
  }

  // ----- The semester -----
  function semester(m) {
    const p = m.plan, bad = p.start && p.end && p.end < p.start, date = (k, label) => h('label', {}, h('span', {}, label), h('input', { class: 'field num', type: 'date', value: p[k], data: { k: `sem-${k}` }, 'aria-invalid': String(bad), onkeydown: () => { typed = Date.now(); }, onblur: () => { if (dirty) { dirty = false; view.redraw(); } }, onchange: (e) => {
      const v = e.target.value;
      if (v && !(D.valid(v) && v > '2000')) return; // the year is still being typed
      // Typed: drawing again would throw the cursor out of the field.
      if (Date.now() - typed < 1500) { dirty = true; savePlan(m, (x) => { x[k] = v; }); } else setPlan(m, (x) => { x[k] = v; });
    } }));
    const from = h('input', { class: 'field num', type: 'date', 'aria-label': t('me.br.from'), data: { k: 'br-from' } }), to = h('input', { class: 'field num', type: 'date', 'aria-label': t('me.br.to'), data: { k: 'br-to' } }), name = h('input', { class: 'field', placeholder: t('me.br.name'), 'aria-label': t('me.br.name'), data: { k: 'br-name' } });
    const add = (b) => setPlan(m, (x) => { if (!x.breaks.some((y) => y.from === b.from && y.to === b.to)) x.breaks = [...x.breaks, b].sort((a, c) => a.from.localeCompare(c.from)); });
    const feasts = T.holidays(p.start, p.end).filter((f) => !p.breaks.some((b) => b.from <= f.from && b.to >= f.to)), moves = p.moves.filter((x) => m.lessons.some((l) => l.id === x.lesson)).sort((a, b) => a.date.localeCompare(b.date)), range = (b) => (b.from === b.to ? me.dayText(b.from) : `${me.dayText(b.from)} – ${me.dayText(b.to)}`);
    const alarm = h('select', { class: 'field', data: { k: 'alarm' }, onchange: () => setPlan(m, (_, terms) => { terms.alarm = Number(alarm.value); }) }, [0, 10, 15, 30, 60].map((n) => h('option', { value: String(n), selected: n === m.terms.alarm }, n ? t('me.alarm.min', { n }) : t('me.alarm.none'))));
    return h('section', { class: 'card me-sembox' }, h('h2', {}, t('me.sem.title')), h('p', { class: 'mut' }, t('me.sem.text')),
      h('div', { class: 'me-fields' }, date('start', t('me.sem.start')), date('end', t('me.sem.end')), h('label', {}, h('span', {}, t('me.alarm.title')), alarm)), bad && h('p', { class: 'bad' }, t('me.sem.bad')),
      h('h3', {}, t('me.br.title')), p.breaks.length ? h('ul', { class: 'me-list' }, p.breaks.map((b) => h('li', {}, h('span', {}, range(b), b.name && [' · ', h('span', { dir: 'auto' }, b.name)]), me.iconButton(t('me.br.remove'), 'x', () => setPlan(m, (x) => { x.breaks = x.breaks.filter((y) => !(y.from === b.from && y.to === b.to)); }))))) : null,
      h('div', { class: 'me-line' }, from, to, name, me.button(t('me.br.add'), () => { if (!D.valid(from.value)) return from.focus(); return add({ from: from.value, to: D.valid(to.value) && to.value > from.value ? to.value : from.value, name: R.clean(name.value) }); }, '', 'plus')),
      feasts.length > 0 && h('details', { open: !p.breaks.length }, h('summary', {}, t('me.feast.title')), h('p', { class: 'mut' }, t('me.feast.text')), h('ul', { class: 'me-list' }, feasts.map((f) => h('li', {}, h('span', {}, t(`me.feast.${f.id}`), ' · ', range(f)), me.button(t('me.feast.add'), () => add({ from: f.from, to: f.to, name: t(`me.feast.${f.id}`) }), 'small'))))),
      moves.length > 0 && [h('h3', {}, t('me.once.title')), h('ul', { class: 'me-list' }, moves.map((x) => { const l = m.lessons.find((y) => y.id === x.lesson); return h('li', {}, h('span', {}, h('b', { dir: 'auto' }, nameOf(l)), ' · ', me.dayText(x.date), ' · ', x.off ? t('me.once.off') : [t('me.once.moved'), ' ', me.dayText(x.to), ' ', me.hours(x.from, x.until)]), me.iconButton(t('me.once.remove'), 'x', () => setPlan(m, (y) => { y.moves = y.moves.filter((z) => !(z.lesson === x.lesson && z.date === x.date)); }))); }))]);
  }

  MH.personalTabs.push({ id: 'week', icon: 'calendar', draw(v) {
    view = v;
    const m = model(v.data);
    if (v.params.add) { history.replaceState(null, '', '#week'); editing = '+'; }
    const l = m.lessons.find((x) => x.id === editing), add = editing === '+' && lessonForm(m, null);
    if (!v.data.lessons.length) return v.main.replaceChildren(me.heading(t('me.wk.title'), ''), add || me.empty(t('me.wk.empty'), t('me.wk.empty.text'), me.button(t('me.go.data'), () => v.go('data'), 'primary'), me.button(t('me.wk.add'), () => { editing = '+'; v.paint(); })));
    const events = T.lessonEvents(m.on, m.plan, m.terms.alarm), ready = m.plan.start && m.plan.end && m.plan.end >= m.plan.start, bump = T.clashes(m.on);
    // Only this semester's entries can be cancelled by its file.
    const prefix = 'lesson-', name = `${t('me.wk.title')}${m.key === '|' ? '' : ` ${me.termText(m)}`}`;
    const pick = m.keys.length > 1 && h('select', { class: 'field me-pick', 'aria-label': t('me.col.term'), data: { k: 'pick' }, onchange: () => { picked = pick.value; editing = ''; calendar = false; v.paint(); } }, m.keys.map((k) => { const [year, term] = k.split('|'); return h('option', { value: k, selected: k === m.key }, me.termText({ year, term })); }));
    v.main.replaceChildren(...[
      me.heading(t('me.wk.title'), m.key === '|' ? '' : me.termText(m), pick, me.button(t('me.wk.add'), () => { editing = '+'; v.paint(); }, '', 'plus'), me.button(t('me.cal.open'), () => { if (!ready) { MH.toast(t('me.sem.need'), { bad: true }); return document.querySelector('[data-k="sem-start"]')?.focus(); } calendar = true; return v.paint(); }, 'primary', 'calendar'), me.button(t('me.print'), () => print(), '', 'page')),
      calendar && ready && me.calendar({ data: v.data, prefix, events: [...events, ...others(v.data, m)], name: t('me.wk.title'), file: name, close: () => { calendar = false; }, redraw: () => v.redraw() }),
      bump.length > 0 && h('p', { class: 'warn' }, icon('warn'), h('span', {}, bump.slice(0, 4).map(([a, b], i) => [i ? '; ' : '', t('me.wk.clash', { a: nameOf(a), b: nameOf(b), day: me.weekday(a.day), time: a.from > b.from ? a.from : b.from })]))),
      add, l && (changing ? onceForm(m, l) : lessonForm(m, l)), chooser(m), m.on.length ? week(m) : h('p', { class: 'mut' }, t('me.wk.none')), semester(m),
    ].filter(Boolean));
    document.querySelector('.me-form')?.scrollIntoView({ block: 'nearest' });
    return null;
  } });
  // The other semesters stay in the file as they were planned: leaving them out
  // would read as "cancelled".
  function others(data, m) {
    const terms = me.read(data, 'terms');
    return [...new Set(data.lessons.map(keyOf))].filter((k) => k !== m.key && terms.map[k]).flatMap((k) => T.lessonEvents(data.lessons.filter((l) => keyOf(l) === k && l.on !== false), { breaks: [], moves: [], ...terms.map[k] }, terms.alarm)).filter((e) => e.until >= me.today());
  }
})(self.MH = self.MH || {});
