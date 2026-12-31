// Tab "my data": getting data in (an open page, a pasted table, a file), the
// preview in which every column can be corrected, a copy, and deleting it all.
// A page is read only after a click, and only that page, once.
(function (MH) {
  'use strict';
  const { h, icon, me, vault, tableReader: R, timetable: T, grades: G, days: D } = MH;
  const STORE = { grades: 'courses', timetable: 'lessons', exams: 'exams' }, TAB = { grades: 'grades', timetable: 'week', exams: 'exams' };
  const SOME = 200; // rows of a table drawn at once
  let view = null, job = null, tabs = null, note = '';

  // ----- Reading -----
  function take(tables, source) {
    const read = R.read(tables).slice(0, 40).map((x) => ({ ...x, use: x.kind !== 'none', off: new Set(), set: { year: '', term: '' }, gone: null }));
    note = '';
    if (!read.some((x) => x.use)) note = !tables.length ? t(source.login ? 'me.in.login' : source.away?.length ? 'me.in.away' : 'me.in.notables', { site: (source.away || []).map((o) => o.replace(/^https?:\/\//, '')).join(', ') }) : t('me.in.unknown');
    job = read.length ? { source, tables: read } : null;
    if (!job) note += ` ${t('me.in.else')}`;
    return view.paint();
  }
  async function readTab(id, title = '') {
    note = '';
    try {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: id }, func: MH.collect.collectTables, args: [true] });
      if (!result) throw new Error('no answer');
      return take(result.tables, { ...result, name: title });
    } catch { job = null; note = t('me.in.closed'); return view.paint(); }
  }
  const SKIP = /^https?:\/\/(?:[\w-]+\.)*zoom\.us\//;
  async function listTabs() {
    // Without the "tabs" permission Chrome gives addresses only of sites the extension may read.
    tabs = (await chrome.tabs.query({})).filter((x) => /^https?:/.test(x.url || '') && !SKIP.test(x.url)).map((x) => ({ id: x.id, title: x.title || x.url, host: new URL(x.url).host })).sort((a, b) => /^moodle/.test(a.host) - /^moodle/.test(b.host));
    return view.paint();
  }
  async function addSite(text) {
    let u = null;
    try { u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch {}
    if (!u || !/\./.test(u.hostname) || u.protocol !== 'https:') { note = t('me.site.bad'); return view.paint(); }
    let ok = false;
    // One address, not a whole domain. Straight from the click, or Chrome refuses to ask.
    try { ok = await chrome.permissions.request({ origins: [`https://${u.hostname}/*`] }); note = ok ? '' : t('me.site.no'); } catch { note = t('me.site.cannot'); }
    return ok ? listTabs() : view.paint();
  }
  function pasted(html, text) {
    const fromHtml = /<t(?:able|r)[\s>]/i.test(html || '') ? MH.collect.fromHtml(html) : [], source = { name: t('me.paste.title') };
    const plain = () => { const rows = R.parseText(text); return rows.some((r) => r.length > 1) ? [{ title: '', rows }] : []; };
    return take(fromHtml.length && (R.read(fromHtml).some((x) => x.kind !== 'none') || !plain().length) ? fromHtml : plain(), source);
  }
  async function readFile(file) {
    if (!file) return null;
    if (file.size > 8e6) { note = t('me.file.big'); return view.paint(); }
    const data = await file.arrayBuffer(), type = R.fileType(data), name = file.name.replace(/\.\w+$/, '');
    if (type) { note = t(type === 'pdf' ? 'me.file.pdf' : 'me.file.excel'); return view.paint(); }
    const text = R.decode(data);
    // Many portals write an HTML table and call it .xls.
    if (/<table[\s>]/i.test(text)) return take(MH.collect.fromHtml(text), { name });
    const rows = R.parseText(text);
    return take(rows.some((r) => r.length > 1) ? [{ title: name, rows }] : [], { name });
  }

  // ----- Preview -----
  const base = (role) => role.split(':')[0];
  const roleText = (role) => { const [r, s] = role.split(':'); return s ? `${t(`me.col.${r}`)}, ${me.sittingText(s)}` : t(`me.col.${r}`); };
  // What the chosen columns give: one entry per saved row, with the old row it belongs to.
  function results(x) {
    const has = (r) => x.columns.some((c) => base(c.role) === r);
    const all = R.records(x.kind, x).map((r) => {
      const rec = { ...r.rec, year: r.rec.year || x.set.year, term: r.rec.term || x.set.term };
      if (x.kind === 'grades' && !has('grade') && !has('state')) { delete rec.status; delete rec.grade; } // a list without grades says nothing about them
      return { ...r, rec };
    });
    const good = all.filter((r) => !r.skip && !x.off.has(r.row)), found = T.match(x.kind, view.data[STORE[x.kind]], good.map((r) => r.rec));
    good.forEach((r, i) => { r.match = found.rows[i]; });
    const site = job.source.origin, terms = new Set(good.map((r) => `${r.rec.year}|${r.rec.term}`));
    const left = !site ? [] : found.left.filter((o) => o.origin === site && (x.kind === 'exams' ? o.date >= me.today() && !o.gone && !o.off : x.kind === 'timetable' && terms.has(`${o.year}|${o.term}`)));
    return { all, good, left, known: found.rows.some((r) => r.old) };
  }
  // Is there enough to save something? '' or what is missing.
  function lacking(x) {
    const has = (r) => x.columns.some((c) => base(c.role) === r);
    if (!has('name') && !has('code')) return t('me.lack.name');
    if (x.kind === 'grades' && !has('grade') && !has('credits')) return t('me.lack.grade');
    if (x.kind === 'exams' && !has('date')) return t('me.lack.date');
    if (x.kind === 'timetable' && !has('slot') && !(has('time') && (has('day') || x.at.some((a) => a.day >= 0)))) return t('me.lack.day');
    return '';
  }
  function saying(kind, rec, odd) {
    const parts = kind === 'grades' ? [rec.credits && t('me.credits.n', { n: rec.credits }), rec.status && (rec.status === 'graded' ? t('me.grade.n', { n: rec.grade }) : t(`me.status.${rec.status}`)), odd && t('me.odd', { x: odd })]
      : kind === 'timetable' ? [me.weekday(rec.day), me.hours(rec.from, rec.to), rec.place]
        : [me.sittingText(rec.sitting), me.dayText(rec.date), rec.time ? me.hours(rec.time, rec.end) : t('me.notime'), rec.place, rec.off && t('me.ex.off')];
    const sem = (rec.year || rec.term) && me.termText(rec);
    return h('span', { class: 'me-as' }, h('b', { dir: 'auto' }, rec.name || rec.code), [...parts, sem].filter(Boolean).flatMap((p) => [' · ', p]));
  }
  const DIFF = { credits: 'me.col.credits', grade: 'me.col.grade', status: 'me.col.state', date: 'me.col.date', time: 'me.col.time', end: 'me.col.end', from: 'me.col.time', to: 'me.col.end', place: 'me.col.place', day: 'me.col.day', name: 'me.col.name', code: 'me.col.code', kind: 'me.col.kind', group: 'me.col.group', lecturer: 'me.col.lecturer', year: 'me.col.year', term: 'me.col.term', sitting: 'me.col.sitting', off: 'me.col.state' };
  function tableView(x, i) {
    const kind = h('select', { class: 'field', 'aria-label': t('me.pre.kind'), data: { k: `kind${i}` }, onchange: () => {
      x.kind = kind.value; x.use = x.kind !== 'none';
      const allowed = R.ROLES[x.kind] || []; x.columns = x.columns.map((c) => (allowed.includes(c.role) ? c : { role: '', sure: true }));
      view.paint();
    } }, ['grades', 'timetable', 'exams', 'none'].map((k) => h('option', { value: k, selected: k === x.kind }, t(`me.kind.${k}`))));
    const top = h('div', { class: 'me-top' }, h('h2', { dir: 'auto' }, x.title || t('me.pre.table', { n: i + 1 })), h('label', { class: 'me-kind' }, h('span', { class: 'mut' }, t('me.pre.kind')), kind));
    if (x.kind === 'none') return h('section', { class: 'me-table card' }, top, h('div', { class: 'me-scroll' }, h('table', {}, h('tbody', {}, (x.head.length ? [x.head] : []).concat(x.rows).slice(0, 4).map((r) => h('tr', {}, r.map((c) => h('td', { dir: 'auto' }, c))))))));
    const lack = lacking(x), { all, good, left, known } = lack ? { all: [], good: [], left: [], known: false } : results(x), byRow = new Map();
    for (const r of all) byRow.set(r.row, [...(byRow.get(r.row) || []), r]);
    if (x.gone == null && left.length) x.goneNow = x.kind === 'exams' && known;
    const setRole = (c, role) => {
      if (role && !['place', 'note'].includes(role)) x.columns.forEach((o, k) => { if (k !== c && o.role === role) x.columns[k] = { role: '', sure: true }; });
      x.columns[c] = { role, sure: true };
      view.paint();
    };
    const unsure = x.columns.filter((c) => c.role && !c.sure).length, bare = !lack && good.some((r) => !r.rec.year || !r.rec.term), rows = x.rows.slice(0, x.shown || SOME);
    const can = (n) => (byRow.get(n) || []).some((r) => !r.skip), everything = x.rows.map((_, n) => n).filter(can), on = everything.filter((n) => !x.off.has(n));
    const allBox = h('input', { type: 'checkbox', 'aria-label': t('me.pre.all'), checked: on.length > 0 && on.length === everything.length, indeterminate: on.length > 0 && on.length < everything.length, data: { k: `all${i}` }, onchange: () => { x.off = new Set(allBox.checked ? [] : everything); view.paint(); } });
    const state = (n) => {
      const list = byRow.get(n) || [], ok = list.filter((r) => !r.skip);
      if (!ok.length) return h('span', { class: 'mut' }, lack ? '' : t(`me.skip.${list[0]?.skip || 'empty'}`));
      return ok.map((r) => h('div', {}, r.match && h('span', { class: `tag ${{ new: 'new', changed: 'warn', same: '' }[r.match.state]}`, title: r.match.diff.map((d) => `${t(DIFF[d.field])}: ${d.was === '' ? '-' : d.was}`).join('\n') }, t(`me.state.${r.match.state}`)), ' ', saying(x.kind, r.rec, r.rec.odd)));
    };
    // The exam list of a whole faculty: keep the courses that are already here.
    const mine = x.kind === 'grades' ? [] : [...view.data.courses, ...view.data.lessons].flatMap((c) => [c.code, G.nameKey(c.name)]).filter(Boolean), own = new Set(mine), isMine = (r) => own.has(r.rec.code) || own.has(G.nameKey(r.rec.name));
    const onlyMine = all.length > 15 && all.some(isMine) && !all.every(isMine) && me.button(t('me.pre.mine'), () => { const keep = new Set(all.filter(isMine).map((r) => r.row)); x.off = new Set(everything.filter((n) => !keep.has(n))); view.paint(); }, 'small');
    return h('section', { class: 'me-table card', data: { kind: x.kind } }, top,
      lack ? h('p', { class: 'warn' }, icon('warn'), h('span', {}, lack)) : h('p', { class: 'mut' }, t('me.pre.found', { n: good.length }), ' ', t('me.pre.check')),
      unsure > 0 && h('p', { class: 'warn' }, icon('warn'), h('span', {}, t('me.pre.unsure', { n: unsure }))),
      x.pages > 1 && h('p', { class: 'warn' }, icon('warn'), h('span', {}, t('me.pre.pages', { n: x.pages }))),
      onlyMine && h('div', {}, onlyMine),
      bare && h('div', { class: 'me-set' }, h('span', {}, t('me.pre.bare')),
        h('input', { class: 'field', value: x.set.year, placeholder: t('me.year.hint'), 'aria-label': t('me.col.year'), data: { k: `year${i}` }, onchange: (e) => { x.set.year = R.term(e.target.value).year || R.clean(e.target.value); view.paint(); } }),
        h('select', { class: 'field', 'aria-label': t('me.col.term'), data: { k: `term${i}` }, onchange: (e) => { x.set.term = e.target.value; view.paint(); } }, [['', t('me.term.pick')], ...['א', 'ב', 'קיץ', 'שנתי'].map((v) => [v, me.termName(v)])].map(([v, s]) => h('option', { value: v, selected: v === x.set.term }, s)))),
      h('div', { class: 'me-scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, allBox), h('th', {}, t('me.pre.as')),
        x.columns.map((c, k) => h('th', { class: c.role && !c.sure ? 'unsure' : '' }, h('select', { class: 'field', 'aria-label': t('me.pre.col', { x: x.head[k] || String(k + 1) }), data: { k: `col${i}-${k}` }, onchange: (e) => setRole(k, e.target.value) }, h('option', { value: '' }, t('me.col.skip')), R.ROLES[x.kind].map((r) => h('option', { value: r, selected: r === c.role }, roleText(r)))), h('small', { dir: 'auto' }, x.head[k] || ''))))),
      h('tbody', {}, rows.map((row, n) => h('tr', { class: can(n) && !x.off.has(n) ? '' : 'off' }, h('td', {}, h('input', { type: 'checkbox', 'aria-label': t('me.pre.row', { n: n + 1 }), disabled: !can(n), checked: can(n) && !x.off.has(n), data: { k: `row${i}-${n}` }, onchange: (e) => { if (e.target.checked) x.off.delete(n); else x.off.add(n); view.paint(); } })), h('td', {}, state(n)), x.columns.map((c, k) => h('td', { class: c.role ? '' : 'mut', dir: 'auto' }, row[k] || ''))))))),
      x.rows.length > rows.length && me.button(t('me.pre.more', { n: x.rows.length - rows.length }), () => { x.shown = (x.shown || SOME) + 500; view.paint(); }, 'small'),
      left.length > 0 && h('div', { class: 'me-left' }, h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: x.gone ?? x.goneNow ?? false, data: { k: `gone${i}` }, onchange: (e) => { x.gone = e.target.checked; } }), h('span', {}, t(x.kind === 'exams' ? 'me.left.exams' : 'me.left.lessons', { n: left.length }))),
        h('ul', {}, left.slice(0, 12).map((o) => h('li', {}, h('bdi', {}, o.name || o.code), x.kind === 'exams' ? [me.sittingText(o.sitting), me.dayText(o.date)].filter(Boolean).map((y) => `, ${y}`).join('') : `, ${me.weekday(o.day)} ${o.from}`)))));
  }
  const usable = () => job.tables.filter((x) => x.use && x.kind !== 'none' && !lacking(x));

  async function saveAll() {
    const parts = usable().map((x) => ({ x, ...results(x) })), origin = job.source.origin || '', now = Date.now();
    let n = 0;
    await vault.edit(['courses', 'lessons', 'exams', 'meta'], (data) => {
      for (const { x, good, left } of parts) {
        const store = data[STORE[x.kind]], { rows } = T.match(x.kind, store, good.map((r) => r.rec)); // again, against what is there now
        let order = store.reduce((m, r) => Math.max(m, r.order || 0), 0);
        for (const { rec, old, state, diff } of rows) {
          n++;
          const { odd, degree, sitting, ...fields } = rec;
          if (x.kind !== 'exams') delete fields.off;
          if (old) {
            // An empty cell never wipes what is known, except where empty has a meaning.
            for (const [k, v] of Object.entries(fields)) if (v !== '' || ['grade', 'time', 'end'].includes(k)) old[k] = v;
            if (x.kind === 'exams' && state === 'changed' && diff.some((d) => ['date', 'time', 'end', 'place', 'off'].includes(d.field))) Object.assign(old, { changed: now, was: Object.fromEntries(diff.map((d) => [d.field, d.was])) });
            delete old.gone; delete old.planned;
          }
          const row = old || { id: crypto.randomUUID(), ...(x.kind === 'grades' ? { status: 'open', grade: '', degrees: [], order: ++order } : { on: true }), ...fields };
          if (x.kind !== 'timetable') row.sitting = sitting || row.sitting || '';
          row.origin = origin || row.origin || ''; row.at = now;
          if (x.kind === 'grades' && degree) {
            const rules = me.metaOf(data, 'rules'), known = rules.degrees.find((d) => d.name === degree) || rules.degrees[rules.degrees.push({ id: crypto.randomUUID(), name: degree }) - 1];
            row.degrees = [...new Set([...(row.degrees || []), known.id])];
          }
          if (!old) store.push(row);
        }
        if (x.gone ?? x.goneNow) {
          const ids = new Set(left.map((o) => o.id));
          if (x.kind === 'exams') for (const o of store) { if (ids.has(o.id)) o.gone = now; } else data.lessons = data.lessons.filter((o) => !ids.has(o.id));
        }
      }
    }).catch((e) => { MH.toast(t('me.error', { msg: e?.message || '' }), { bad: true }); throw e; });
    const to = parts[0].x.kind;
    job = null; tabs = null;
    MH.toast(t('me.saved', { n }));
    view.go(TAB[to]);
  }
  function preview() {
    const known = job.tables.filter((x) => x.use), others = job.tables.filter((x) => !x.use);
    const n = usable().reduce((s, x) => s + results(x).good.length, 0);
    return [
      me.heading(t('me.pre.title'), job.source.name ? t('me.pre.from', { name: job.source.name }) : ''),
      note && h('p', { class: 'warn', role: 'alert' }, icon('warn'), h('span', {}, note)),
      known.map((x) => tableView(x, job.tables.indexOf(x))),
      others.length > 0 && h('details', { class: 'me-others', open: !known.length }, h('summary', {}, t(known.length ? 'me.pre.others' : 'me.pre.choose', { n: others.length })), others.map((x) => tableView(x, job.tables.indexOf(x)))),
      h('div', { class: 'me-bar' }, me.button(n ? t('me.pre.save', { n }) : t('me.pre.save.none'), async (e) => { e.currentTarget.disabled = true; await saveAll().catch(() => view.paint()); }, 'primary'), me.button(t('look.cancel'), () => { job = null; note = ''; view.paint(); })),
    ];
  }

  // ----- A copy, and deleting -----
  const ROWS = {
    courses: { name: 's', code: 's', kind: 's', credits: 's', grade: 's', status: ['graded', 'pass', 'fail', 'exempt', 'open'], year: 's', term: ['', 'א', 'ב', 'קיץ', 'שנתי'], sitting: 's', group: 's', degrees: 'l', order: 'n', at: 'n', origin: 's', planned: 'b' },
    lessons: { name: 's', code: 's', kind: 's', group: 's', lecturer: 's', day: 'n', from: 's', to: 's', place: 's', year: 's', term: ['', 'א', 'ב', 'קיץ', 'שנתי'], on: 'b', at: 'n', origin: 's' },
    exams: { name: 's', code: 's', kind: 's', sitting: 's', date: 's', time: 's', end: 's', place: 's', year: 's', term: ['', 'א', 'ב', 'קיץ', 'שנתי'], on: 'b', off: 'b', note: 's', at: 'n', gone: 'n', origin: 's' },
  };
  // A file is as foreign as a page: only known fields, of the right type.
  function sane(raw) {
    if (raw?.what !== 'moodle-hoarder-personal' || !raw.data) return null;
    const out = { meta: [] }, text = (v) => R.clean(typeof v === 'string' || typeof v === 'number' ? v : '');
    for (const [store, fields] of Object.entries(ROWS)) {
      out[store] = (Array.isArray(raw.data[store]) ? raw.data[store] : []).slice(0, 5000).filter((r) => r && /^[\w-]{1,64}$/.test(r.id)).map((r) => {
        const row = { id: r.id };
        for (const [k, type] of Object.entries(fields)) if (r[k] !== undefined) row[k] = type === 's' ? text(r[k]) : type === 'n' ? Number(r[k]) || 0 : type === 'b' ? !!r[k] : type === 'l' ? (Array.isArray(r[k]) ? r[k].map(text).slice(0, 10) : []) : type.includes(r[k]) ? r[k] : type[0];
        return row;
      }).filter((r) => store !== 'lessons' || (r.day >= 0 && r.day < 7 && T.isTime(r.from) && T.isTime(r.to))).filter((r) => store !== 'exams' || D.valid(r.date));
    }
    const meta = (id) => (Array.isArray(raw.data.meta) ? raw.data.meta : []).find((m) => m?.id === id) || {}, rules = meta('rules'), sc = meta('scenarios'), terms = meta('terms'), log = meta('log');
    out.meta.push({ id: 'rules', rule: ['last', 'best', 'all'].includes(rules.rule) ? rules.rule : 'last', target: text(rules.target), scope: 'all', degrees: (Array.isArray(rules.degrees) ? rules.degrees : []).slice(0, 10).map((d) => ({ id: text(d?.id), name: text(d?.name) })).filter((d) => d.id) });
    out.meta.push({ id: 'scenarios', current: text(sc.current), list: (Array.isArray(sc.list) ? sc.list : []).slice(0, 20).map((s) => ({ id: text(s?.id), name: text(s?.name), grades: Object.fromEntries(Object.entries(s?.grades || {}).filter(([, v]) => G.gradeValue(v) != null).map(([k, v]) => [text(k), text(v)])) })).filter((s) => s.id) });
    const range = (l, more) => (Array.isArray(l) ? l : []).slice(0, 60).map(more).filter(Boolean);
    out.meta.push({ id: 'terms', current: text(terms.current), alarm: Math.min(10080, Number(terms.alarm) || 0), examAlarm: Math.min(10080, Number(terms.examAlarm) || 0), map: Object.fromEntries(Object.entries(terms.map || {}).slice(0, 30).map(([k, v]) => [text(k), {
      start: D.valid(v?.start) ? v.start : '', end: D.valid(v?.end) ? v.end : '',
      breaks: range(v?.breaks, (b) => D.valid(b?.from) && { from: b.from, to: D.valid(b.to) ? b.to : b.from, name: text(b.name) }),
      moves: range(v?.moves, (m) => D.valid(m?.date) && { lesson: text(m.lesson), date: m.date, ...(m.off ? { off: true } : { to: D.valid(m.to) ? m.to : m.date, from: T.isTime(m.from) ? m.from : '', until: T.isTime(m.until) ? m.until : '', place: text(m.place) }) }),
    }])) });
    // The numbers of calendar entries, so that a copy on another computer still updates them.
    out.meta.push({ id: 'log', events: Object.fromEntries(Object.entries(log.events || {}).filter(([k, v]) => /^(?:lesson|exam)-[\w-]+@moodle-hoarder$/.test(k) && v?.event && D.valid(v.event.date)).slice(0, 2000).map(([k, v]) => { const e = v.event, event = { uid: k, summary: text(e.summary), place: text(e.place), text: String(e.text || '').slice(0, 500), date: e.date, from: T.isTime(e.from) ? e.from : '', to: T.isTime(e.to) ? e.to : '', until: D.valid(e.until) ? e.until : '', except: range(e.except, (d) => D.valid(d) && d), alarm: Number(e.alarm) || 0, moves: range(e.moves, (m) => D.valid(m?.date) && D.valid(m.to) && T.isTime(m.from) && T.isTime(m.until) && { date: m.date, to: m.to, from: m.from, until: m.until, place: text(m.place) }), ...(e.off ? { off: true } : {}) }; return [k, { seq: Math.max(0, Math.floor(Number(v.seq)) || 0), sign: JSON.stringify(event), event }]; })) });
    return out;
  }
  async function saveCopy() {
    const data = await vault.load();
    me.download(`${t('me.copy.file')} ${me.today()}.json`, JSON.stringify({ what: 'moodle-hoarder-personal', version: 1, data }), 'application/json');
  }
  async function loadCopy(file) {
    let data = null;
    try { data = sane(JSON.parse(await file.text())); } catch {}
    if (!data) return MH.toast(t('me.copy.bad'), { bad: true });
    if (vault.STORES.some((s) => s !== 'meta' && view.data[s].length) && !(await MH.ask(t('me.copy.ask'), { yes: t('me.copy.go') }))) return null;
    await vault.edit(vault.STORES, (now) => { for (const s of vault.STORES) now[s] = data[s]; });
    MH.toast(t('me.copy.loaded'));
    return view.redraw();
  }
  function gradesCsv() {
    const words = (c) => (c.status === 'graded' ? c.grade : c.status === 'open' ? '' : t(`me.status.${c.status}`));
    const rows = [['name', 'code', 'kind', 'credits', 'grade', 'year', 'term'].map((r) => t(`me.col.${r}`)), ...view.data.courses.map((c) => [c.name, c.code, c.kind, c.credits, words(c), c.year, me.termName(c.term)])];
    me.download(`${t('me.csv.file')} ${me.today()}.csv`, R.toCsv(rows), 'text/csv');
  }
  async function deleteAll() {
    if (!(await MH.ask(t('me.wipe.ask'), { yes: t('me.wipe.go'), danger: true }))) return;
    try { await vault.wipe(); job = null; tabs = null; note = ''; MH.personal.consent(); MH.toast(t('me.wipe.done')); } catch (e) { MH.toast(t('me.error', { msg: e?.message || '' }), { bad: true }); }
  }

  // ----- The tab -----
  function sources() {
    const box = h('textarea', { class: 'field', rows: 2, placeholder: t('me.paste.here'), 'aria-label': t('me.paste.title'), data: { k: 'paste' }, onpaste: (e) => { const c = e.clipboardData, html = c.getData('text/html'), text = c.getData('text/plain'); if (html || text) { e.preventDefault(); pasted(html, text); } }, oninput: () => { read.hidden = !box.value.trim(); } });
    const read = me.button(t('me.paste.go'), () => pasted('', box.value), 'small'); read.hidden = true;
    const file = h('input', { type: 'file', accept: '.csv,.tsv,.txt,.htm,.html,.xls', hidden: true, id: 'file', onchange: () => { readFile(file.files[0]); file.value = ''; } });
    const copy = h('input', { type: 'file', accept: '.json', hidden: true, id: 'copy', onchange: () => { loadCopy(copy.files[0]); copy.value = ''; } });
    const site = h('input', { class: 'field', dir: 'ltr', placeholder: 'portal.example.ac.il', 'aria-label': t('me.site.label'), data: { k: 'site' }, onkeydown: (e) => { if (e.key === 'Enter') addSite(site.value.trim()); } });
    const card = (ic, title, ...body) => h('section', { class: 'card me-card' }, h('h2', {}, icon(ic), title), body);
    const n = view.data;
    return [
      me.heading(t('me.data.title'), t('me.data.text')),
      note && h('p', { class: 'warn', role: 'alert' }, icon('warn'), h('span', {}, note)),
      h('div', { class: 'me-cards' },
        card('open', t('me.tab.read'), h('p', { class: 'mut' }, t('me.tab.read.text')),
          tabs ? (tabs.length ? h('ul', { class: 'me-tabs' }, tabs.map((x) => h('li', {}, h('span', {}, h('b', { dir: 'auto' }, x.title), h('small', { class: 'mut', dir: 'ltr' }, x.host)), me.button(t('me.tab.go'), () => readTab(x.id, x.title), 'small')))) : h('p', {}, t('me.tab.none'))) : null,
          h('div', { class: 'acts' }, me.button(t(tabs ? 'me.tab.refresh' : 'me.tab.list'), listTabs, tabs ? 'small' : 'primary', tabs ? 'refresh' : null)),
          h('details', {}, h('summary', {}, t('me.site.title')), h('p', { class: 'mut' }, t('me.site.text')), h('div', { class: 'me-line' }, site, me.button(t('me.site.go'), () => addSite(site.value.trim())))),
        ),
        card('copy', t('me.paste.title'), h('p', { class: 'mut' }, t('me.paste.text')), box, read),
        card('upload', t('me.file.title'), h('p', { class: 'mut' }, t('me.file.text')), file, h('div', { class: 'acts' }, me.button(t('me.file.go'), () => file.click()))),
        card('edit', t('me.hand.title'), h('p', { class: 'mut' }, t('me.hand.text')), h('div', { class: 'acts' }, me.button(t('me.gr.add'), () => view.go('grades?add=1')), me.button(t('me.wk.add'), () => view.go('week?add=1')), me.button(t('me.ex.add'), () => view.go('exams?add=1')))),
      ),
      h('section', { class: 'me-keep' }, h('h2', {}, t('me.keep.title')), h('p', { class: 'mut' }, t('me.keep.text', { c: n.courses.length, l: n.lessons.length, e: n.exams.length })),
        h('div', { class: 'acts' }, me.button(t('me.copy.save'), saveCopy, '', 'down'), me.button(t('me.copy.load'), () => copy.click(), '', 'upload'), n.courses.length > 0 && me.button(t('me.csv.save'), gradesCsv, '', 'down'), copy, me.button(t('me.wipe'), deleteAll, '', 'trash'))),
    ];
  }
  // The user logs in to the portal in another tab and comes back: a fresh list.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && tabs && !job && view && /^#data/.test(location.hash) && !document.activeElement?.matches('input, textarea')) listTabs(); });
  for (const type of ['dragover', 'drop']) document.addEventListener(type, (e) => { if (!view || !/^#data/.test(location.hash) || !e.dataTransfer?.types.includes('Files')) return; e.preventDefault(); if (type === 'drop') readFile(e.dataTransfer.files[0]); });

  MH.personalTabs.push({ id: 'data', icon: 'upload', draw(v) {
    view = v;
    // From the popup: "read this page". Said once, so a reload does not repeat it.
    if (v.params.tab) { history.replaceState(null, '', '#data'); readTab(Number(v.params.tab)); return; }
    v.main.replaceChildren(...(job ? preview() : sources()).flat(3).filter(Boolean));
  } });
  MH.me.sane = sane;
})(self.MH = self.MH || {});
