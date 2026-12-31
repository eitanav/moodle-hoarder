// Tab "grades": averages, what-if grades in several scenarios, and the grade
// that is needed for a target. What is official and what is only tried out
// never look the same. The numbers come from lib/grades.js.
(function (MH) {
  'use strict';
  const { h, icon, me, grades: G, tableReader: R } = MH;
  const TERMS = ['', 'א', 'ב', 'קיץ', 'שנתי'];
  let view = null, editing = '', more = false;

  // Everything the page shows, from the stored data.
  function model(data) {
    const rules = me.read(data, 'rules'), sc = me.read(data, 'scenarios');
    if (!sc.list.length) sc.list = [{ id: 'first', name: t('me.sc.name', { n: 1 }), grades: {} }];
    const now = sc.list.find((s) => s.id === sc.current) || sc.list[0], courses = data.courses, two = rules.degrees.length > 1;
    const opts = { rule: rules.rule, degrees: two ? rules.degrees : [] };
    // Only what-if grades that change something: the official grade typed again is no scenario.
    const valuesOf = (s) => Object.fromEntries(courses.filter((c) => G.gradeValue(s.grades[c.id]) != null && ['graded', 'open'].includes(c.status) && !(c.status === 'graded' && G.gradeValue(c.grade) === G.gradeValue(s.grades[c.id]))).map((c) => [c.id, s.grades[c.id]]));
    const values = valuesOf(now);
    return { rules, sc, now, courses, two, opts, valuesOf, values, official: G.summary(courses, opts), tried: G.summary(courses, { ...opts, values }), changed: Object.keys(values).length };
  }

  // ----- Averages -----
  // "The current year" is the newest one that has a grade in it, tried or real.
  function scopes(m) {
    const last = [...m.tried.years].reverse().find((y) => y.avg && y.year), term = last?.terms.filter((x) => x.term && x.avg).at(-1), name = (id) => m.rules.degrees.find((d) => d.id === id)?.name || '';
    return [
      { id: 'all', scope: { all: true }, text: t('me.avg.all'), off: m.official.all, now: m.tried.all },
      ...m.tried.degrees.map((d, i) => ({ id: `d${d.id}`, scope: { degree: d.id }, text: name(d.id) || t('me.dg.name', { n: i + 1 }), off: m.official.degrees[i], now: d })),
      last && { id: 'year', scope: { year: last.year }, text: t('me.avg.year', { year: me.yearText(last.year) }), off: m.official.years.find((y) => y.year === last.year), now: last },
      last && term && last.terms.length > 1 && { id: 'term', scope: { year: last.year, term: term.term }, text: me.termText(term), off: m.official.years.find((y) => y.year === last.year)?.terms.find((x) => x.term === term.term), now: term },
    ].filter(Boolean);
  }
  const delta = (a, b) => { if (!a || !b) return null; const d = G.minus(b, a); return { d, text: G.show(d, 2, { sign: true }), cls: d.n > 0n ? 'up' : d.n < 0n ? 'down' : '' }; };
  const num = (text, cls = '') => h('span', { class: `num ${cls}`, dir: 'ltr' }, text);
  function cards(m) {
    return h('div', { class: 'me-avgs' }, scopes(m).map(({ id, text, off, now }) => {
      const d = m.changed ? delta(off?.avg, now.avg) : null;
      return h('section', { class: `card me-avg${m.changed ? ' tried' : ''}`, data: { scope: id } }, h('h2', { dir: 'auto' }, text),
        h('p', { class: 'big', 'aria-live': id === 'all' ? 'polite' : null }, num(G.show(now.avg) || '-'), m.changed > 0 && h('span', { class: 'tag accent' }, t('me.avg.tried'))),
        h('p', { class: 'mut' }, m.changed ? [t('me.avg.official'), ' ', num(G.show(off?.avg) || '-', 'off'), d && [' ', num(d.text, `d ${d.cls}`)]] : t('me.credits.n', { n: G.showDec(now.credits) })));
    }));
  }

  // ----- Scenarios -----
  function applyTo(data, fn) {
    const sc = me.metaOf(data, 'scenarios');
    if (!sc.list.length) { sc.list.push({ id: 'first', name: t('me.sc.name', { n: 1 }), grades: {} }); sc.current = 'first'; }
    fn(sc, sc.list.find((s) => s.id === sc.current) || sc.list[0]);
  }
  const store = (fn) => me.change('meta', (_, data) => applyTo(data, fn)).then(() => view.redraw());
  // While typing: on screen first, then into the database.
  function atOnce(fn) { applyTo(view.data, fn); view.paint(); me.change('meta', (_, data) => applyTo(data, fn)); }
  function scenarios(m) {
    const fresh = (copy) => store((sc, now) => { const id = crypto.randomUUID(), used = sc.list.map((s) => s.name); let n = sc.list.length + 1; while (used.includes(t('me.sc.name', { n }))) n++; sc.list.push({ id, name: t('me.sc.name', { n }), grades: copy ? { ...now.grades } : {} }); sc.current = id; });
    const menu = h('button', { class: 'btn icon', type: 'button', 'aria-haspopup': 'menu', title: t('me.sc.menu'), 'aria-label': t('me.sc.menu'), data: { k: 'sc-menu' }, onclick: () => MH.menu(menu, [
      { label: t('me.sc.copy'), icon: 'copy', run: () => fresh(true) },
      { label: t('me.sc.rename'), icon: 'edit', run: () => { const name = R.clean(prompt(t('me.sc.rename'), m.now.name) || '').slice(0, 40); if (name) store((sc, now) => { now.name = name; }); } },
      m.sc.list.length > 1 && { label: t('me.sc.delete'), icon: 'trash', run: () => store((sc, now) => { sc.list = sc.list.filter((s) => s !== now); sc.current = sc.list[0].id; }) },
    ]) }, icon('more'));
    return h('div', { class: 'me-sc' }, h('div', { class: 'seg', role: 'group', 'aria-label': t('me.sc.title') }, m.sc.list.map((s) => h('button', { type: 'button', 'aria-pressed': String(s === m.now), data: { k: `sc-${s.id}` }, onclick: () => store((sc) => { sc.current = s.id; }) }, s.name))),
      me.iconButton(t('me.sc.new'), 'plus', () => fresh(false), { data: { k: 'sc-new' } }), menu,
      me.button(t('me.sc.reset'), () => store((sc, now) => { now.grades = {}; }), 'small quiet', 'refresh'));
  }
  // The scenarios next to each other, once there are two that say something.
  function compare(m) {
    const list = m.sc.list.filter((s) => Object.keys(m.valuesOf(s)).length);
    if (list.length < 2) return null;
    const cols = scopes(m), rows = list.map((s) => ({ s, sum: G.summary(m.courses, { ...m.opts, values: m.valuesOf(s) }) }));
    const at = (sum, c) => (c.scope.all ? sum.all : c.scope.degree ? sum.degrees.find((d) => d.id === c.scope.degree) : c.scope.term ? sum.years.find((y) => y.year === c.scope.year)?.terms.find((x) => x.term === c.scope.term) : sum.years.find((y) => y.year === c.scope.year))?.avg;
    return h('section', { class: 'me-compare' }, h('h2', {}, t('me.sc.compare')), h('div', { class: 'me-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}), cols.map((c) => h('th', { scope: 'col' }, c.text)))),
      h('tbody', {}, h('tr', {}, h('th', { scope: 'row' }, t('me.avg.official')), cols.map((c) => h('td', {}, num(G.show(c.off?.avg) || '-')))),
        rows.map(({ s, sum }) => h('tr', {}, h('th', { scope: 'row', dir: 'auto' }, s.name), cols.map((c) => { const a = at(sum, c), d = delta(c.off?.avg, a); return h('td', {}, num(G.show(a) || '-'), d && [' ', num(d.text, `d ${d.cls}`)]); })))))));
  }

  // ----- Target -----
  function target(m) {
    const list = scopes(m).filter((s) => s.id !== 'term'), scope = list.find((s) => s.id === m.rules.scope) || list[0];
    const set = (fn) => me.change('meta', (_, data) => fn(me.metaOf(data, 'rules'))).then(() => view.redraw());
    const input = h('input', { class: 'field num', inputmode: 'decimal', value: m.rules.target, placeholder: '90', 'aria-label': t('me.goal.title'), 'aria-invalid': String(!!m.rules.target && G.gradeValue(m.rules.target) == null), data: { k: 'goal' }, onchange: () => set((r) => { r.target = R.clean(input.value); }), onkeydown: (e) => { if (e.key === 'Enter') input.blur(); } });
    const pick = list.length > 1 && h('select', { class: 'field', 'aria-label': t('me.goal.scope'), data: { k: 'goal-scope' }, onchange: () => set((r) => { r.scope = pick.value; }) }, list.map((s) => h('option', { value: s.id, selected: s === scope }, s.text)));
    const n = m.rules.target && scope ? G.needed(m.courses, m.rules.target, { ...m.opts, values: m.values }, scope.scope) : null;
    m.need = n;
    const goal = n && G.show(n.goal, 2).replace(/\.?0+$/, '');
    const say = !m.rules.target ? t('me.goal.text') : !n ? t('me.goal.bad') : !n.open.length ? t(n.reached ? 'me.goal.done' : 'me.goal.noopen', { avg: G.show(n.now) || '-' })
      : n.together.min == null ? t('me.goal.no', { goal, top: G.show(n.together.top, 2) }) : n.together.min === 0 ? t('me.goal.any') : t('me.goal.yes', { goal, n: n.open.length, g: n.together.min });
    return h('section', { class: 'card me-goal', id: 'goal' }, h('h2', {}, t('me.goal.title')), h('div', { class: 'me-line' }, input, pick), h('p', { class: n?.together && n.together.min == null ? 'bad' : '', role: 'status' }, say),
      n?.open.length > 0 && m.changed > 0 && h('p', { class: 'mut' }, t('me.goal.tried')));
  }

  // ----- The table -----
  // A what-if grade: Enter and the arrows go through the column, the page
  // counts again after every key.
  function whatIf(m, c, lost) {
    if (!['graded', 'open'].includes(c.status) || !G.dec(c.credits)) return '';
    const input = h('input', { class: `field num me-if${m.values[c.id] ? ' on' : ''}`, inputmode: 'decimal', autocomplete: 'off', value: m.now.grades[c.id] ?? '', placeholder: c.status === 'graded' ? c.grade : '', 'aria-label': t('me.if.for', { name: c.name || c.code }), data: { k: `if-${c.id}` } });
    const put = () => { const v = input.value.trim(), ok = !v || G.gradeValue(v) != null; input.setAttribute('aria-invalid', String(!ok)); if (ok && v !== (m.now.grades[c.id] ?? '')) atOnce((_, now) => { if (v) now.grades[c.id] = v; else delete now.grades[c.id]; }); };
    input.addEventListener('input', put);
    input.addEventListener('keydown', (e) => {
      const all = [...document.querySelectorAll('.me-if')], i = all.indexOf(input), to = { Enter: e.shiftKey ? i - 1 : i + 1, ArrowDown: i + 1, ArrowUp: i - 1 }[e.key];
      if (to == null) return;
      e.preventDefault();
      const next = all[to]; if (next) { next.focus(); next.select(); }
    });
    return [input, lost && h('small', { class: 'mut' }, t('me.why.replaced'))];
  }
  function effectCell(m, c) {
    if (!m.values[c.id]) return '';
    const own = { ...m.opts, values: m.values }, one = (scope) => { const d = G.effect(m.courses, c.id, own, scope); return d ? num(G.show(d, 2, { sign: true }), `d ${d.n > 0n ? 'up' : d.n < 0n ? 'down' : ''}`) : '-'; };
    return [one({ year: c.year || '' }), h('span', { class: 'mut' }, ' / '), one({ all: true })];
  }
  function row(m, c) {
    const r = m.tried.rows.get(c.id), off = m.official.rows.get(c.id), point = G.perPoint(m.courses, c.id, { ...m.opts, values: m.values }), need = m.need?.each.find((x) => x.id === c.id), by = off.by && m.courses.find((x) => x.id === off.by);
    const why = off.why === 'replaced' ? t(m.rules.rule === 'best' ? 'me.why.better' : 'me.why.later', { term: me.termText(by || {}) }) : off.why === 'credits' ? t('me.why.credits') : '';
    const official = c.status === 'graded' ? num(c.grade) : h('span', { class: `tag ${c.status === 'fail' ? 'bad' : c.status === 'open' ? '' : 'ok'}` }, t(c.planned && c.status === 'open' ? 'me.status.planned' : `me.status.${c.status}`));
    const degrees = m.two && h('td', { class: 'me-dgs' }, h('div', { class: 'me-dg' }, m.rules.degrees.map((d, i) => { const on = (c.degrees || []).includes(d.id); return h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: on, data: { k: `dg-${c.id}-${d.id}` }, onchange: () => me.change('courses', (rows) => { const x = rows.find((y) => y.id === c.id); if (x) x.degrees = on ? (x.degrees || []).filter((y) => y !== d.id) : [...(x.degrees || []), d.id]; }).then(() => view.redraw()) }), h('span', { dir: 'auto' }, d.name || t('me.dg.name', { n: i + 1 }))); })));
    return h('tr', { class: `${off.why === 'replaced' ? 'out' : ''}`, data: { id: c.id } },
      h('td', {}, h('span', { class: 'me-name', dir: 'auto' }, c.name || c.code), h('small', { class: 'mut' }, [c.name && c.code, c.kind].filter(Boolean).map((x, i) => [i ? ' · ' : '', h('span', { dir: 'auto' }, x)])), why && h('small', { class: 'me-why' }, why)),
      h('td', { data: { label: t('me.col.credits') } }, num(c.credits || '-')), h('td', { class: 'me-official' }, official), h('td', { class: 'me-try' }, whatIf(m, c, r.why === 'replaced' && off.why !== 'replaced')), h('td', { class: 'me-eff' }, effectCell(m, c)),
      h('td', { class: 'mut me-point' }, point ? num(G.show(point, 3, { sign: true })) : ''),
      m.need && h('td', { class: 'me-need', data: { label: t('me.need.title') } }, need ? (need.min == null ? h('span', { class: 'mut', title: t('me.need.top', { top: G.show(need.top) }) }, t('me.need.no')) : num(String(need.min))) : ''),
      degrees, h('td', { class: 'me-act' }, me.iconButton(t('me.edit', { name: c.name || c.code }), 'edit', () => { editing = c.id; view.paint(); }, { data: { k: `edit-${c.id}` } })));
  }
  function table(m) {
    const cols = [t('me.col.name'), t('me.col.credits'), t('me.avg.official'), h('span', {}, t('me.if.title')), t('me.eff.title'), h('span', { title: t('me.point.text') }, t('me.point.title')), m.need && h('span', { title: t('me.need.text') }, t('me.need.title')), m.two && t('me.dg.title'), h('span', { class: 'sr' }, t('me.edit.title'))].filter(Boolean);
    const body = [];
    for (const y of [...m.tried.years].reverse()) {
      for (const x of [...y.terms].reverse()) {
        const list = m.courses.filter((c) => (c.year || '') === y.year && (c.term || '') === x.term).sort((a, b) => (a.order || 0) - (b.order || 0)), before = m.official.years.find((k) => k.year === y.year).terms.find((k) => k.term === x.term);
        body.push(h('tr', { class: 'me-sem' }, h('th', { colspan: String(cols.length), scope: 'colgroup' }, h('div', {}, h('span', {}, me.termText({ year: y.year, term: x.term })), h('span', { class: 'mut' }, before.avg ? [t('me.avg.official'), ' ', num(G.show(before.avg))] : '', m.changed > 0 && x.avg && (!before.avg || G.compare(before.avg, x.avg)) ? [' · ', t('me.avg.tried'), ' ', num(G.show(x.avg), 'tried')] : '', x.credits > 0n ? [' · ', t('me.credits.n', { n: G.showDec(x.credits) })] : '')))));
        for (const c of list) body.push(editing === c.id ? h('tr', { class: 'me-editrow' }, h('td', { colspan: String(cols.length) }, courseForm(m, c))) : row(m, c));
      }
    }
    return h('div', { class: 'me-scroll me-grades' }, h('table', {}, h('caption', { class: 'sr' }, t('me.gr.title')), h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', {}, body)));
  }

  // ----- One course -----
  function courseForm(m, c) {
    const close = () => { editing = ''; view.redraw(); }, years = [...new Set(m.courses.map((x) => x.year).filter(Boolean))], last = [...m.courses].sort((a, b) => (G.later(a, b) ? 1 : -1)).at(-1);
    const kinds = [['graded', t('me.status.graded')], ['open', t('me.status.open')], ...['pass', 'fail', 'exempt'].map((s) => [s, t(`me.status.${s}`)])];
    const grade = (v) => (v && G.gradeValue(v) == null ? t('me.form.grade') : '');
    const el = me.form({
      title: c ? '' : t('me.gr.add'),
      fields: [
        { k: 'name', label: t('me.col.name'), value: c?.name, need: true, wide: true }, { k: 'credits', label: t('me.col.credits'), value: c?.credits, number: true, check: (v) => (v && (G.dec(v) == null || G.dec(v) > 60000n) ? t('me.form.credits') : '') },
        { k: 'status', label: t('me.col.state'), type: 'select', options: kinds, value: c?.status || 'open' }, { k: 'grade', label: t('me.col.grade'), value: c?.grade, number: true, check: grade },
        { k: 'year', label: t('me.col.year'), value: c ? c.year : last?.year, list: 'me-years' }, { k: 'term', label: t('me.col.term'), type: 'select', options: TERMS.map((v) => [v, me.termName(v) || t('me.term.pick')]), value: c ? c.term : last?.term || '' },
        { k: 'code', label: t('me.col.code'), value: c?.code },
        ...(c ? [{ k: 'alone', label: t('me.gr.alone'), type: 'check', value: c.group === c.id }] : []),
      ],
      cancel: close,
      remove: c && (async () => { if (!(await MH.ask(t('me.gr.delete', { name: c.name || c.code }), { yes: t('me.delete'), danger: true }))) return; await me.change('courses', (rows, data) => { data.courses = rows.filter((x) => x.id !== c.id); }); close(); }),
      save: async (v) => {
        // A grade typed next to "not finished" is a grade.
        const status = v.grade && v.status === 'open' ? 'graded' : v.status, y = R.term(v.year);
        if (status === 'graded' && !v.grade) return t('me.form.nograde');
        const next = { name: v.name, code: v.code, credits: G.showDec(G.dec(v.credits)), status, grade: status === 'graded' ? G.showDec(G.gradeValue(v.grade)) : '', year: y.year || v.year, term: v.term || y.term };
        await me.change('courses', (rows) => {
          const old = c && rows.find((x) => x.id === c.id);
          if (old) { Object.assign(old, next); if (v.alone) old.group = old.id; else if (old.group === old.id) delete old.group; if (status !== 'open') delete old.planned; } else rows.push({ id: crypto.randomUUID(), kind: '', sitting: '', degrees: m.rules.degrees.length === 1 ? [m.rules.degrees[0].id] : [], order: rows.reduce((n, x) => Math.max(n, x.order || 0), 0) + 1, at: Date.now(), ...(status === 'open' ? { planned: true } : {}), ...next });
        });
        close();
        return null;
      },
    });
    el.append(h('datalist', { id: 'me-years' }, years.map((y) => h('option', { value: y }))));
    return el;
  }

  // ----- Rules -----
  function questions(m) {
    if (m.rules.rule === 'all') return null;
    return G.sameName(m.courses).slice(0, 3).map((list) => h('p', { class: 'warn' }, icon('info'), h('span', {}, t('me.same.ask', { name: list[0].name, codes: list.map((c) => c.code).join(', ') })),
      me.button(t('me.same.yes'), () => me.change('courses', (rows) => { for (const x of rows) if (list.some((c) => c.id === x.id)) x.group = `same:${list[0].id}`; }).then(() => view.redraw()), 'small'),
      me.button(t('me.same.no'), () => me.change('courses', (rows) => { for (const x of rows) if (list.some((c) => c.id === x.id)) x.group = x.id; }).then(() => view.redraw()), 'small')));
  }
  function rulesBox(m) {
    const set = (fn) => me.change('courses', (rows, data) => fn(me.metaOf(data, 'rules'), rows)).then(() => view.redraw());
    const loose = m.two ? m.courses.filter((c) => !(c.degrees || []).some((d) => m.rules.degrees.some((x) => x.id === d))) : [];
    return h('details', { class: 'me-rules', open: more, ontoggle: (e) => { more = e.target.open; } }, h('summary', {}, t('me.rules.title')),
      h('div', { class: 'me-rule' }, h('h3', {}, t('me.rules.again')), h('div', { class: 'seg', role: 'group' }, ['last', 'best', 'all'].map((r) => h('button', { type: 'button', 'aria-pressed': String(m.rules.rule === r), data: { k: `rule-${r}` }, onclick: () => set((x) => { x.rule = r; }) }, t(`me.rule.${r}`)))), h('p', { class: 'mut' }, t('me.rules.check'))),
      h('div', { class: 'me-rule' }, h('h3', {}, t('me.dg.title')), h('p', { class: 'mut' }, t('me.dg.text')),
        m.rules.degrees.map((d, i) => h('div', { class: 'me-line' }, h('input', { class: 'field', value: d.name, placeholder: t('me.dg.name', { n: i + 1 }), 'aria-label': t('me.dg.name', { n: i + 1 }), data: { k: `dgn-${d.id}` }, onchange: (e) => { const name = R.clean(e.target.value).slice(0, 60); set((x) => { const y = x.degrees.find((z) => z.id === d.id); if (y) y.name = name; }); } }), me.iconButton(t('me.dg.remove'), 'x', () => set((x, rows) => { x.degrees = x.degrees.filter((z) => z.id !== d.id); for (const c of rows) c.degrees = (c.degrees || []).filter((z) => z !== d.id); })))),
        me.button(t(m.rules.degrees.length ? 'me.dg.more' : 'me.dg.two'), () => set((x, rows) => {
          // The first time there are two: everything so far belongs to the first.
          const first = !x.degrees.length, make = () => { const id = crypto.randomUUID(); x.degrees.push({ id, name: '' }); return id; };
          if (first) { const id = make(); for (const c of rows) c.degrees = [id]; }
          make();
        }), 'small', 'plus')),
      loose.length > 0 && h('p', { class: 'warn' }, icon('info'), h('span', {}, t('me.dg.loose', { n: loose.length }))));
  }

  MH.personalTabs.push({ id: 'grades', icon: 'star', draw(v) {
    view = v;
    const m = model(v.data);
    if (v.params.add) { history.replaceState(null, '', '#grades'); editing = '+'; }
    if (editing && editing !== '+' && !m.courses.some((c) => c.id === editing)) editing = '';
    const add = editing === '+' && courseForm(m, null);
    if (!m.courses.length) return v.main.replaceChildren(me.heading(t('me.gr.title'), ''), add || me.empty(t('me.gr.empty'), t('me.gr.empty.text'), me.button(t('me.go.data'), () => v.go('data'), 'primary'), me.button(t('me.gr.add'), () => { editing = '+'; v.paint(); })));
    const goal = target(m); // also works out the column "needed"
    v.main.replaceChildren(...[
      me.heading(t('me.gr.title'), t('me.gr.text'), me.button(t('me.gr.add'), () => { editing = '+'; v.paint(); }, '', 'plus'), me.button(t('me.print'), () => print(), '', 'page')),
      add, questions(m), cards(m), h('div', { class: 'me-two' }, goal, h('section', { class: 'card me-scbox' }, h('h2', {}, t('me.sc.title')), scenarios(m), h('p', { class: 'mut' }, t(m.changed ? 'me.sc.on' : 'me.sc.off', { n: m.changed })))),
      table(m), compare(m), rulesBox(m), h('p', { class: 'mut me-foot' }, t('me.gr.how')),
    ].flat().filter(Boolean));
    return null;
  } });
})(self.MH = self.MH || {});
