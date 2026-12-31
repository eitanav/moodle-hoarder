// Tab "exams": dates and how many days are left, what moved or disappeared
// since the last import, exams that are too close, and the way to the calendar
// and to the study plan. Shows only what the user brought in: a missing hour
// stays missing.
(function (MH) {
  'use strict';
  const { h, icon, me, days: D, timetable: T, grades: G, tableReader: R } = MH;
  const SITTINGS = ['א', 'ב', 'ג', 'מיוחד'];
  let view = null, editing = '', calendar = false, show = { past: false, sitting: '' };
  const nameOf = (x) => x.name || x.code;
  const update = (id, fn) => me.change('exams', (rows) => { const x = rows.find((y) => y.id === id); if (x) fn(x); }).then(() => view.redraw());
  const titled = (x) => [nameOf(x), me.sittingText(x.sitting)].filter(Boolean).join(', ');
  const titledIn = (x) => [h('bdi', {}, nameOf(x)), x.sitting ? `, ${me.sittingText(x.sitting)}` : '']; // a Hebrew name inside an English line

  function daysLeft(x) {
    const n = D.diff(me.today(), x.date);
    return n < 0 ? t('me.ex.over') : n === 0 ? t('me.ex.today') : n === 1 ? t('me.ex.tomorrow') : t('me.ex.in', { n });
  }
  // "was 3.2.2027, 09:00"
  function wasText(x) {
    const w = x.was || {}, parts = [w.date && me.dayText(w.date), w.time && w.time, w.end && !w.time && w.end, w.place && w.place, w.off === 'true' || w.off === true ? t('me.ex.off') : ''].filter(Boolean);
    return parts.length ? t('me.ex.was', { was: parts.join(', ') }) : t('me.ex.wasnone');
  }
  function flags(x) {
    const out = [];
    if (x.off) out.push(h('span', { class: 'tag bad' }, t('me.ex.off')));
    if (x.gone) out.push(h('div', { class: 'me-flag' }, h('span', { class: 'tag warn' }, t('me.ex.gone')), h('span', { class: 'mut' }, t('me.ex.gone.text')), me.button(t('me.ex.gone.off'), () => update(x.id, (y) => { delete y.gone; y.off = true; }), 'small'), me.button(t('me.ex.gone.on'), () => update(x.id, (y) => { delete y.gone; }), 'small')));
    if (x.changed) out.push(h('div', { class: 'me-flag' }, h('span', { class: 'tag warn' }, t('me.ex.changed')), h('span', { class: 'mut', dir: 'auto' }, wasText(x)), me.button(t('me.ex.seen'), () => update(x.id, (y) => { delete y.changed; delete y.was; }), 'small')));
    return out;
  }

  function examForm(x) {
    const close = () => { editing = ''; view.redraw(); };
    return me.form({
      title: x ? '' : t('me.ex.add'),
      fields: [
        { k: 'name', label: t('me.col.name'), value: x?.name, need: true, wide: true }, { k: 'sitting', label: t('me.col.sitting'), type: 'select', options: [['', '-'], ...SITTINGS.map((s) => [s, me.sittingText(s)])], value: x ? x.sitting : 'א' },
        { k: 'date', label: t('me.col.date'), type: 'date', value: x?.date, need: true, check: me.checkDate }, { k: 'time', label: t('me.col.time'), type: 'time', value: x?.time }, { k: 'end', label: t('me.col.end'), type: 'time', value: x?.end }, { k: 'place', label: t('me.col.place'), value: x?.place }, { k: 'code', label: t('me.col.code'), value: x?.code },
        ...(x ? [{ k: 'off', label: t('me.ex.off'), type: 'check', value: x.off }] : []),
      ],
      cancel: close,
      remove: x && (async () => { if (!(await MH.ask(t('me.ex.delete', { name: titled(x) }), { yes: t('me.delete'), danger: true }))) return; await me.change('exams', (rows, data) => { data.exams = rows.filter((y) => y.id !== x.id); }); close(); }),
      save: async (v) => {
        if (v.time && v.end && v.end <= v.time) return t('me.form.hours');
        await me.change('exams', (rows) => { const old = x && rows.find((y) => y.id === x.id); if (old) { Object.assign(old, v); delete old.gone; } else rows.push({ id: crypto.randomUUID(), kind: '', on: true, off: false, year: '', term: '', at: Date.now(), ...v }); });
        close();
        return null;
      },
    });
  }
  function row(x, near) {
    const past = x.date < me.today(), close = near.filter((c) => c.a.id === x.id || c.b.id === x.id);
    // Only the name of the course and the date go to the study page, and only by this click.
    const plan = () => MH.openStudy(`plan?${new URLSearchParams({ examName: nameOf(x), examDate: x.date })}`);
    return h('tr', { class: `${past ? 'past' : ''}${x.on === false ? ' out' : ''}${x.off ? ' off' : ''}`, data: { id: x.id } },
      h('td', {}, h('input', { type: 'checkbox', checked: x.on !== false, 'aria-label': t('me.ex.mine', { name: titled(x) }), title: t('me.ex.mine', { name: titled(x) }), data: { k: `on-${x.id}` }, onchange: (e) => update(x.id, (y) => { y.on = e.target.checked; }) })),
      h('td', {}, h('span', { class: 'me-name', dir: 'auto' }, nameOf(x)), h('small', { class: 'mut' }, me.sittingText(x.sitting))),
      h('td', {}, h('span', { class: 'num' }, me.dayText(x.date)), h('small', { class: 'mut' }, daysLeft(x))),
      h('td', {}, x.time ? me.hours(x.time, x.end) : h('span', { class: 'mut' }, t('me.notime'))), h('td', { dir: 'auto' }, x.place || ''),
      h('td', {}, close.length > 0 && !past && h('span', { class: `tag ${close.some((c) => c.level === 'day') ? 'bad' : 'warn'}` }, t(close.some((c) => c.level === 'day') ? 'me.near.tag.day' : 'me.near.tag')), flags(x)),
      h('td', { class: 'me-act' }, !past && !x.off && me.button(t('me.ex.plan'), plan, 'small'), me.iconButton(t('me.edit', { name: nameOf(x) }), 'edit', () => { editing = x.id; view.paint(); }, { data: { k: `edit-${x.id}` } })));
  }
  function conflictsBox(near) {
    if (!near.length) return null;
    const words = { day: 'me.near.day', h24: 'me.near.h24', h48: 'me.near.h48' };
    return h('section', { class: 'me-near', 'aria-label': t('me.near.title') }, near.map((c) => h('p', { class: 'warn' }, icon('warn'), h('span', {}, h('b', {}, t(words[c.level])), ' ', h('span', {}, titledIn(c.a)), `, ${me.dayText(c.a.date)} ${c.a.time || ''} · `, h('span', {}, titledIn(c.b)), `, ${me.dayText(c.b.date)} ${c.b.time || ''}`))));
  }

  MH.personalTabs.push({ id: 'exams', icon: 'assign', draw(v) {
    view = v;
    if (v.params.add) { history.replaceState(null, '', '#exams'); editing = '+'; }
    const all = [...v.data.exams].sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)), today = me.today(), add = editing === '+' && examForm(null);
    if (!all.length) return v.main.replaceChildren(me.heading(t('me.ex.title'), ''), add || me.empty(t('me.ex.empty'), t('me.ex.empty.text'), me.button(t('me.go.data'), () => v.go('data'), 'primary'), me.button(t('me.ex.add'), () => { editing = '+'; v.paint(); })));
    const ahead = all.filter((x) => x.date >= today), near = T.conflicts(ahead.filter((x) => x.on !== false)), have = SITTINGS.filter((s) => all.some((x) => x.sitting === s));
    const list = (show.past ? all : ahead).filter((x) => !show.sitting || x.sitting === show.sitting || x.id === editing), terms = me.read(v.data, 'terms'), chosen = all.filter((x) => x.on !== false && !x.gone && x.date >= today);
    const words = { title: (x) => t(x.sitting ? 'me.ics.exam' : 'me.ics.exam.one', { name: x.name, sitting: me.sittingText(x.sitting) }), noTime: t('me.ics.notime'), noEnd: t('me.ics.noend') };
    // An exam of unknown fate is not cancelled in the calendar: its entry stays as it was.
    const log = me.read(v.data, 'log').events, waiting = all.filter((x) => x.gone).map((x) => log[`exam-${x.id}@moodle-hoarder`]?.event).filter(Boolean);
    const alarm = h('select', { class: 'field', 'aria-label': t('me.alarm.title'), data: { k: 'alarm' }, onchange: () => me.change('meta', (_, data) => { me.metaOf(data, 'terms').examAlarm = Number(alarm.value); }).then(() => v.redraw()) }, [[0, t('me.alarm.none')], [1440, t('me.alarm.day')], [4320, t('me.alarm.days', { n: 3 })], [10080, t('me.alarm.week')]].map(([n, s]) => h('option', { value: String(n), selected: n === terms.examAlarm }, s)));
    const flip = (label, on, run, k) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(on), data: { k }, onclick: () => { run(); v.paint(); } }, label);
    v.main.replaceChildren(...[
      me.heading(t('me.ex.title'), t('me.ex.text'), me.button(t('me.ex.add'), () => { editing = '+'; v.paint(); }, '', 'plus'), me.button(t('me.cal.open'), () => { calendar = true; v.paint(); }, 'primary', 'calendar'), me.button(t('me.print'), () => print(), '', 'page')),
      calendar && [h('label', { class: 'me-inline' }, h('span', {}, t('me.alarm.title')), alarm), me.calendar({ data: v.data, prefix: 'exam-', events: [...T.examEvents(chosen, words, terms.examAlarm), ...waiting], name: t('me.ex.title'), file: t('me.ex.title'), close: () => { calendar = false; }, redraw: () => v.redraw() })],
      add, conflictsBox(near),
      h('div', { class: 'chips', role: 'group', 'aria-label': t('me.ex.filter') }, flip(t('me.ex.ahead'), !show.past, () => { show.past = false; }, 'f-next'), all.length > ahead.length && flip(t('me.ex.all'), show.past, () => { show.past = true; }, 'f-all'), have.length > 1 && [h('i', { class: 'sep' }), have.map((s) => flip(me.sittingText(s), show.sitting === s, () => { show.sitting = show.sitting === s ? '' : s; }, `f-${s}`))]),
      list.length ? h('div', { class: 'me-scroll me-exams' }, h('table', {}, h('caption', { class: 'sr' }, t('me.ex.title')), h('thead', {}, h('tr', {}, [h('span', { class: 'sr' }, t('me.ex.mine.short')), t('me.col.name'), t('me.col.date'), t('me.col.time'), t('me.col.place'), h('span', { class: 'sr' }, t('me.col.state')), h('span', { class: 'sr' }, t('me.edit.title'))].map((c) => h('th', { scope: 'col' }, c)))),
        h('tbody', {}, list.map((x) => (editing === x.id ? h('tr', { class: 'me-editrow' }, h('td', { colspan: '7' }, examForm(x))) : row(x, near)))))) : h('p', { class: 'mut' }, t('me.ex.none')),
      h('p', { class: 'mut me-foot' }, t('me.ex.official')),
    ].flat(2).filter(Boolean));
    return null;
  } });
})(self.MH = self.MH || {});
