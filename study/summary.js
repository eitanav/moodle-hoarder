// Tab "summaries": a summary of every lecture and one exam sheet per course.
// Address: #summary?course=<key>&item=rec|<id> | doc|<id> | sheet
// Without the local assistant it shows an outline made by counting words.
(function (MH) {
  'use strict';
  const { h, icon, send } = MH;
  const O = MH.outline;
  const RUNNING = 'mhJob_ai', QUEUE = 'mhAiQueue', SPEED = 'mhAiSpeed';
  let view = null, job = null, waiting = [], speed = null, aiOn = false;
  let shown = '';      // what the page shows now, so that a redraw does not close quotes or lose the cursor
  let edit = null;     // { note, timer } while editing
  let picked = null;   // { course, set } sources ticked for the exam sheet
  let problem = '';    // why the last request could not start
  let rules = {}, rulesOf = ''; // MH.examOptions(), and what the outlines were made with

  const inPieces = new Map(); // source ref -> { text, pieces, outline }: splitting a long lecture takes a moment
  function read(source) {
    const text = source.rec ? source.rec.text : (source.doc.pages || []).map((p) => p.text).join('\n');
    let x = inPieces.get(source.ref);
    if (x?.text !== text) inPieces.set(source.ref, x = { text, pieces: O.pieces(source) });
    return x;
  }
  const recTitle = (r) => [r.topic, r.date].filter(Boolean).join(' · ');
  const sourcesOf = (c) => [...c.recs.map((rec) => ({ ref: `rec|${rec.id}`, rec, title: recTitle(rec) })), ...c.docs.map((doc) => ({ ref: `doc|${doc.id}`, doc, title: doc.name }))];
  const anySource = (ref) => { for (const c of view.courses) { const x = sourcesOf(c).find((k) => k.ref === ref); if (x) return { ...x, course: c }; } return null; };
  // The sheet of this course; after its lectures moved here from another course, the one they came with.
  const sheetOf = (c) => noteOf(c, 'sheet', `course|${c.key}`) || c.notes.find((n) => n.kind === 'sheet');
  const noteOf = (c, kind, ref) => c.notes.find((n) => n.kind === kind && n.ref === ref);
  const errText = (code) => MH.errText(code);
  // "tombstone" at the start of a Hebrew sentence does not make it English.
  const dirOf = (text) => ((String(text).match(/[א-ת]/g) || []).length * 2 >= (String(text).match(/[a-z]/gi) || []).length ? 'rtl' : 'ltr');
  const at = (src) => (src.kind === 'doc' ? t('sum.page', { n: src.page }) : src.untimed ? t('sum.source') : MH.clock(src.start).replace(/^00:/, ''));
  const active = (kind, ref) => (job?.state === 'running' && job.kind === kind && job.ref === ref ? 'running' : job?.state === 'running' && waiting.some((x) => x.kind === kind && x.ref === ref) ? 'waiting' : '');

  // ----- Work for the assistant -----
  async function start(tasks) {
    problem = '';
    const settings = await getSettings();
    if (await MH.ai.prepare(settings).catch(() => false)) {
      const { state } = await MH.ai.status();
      problem = { 'no-permission': 'ai-off', 'no-server': 'ai-server', blocked: 'ai-blocked', 'no-model': 'ai-model' }[state] || '';
    } else problem = 'ai-off';
    if (!problem) { const r = await send({ type: 'mh-ai-add', tasks }); if (!r.ok) problem = r.error || 'other'; }
    if (problem) { shown = ''; view.redraw({ reload: false }); }
    return !problem;
  }
  const taskFor = (kind, source, course, params) => ({ kind, ref: source.ref, title: source.title, course: course.key, courseName: course.name, params, asked: Date.now() });
  const trouble = () => problem && h('p', { class: 'sm-bad', role: 'alert' }, errText(problem), ' ', h('a', { href: 'options.html#ai', target: '_blank' }, t('study.settings')));
  // Minutes for so many characters. A summary that was already made on this
  // computer says more than the short test in the settings.
  function minutes(chars) {
    const done = view.courses.flatMap((c) => c.notes).filter((n) => n.kind === 'summary' && n.data.used?.parts).sort((a, b) => b.at - a.at)[0];
    if (done && chars) return Math.max(1, Math.round(MH.ai.partCount(chars) * done.data.used.seconds / done.data.used.parts / 60));
    return chars ? MH.ai.minutes(chars, speed) : 0;
  }
  function timeText(chars) { const n = minutes(chars); return !n ? t('sum.time.unknown') : n < 100 ? t('sum.time', { n }) : t('sum.time.hours', { n: Math.round(n / 60) }); }

  // ----- Side list -----
  function drawSide(items, now) {
    const pick = (id, label, note, c, date) => h('button', { 'aria-current': String(now === id), onclick: () => view.go('summary', { course: c.key, item: id }) }, h('span', { dir: 'auto', title: [label, date].filter(Boolean).join(' · ') }, label), date && h('span', { class: 'mut num' }, date), note && h('span', { class: 'sm-have', title: t('sum.nav.ready') }, icon('check')));
    const kids = [];
    for (const c of items) {
      if (items.length > 1) kids.push(h('h2', { dir: 'auto' }, c.name));
      const sheet = sheetOf(c);
      kids.push(pick('sheet', t('sum.nav.sheet'), sheet, c), ...c.notes.filter((n) => n.kind === 'sheet' && n !== sheet).map((n) => pick(n.ref, t('sum.sheet.title', { name: n.title }), n, c)));
      if (c.recs.length) kids.push(items.length > 1 ? null : h('h2', {}, t('sum.nav.lectures')), ...c.recs.map((r) => {
        // The date only where it tells two lectures apart: there is little room.
        const twin = r.date && c.recs.filter((x) => x.topic === r.topic).length > 1;
        return pick(`rec|${r.id}`, twin && c.recs.every((x) => x.topic === r.topic) ? r.date : r.topic || recTitle(r), noteOf(c, 'summary', `rec|${r.id}`), c, twin && c.recs.some((x) => x.topic !== r.topic) ? r.date : '');
      }));
      const lost = c.notes.filter((n) => n.kind === 'summary' && !sourcesOf(c).some((x) => x.ref === n.ref));
      kids.push(...lost.map((n) => pick(n.ref, n.title, n, c)));
      if (c.docs.length && items.length === 1) kids.push(h('h2', {}, t('sum.nav.files')), ...c.docs.map((d) => pick(`doc|${d.id}`, d.name, noteOf(c, 'summary', `doc|${d.id}`), c)));
    }
    view.side.replaceChildren(h('div', { class: 'recs' }, kids));
  }

  // ----- Overview -----
  function drawEmpty() {
    view.side.replaceChildren();
    view.main.replaceChildren(MH.study.heading(t('sum.title'), t('sum.about')), MH.study.empty(t('sum.empty.title'), h('p', { class: 'mut' }, t('sum.empty.text')), h('ol', {}, [1, 2, 3].map((n) => h('li', {}, t(`sum.empty.${n}`)))),
      h('button', { class: 'btn', onclick: () => view.go('exam') }, icon('upload'), t('sum.empty.import'))));
  }
  const counts = (c) => [c.recs.length && t('sum.count.lectures', { n: c.recs.length }), c.docs.length && t('sum.count.files', { n: c.docs.length }), (() => { const n = c.notes.filter((x) => x.kind === 'summary').length; return n && t('sum.count.ready', { n }); })()].filter(Boolean).join(' · ');
  function drawCourses() {
    view.main.replaceChildren(MH.study.heading(t('sum.title'), t('sum.about')), h('ul', { class: 'sm-list' }, view.courses.filter(useful).map((c) => h('li', {}, h('a', { href: `#summary?course=${encodeURIComponent(c.key)}` }, h('strong', { dir: 'auto' }, c.name), h('span', { class: 'mut' }, counts(c)))))));
  }
  const useful = (c) => c.recs.length || c.docs.length || c.notes.some((n) => n.kind === 'summary' || n.kind === 'sheet');
  function drawCourse(c) {
    const all = sourcesOf(c), left = c.recs.map((rec) => all.find((x) => x.rec === rec)).filter((x) => !noteOf(c, 'summary', x.ref) && !active('summary', x.ref));
    const chars = left.reduce((n, x) => n + x.rec.text.length * 0.7, 0); // cue times are not text
    const row = (x) => {
      const state = active('summary', x.ref) ? 'sum.waiting' : noteOf(c, 'summary', x.ref) ? 'sum.state.ready' : 'sum.state.none';
      return h('li', {}, h('a', { href: `#summary?course=${encodeURIComponent(c.key)}&item=${encodeURIComponent(x.ref)}` }, h('strong', { dir: 'auto' }, x.title), h('span', { class: `mut ${state === 'sum.state.ready' ? 'sm-ok' : ''}` }, t(state))));
    };
    view.main.replaceChildren(MH.study.heading(c.name, t('sum.about')), trouble() || '',
      h('a', { class: 'sm-card', href: `#summary?course=${encodeURIComponent(c.key)}&item=sheet` }, h('strong', {}, t('sum.nav.sheet')), h('span', { class: 'mut' }, t('sum.sheet.about'))),
      aiOn && left.length ? h('div', { class: 'sm-all' }, h('button', { class: 'btn primary', onclick: async (e) => { e.currentTarget.disabled = true; await start(left.map((x) => taskFor('summary', x, c))); view.redraw({ reload: false }); } }, icon('spark'), t('sum.all', { n: left.length })), h('p', { class: 'mut' }, timeText(chars))) : '',
      h('ul', { class: 'sm-list' }, all.map(row)));
  }

  // ----- One summary on the page -----
  // Where a sentence came from: the words themselves, and a link to that
  // moment of the recording.
  function quote(src, text) {
    const own = anySource(`${src.kind}|${src.id}`);
    if (!own) return h('div', { class: 'sm-quote' }, h('p', { class: 'mut' }, t('sum.source.gone')));
    const { pieces } = read(own);
    let i = src.kind === 'doc' || src.untimed ? pieces.indexOf(MH.library.locate(text, pieces.filter((p) => src.kind !== 'doc' || p.src.page === src.page), { least: 0 })) : pieces.findLastIndex((p) => p.src.start <= src.start + 0.5);
    if (i < 0) i = Math.max(0, pieces.findIndex((p) => src.kind === 'doc' && p.src.page === src.page));
    const url = own.rec && MH.momentUrl(own.rec, src.start);
    const some = pieces.slice(Math.max(0, i - 1), i + 2).filter((p) => src.kind !== 'doc' || p.src.page === src.page);
    return h('div', { class: 'sm-quote' }, some.map((p) => h('p', { dir: dirOf(p.text), class: p === pieces[i] ? '' : 'mut' }, p.text)),
      url && h('a', { href: url, target: '_blank' }, t(own.rec.startEpoch ? 'hl.open.moment' : 'hl.open.recording')));
  }
  function chip(src, text) {
    const label = src.kind === 'doc' ? t('sum.at.page', { n: src.page }) : t('sum.at', { time: at(src) });
    const b = h('button', { class: 'sm-at num', type: 'button', title: label, 'aria-label': label, 'aria-expanded': 'false', contenteditable: 'false' }, at(src));
    b.onclick = () => {
      const open = b.getAttribute('aria-expanded') === 'true', host = b.closest('.sm-item');
      b.setAttribute('aria-expanded', String(!open));
      if (open) host.querySelector(':scope > .sm-quote')?.remove(); else host.append(quote(src, text));
    };
    return b;
  }
  // `path` = where the text is inside note.data, so an edit goes back there.
  const field = (tag, text, path) => h(tag, { dir: dirOf(text), data: { path: JSON.stringify(path) } }, text);
  function item(tag, x, path, key = 'text', ...before) {
    return h(tag, { class: 'sm-item', data: { item: JSON.stringify(path) } }, h('div', { class: 'sm-line' }, h('div', { class: 'sm-body', dir: dirOf(x[key] || t('sum.title')) }, before, field('span', x[key], [...path, key])), x.src && chip(x.src, x[key])));
  }
  // Notes of an older version do not say how sure it was.
  function hintTag(x) {
    if (x.category !== 'skip') return x.certainty && x.certainty !== 'definite' ? t(`ex.sure.${x.certainty}`) : '';
    const sure = MH.sureness(x);
    return sure === 'negative' ? t('sum.exam.skip') : t(`ex.sure.${sure}`); // "probably not" is not "not"
  }
  function examBlock(list) {
    if (!list?.length) return null;
    return h('div', { class: 'sm-exam' }, h('h3', {}, t('sum.exam')), h('p', { class: 'mut', dir: 'auto' }, t('sum.exam.note')), h('ul', {}, list.map((x) => h('li', { class: `sm-item ${x.category}` }, h('div', { class: 'sm-line' }, h('div', { class: 'sm-body', dir: dirOf(x.text) }, hintTag(x) && h('span', { class: 'tag' }, hintTag(x)), ' ', `"${x.text}"`), chip(x.src, x.text))))));
  }
  function section(x, path, extra) {
    const group = (key, title, make) => (x[key]?.length ? h('div', { class: `sm-group sm-${key}` }, h('h3', {}, t(title)), make(x[key])) : null);
    const lines = (key) => (all) => h('ul', {}, all.map((k, i) => item('li', k, [...path, key, i])));
    return h('section', { class: 'sm-sec' }, h('div', { class: 'sm-head' }, field('h2', x.title, [...path, 'title']), extra),
      x.from?.length > 1 || x.from && !x.src ? h('p', { class: 'sm-from mut', dir: 'auto' }, `${t('sum.from')}: ${[...new Set(x.from.map((k) => `\u2068${k.title}\u2069`))].join(', ')}`) : null,
      h('ul', { class: 'sm-points' }, x.points.map((k, i) => item('li', k, [...path, 'points', i]))),
      h('button', { class: 'btn small quiet sm-add', type: 'button', onclick: (e) => addLine(e, path) }, icon('plus'), t('sum.edit.add')),
      group('terms', 'sum.terms', (all) => h('dl', {}, all.map((k, i) => h('div', { class: 'sm-item', data: { item: JSON.stringify([...path, 'terms', i]) } }, h('div', { class: 'sm-line' }, h('div', { class: 'sm-body', dir: dirOf(`${k.term} ${k.text}`) }, field('dt', k.term, [...path, 'terms', i, 'term']), field('dd', k.text, [...path, 'terms', i, 'text'])), k.src && chip(k.src, `${k.term} ${k.text}`)))))),
      group('examples', 'sum.examples', lines('examples')),
      examBlock(x.exam),
      x.questions?.length ? (x.questions[0].q ? group('questions', 'sum.likely', (all) => h('ul', {}, all.map((k, i) => item('li', k, [...path, 'questions', i], 'a', field('strong', k.q, [...path, 'questions', i, 'q']))))) : group('questions', 'sum.questions', lines('questions'))) : null);
  }
  function paper(note) {
    const d = note.data, rows = d.sections || d.topics || [], name = d.sections ? 'sections' : 'topics';
    // Direction by the material, not by the interface: bullets and terms of a
    // Hebrew lecture stay on the right also in English.
    return h('div', { class: 'sm-paper', dir: dirOf(`${rows.map((x) => [x.title, ...x.points.map((k) => k.text)].join(' ')).join(' ')}`) }, d.brief && h('p', { class: 'sm-brief', dir: dirOf(d.brief), data: { path: '["brief"]' } }, d.brief),
      rows.length > 3 && h('nav', { class: 'sm-toc' }, h('ol', {}, rows.map((x, i) => h('li', {}, h('a', { href: '#', dir: 'auto', onclick: (e) => { e.preventDefault(); view.main.querySelectorAll('.sm-sec')[i]?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, x.title))))),
      rows.map((x, i) => section(x, [name, i], x.src && chip2(x.src))));
  }
  // Start and end of a part. Not a button: there is nothing single to quote.
  const chip2 = (src) => h('span', { class: 'sm-range mut num', dir: 'ltr' }, src.kind === 'doc' ? (src.to && src.to !== src.page ? `${src.page}-${src.to}` : String(src.page)) : src.untimed ? '' : `${at(src)} - ${at({ ...src, start: src.end })}`);

  function outlineView(source, course) {
    const x = read(source);
    x.outline = x.outline || O.outline(source, course.recs.filter((r) => r !== source.rec).map((r) => r.text), rules);
    if (!x.outline.length || x.text.length < 200) return h('p', { class: 'mut' }, t('sum.outline.short'));
    return h('div', { class: 'sm-paper', dir: dirOf(x.text) }, x.outline.map((s) => h('section', { class: 'sm-sec sm-outline' }, h('div', { class: 'sm-head' }, h('h2', { dir: 'auto' }, s.title || at(s.src)), chip2(s.src)),
      s.lead && h('div', { class: 'sm-item' }, h('div', { class: 'sm-line' }, h('div', { class: 'sm-body', dir: dirOf(s.lead.text) }, `"${s.lead.text}"`), chip(s.lead.src, s.lead.text))),
      s.terms.length ? h('p', { class: 'sm-words', dir: 'auto' }, s.terms.map((w) => h('span', { class: 'tag' }, w))) : null, examBlock(s.exam))));
  }
  const invite = (text) => h('div', { class: 'sm-invite' }, h('p', {}, text), h('a', { class: 'btn primary', href: 'options.html#ai', target: '_blank' }, icon('spark'), t('sum.off.btn')));

  // ----- Buttons of a finished summary -----
  function actions(note, again) {
    const copy = h('button', { class: 'btn', onclick: async () => { await navigator.clipboard.writeText(toMarkdown(note, { links: false })); copy.lastChild.textContent = t('sum.copied'); setTimeout(() => { copy.lastChild.textContent = t('sum.copy'); }, 1500); } }, icon('copy'), h('span', {}, t('sum.copy')));
    const name = MH.sanitizeFilename(note.kind === 'sheet' ? t('sum.sheet.title', { name: note.title }).replace(/[\u2068\u2069]/g, '') : note.title);
    const menu = h('button', { class: 'btn', id: 'sm-save', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => MH.menu(menu, [
      { label: t('sum.save.print'), run: () => print() },
      { label: t('sum.save.html'), run: () => MH.study.save(`${name}.html`, toHtml(note), 'text/html') },
      { label: t('sum.save.md'), run: () => MH.study.save(`${name}.md`, toMarkdown(note), 'text/markdown') },
    ]) }, icon('down'), t('sum.save'));
    const editing = h('button', { class: 'btn', id: 'sm-edit', 'aria-pressed': 'false', onclick: () => (edit ? stopEdit() : startEdit(note)) }, icon('edit'), h('span', {}, t('sum.edit')));
    return [copy, menu, editing, h('button', { class: 'btn', onclick: again }, icon('refresh'), t(note.kind === 'sheet' ? 'sum.sheet.again' : 'sum.again')),
      h('button', { class: 'btn icon', title: t('sum.delete'), 'aria-label': t('sum.delete'), onclick: async () => { if (!(await MH.ask(t('sum.delete.confirm'), { yes: t('look.delete'), danger: true }))) return; await MH.idb.del('notes', note.id); shown = ''; view.redraw(); } }, icon('trash'))];
  }
  const madeBy = (note) => h('p', { class: 'sm-made mut' }, t('sum.made', { model: note.model || '' }), note.data.edited ? ` ${t('sum.made.edited')}.` : '');

  // ----- Editing by hand -----
  const reach = (data, path) => path.reduce((x, k) => x?.[k], data);
  function startEdit(note) {
    edit = { note, timer: 0, changed: false };
    const main = view.main;
    main.classList.add('sm-editing');
    for (const el of main.querySelectorAll('[data-path]')) { el.setAttribute('contenteditable', 'plaintext-only'); el.setAttribute('role', 'textbox'); }
    for (const el of main.querySelectorAll('[data-item]')) el.querySelector('.sm-line').append(remover(el));
    const b = main.querySelector('#sm-edit'); b.setAttribute('aria-pressed', 'true'); b.lastChild.textContent = t('sum.edit.done'); b.classList.add('primary');
    main.querySelector('.sm-made')?.after(h('p', { class: 'sm-hint', role: 'status' }, t('sum.edit.hint')));
    main.addEventListener('input', onInput);
  }
  const remover = (el) => h('button', { class: 'btn icon sm-x', type: 'button', title: t('sum.edit.remove'), 'aria-label': t('sum.edit.remove'), onclick: () => { el.dataset.gone = '1'; el.hidden = true; edit.changed = true; store(); } }, icon('x'));
  function onInput() { clearTimeout(edit?.timer); if (edit) edit.changed = true; if (edit) edit.timer = setTimeout(store, 500); }
  // The page is the truth while editing: read everything back at once, so
  // that removed and added lines need no bookkeeping.
  async function store() {
    if (!edit?.changed) return;
    clearTimeout(edit.timer); edit.timer = 0;
    const { note } = edit, data = structuredClone(note.data), main = view.main;
    for (const el of main.querySelectorAll('[data-path]')) { const path = JSON.parse(el.dataset.path), owner = reach(data, path.slice(0, -1)); if (owner) owner[path.at(-1)] = MH.squash(el.textContent); }
    const gone = new Set([...main.querySelectorAll('[data-item][data-gone]')].map((el) => el.dataset.item));
    for (const [name, rows] of Object.entries(data)) if (Array.isArray(rows)) rows.forEach((x, i) => { for (const key of ['points', 'terms', 'examples', 'questions']) if (x?.[key]) x[key] = x[key].filter((k, n) => !gone.has(JSON.stringify([name, i, key, n])) && (k.text || k.a || k.term || k.q)); });
    // `note.data` keeps its order until editing ends; only the stored copy shrinks.
    await MH.idb.put('notes', { ...note, data: { ...data, edited: Date.now() } });
  }
  function addLine(e, path) {
    const list = e.currentTarget.previousElementSibling, rows = reach(edit.note.data, [...path, 'points']);
    rows.push({ text: '' });
    const el = item('li', { text: '' }, [...path, 'points', rows.length - 1]), span = el.querySelector('[data-path]');
    span.setAttribute('contenteditable', 'plaintext-only'); span.setAttribute('role', 'textbox');
    el.querySelector('.sm-line').append(remover(el));
    list.append(el); span.focus();
  }
  async function stopEdit({ redraw = true } = {}) {
    if (!edit) return;
    await store();
    edit = null; shown = '';
    view.main.classList.remove('sm-editing'); view.main.removeEventListener('input', onInput);
    if (redraw) await view.redraw();
  }
  addEventListener('pagehide', () => { if (edit?.timer) store(); });
  // Asked before a new version replaces a text; what was typed a moment ago counts too.
  async function mayReplace(note) {
    if (edit) await stopEdit();
    const now = note && await MH.idb.get('notes', note.id);
    return !now?.data.edited || MH.ask(t('sum.again.confirm'), { yes: t('sum.again') });
  }

  // ----- Files -----
  function plain(note) {
    const d = note.data, rows = d.sections || d.topics || [];
    return { title: note.kind === 'sheet' ? t('sum.sheet.title', { name: note.title }).replace(/[\u2068\u2069]/g, '') : note.title, brief: d.brief || '', rows };
  }
  function place(src) {
    const own = src && anySource(`${src.kind}|${src.id}`);
    return src ? { text: at(src), url: own?.rec ? MH.momentUrl(own.rec, src.start) : '' } : null;
  }
  function toMarkdown(note, { links = true } = {}) {
    const { title, brief, rows } = plain(note);
    const ref = (x) => { const p = links && place(x.src); return p ? (/^https:/.test(p.url) ? ` ([${p.text}](${p.url.replace(/[()\s]/g, encodeURIComponent)}))` : ` (${p.text})`) : ''; };
    // Text from a transcript must not become a heading or a link by accident.
    const md = (x) => String(x || '').replace(/([\\`*_[\]<>#|])/g, links ? '\\$1' : '$1');
    const out = [`# ${md(title)}`, ''];
    if (brief) out.push(md(brief), '');
    for (const x of rows) {
      out.push(`## ${md(x.title)}`, '', ...x.points.map((k) => `- ${md(k.text)}${ref(k)}`), '');
      if (x.terms?.length) out.push(`### ${t('sum.terms')}`, '', ...x.terms.map((k) => `- **${md(k.term)}**: ${md(k.text)}${ref(k)}`), '');
      if (x.examples?.length) out.push(`### ${t('sum.examples')}`, '', ...x.examples.map((k) => `- ${md(k.text)}${ref(k)}`), '');
      if (x.exam?.length) out.push(`### ${t('sum.exam')}`, '', `_${t('sum.exam.note')}_`, '', ...x.exam.map((k) => `- ${hintTag(k) ? `(${hintTag(k)}) ` : ''}"${md(k.text)}"${ref(k)}`), '');
      if (x.questions?.length) out.push(`### ${t(x.questions[0].q ? 'sum.likely' : 'sum.questions')}`, '', ...x.questions.map((k) => (k.q ? `- **${md(k.q)}** ${md(k.a)}${ref(k)}` : `- ${md(k.text)}${ref(k)}`)), '');
    }
    out.push(`_${t('sum.made', { model: md(note.model) }).replace(/[\u2068\u2069]/g, '')}_`, '');
    return out.join('\n');
  }
  function toHtml(note) {
    const esc = MH.escapeHtml, { title, brief, rows } = plain(note), lang = document.documentElement.lang;
    const ref = (x) => { const p = place(x.src); return p ? ` <small>${/^https:/.test(p.url) ? `<a href="${esc(p.url)}">${esc(p.text)}</a>` : esc(p.text)}</small>` : ''; };
    const list = (key, all, one) => (all?.length ? `<h3>${esc(t(key))}</h3><ul>${all.map((k) => `<li>${one(k)}${ref(k)}</li>`).join('')}</ul>` : '');
    const body = rows.map((x) => `<section><h2 dir="auto">${esc(x.title)}</h2><ul>${x.points.map((k) => `<li>${esc(k.text)}${ref(k)}</li>`).join('')}</ul>${list('sum.terms', x.terms, (k) => `<b>${esc(k.term)}</b>: ${esc(k.text)}`)}${list('sum.examples', x.examples, (k) => esc(k.text))}${x.exam?.length ? `<div class="exam">${list('sum.exam', x.exam, (k) => `${hintTag(k) ? `<i>${esc(hintTag(k))}:</i> ` : ''}"${esc(k.text)}"`)}<p class="n">${esc(t('sum.exam.note'))}</p></div>` : ''}${list(x.questions?.[0]?.q ? 'sum.likely' : 'sum.questions', x.questions, (k) => (k.q ? `<b>${esc(k.q)}</b> ${esc(k.a)}` : esc(k.text)))}</section>`).join('');
    return `<!doctype html><html lang="${lang}" dir="${lang === 'he' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${MH.campus.sheet(document.documentElement.dataset.campus)}*{box-sizing:border-box}html{border-top:3px solid var(--brand-mark);background:var(--bg-canvas)}body{max-width:780px;margin:0 auto;padding:24px 20px 64px;font:15px/1.65 Rubik,Heebo,"Segoe UI Variable","Segoe UI",-apple-system,"Arial Hebrew",system-ui,sans-serif;color:var(--text-primary)}h1{margin:0 0 8px;font-size:22px;font-weight:650;line-height:1.35}h2{margin:28px 0 8px;padding-bottom:4px;font-size:17px;font-weight:600;border-bottom:1px solid var(--border-default)}h3{margin:14px 0 2px;font-size:14px;font-weight:600;color:var(--text-secondary)}ul{margin:0;padding-inline-start:22px}li{margin:4px 0;break-inside:avoid}h2,h3{break-after:avoid}small{color:var(--text-muted);font-size:12px;white-space:nowrap}a{color:var(--accent-text);text-underline-offset:3px}:focus-visible{outline:2px solid var(--focus-ring);outline-offset:2px}.exam{margin:12px 0;padding:4px 14px 10px;border:1px solid var(--status-warn-border);border-inline-start:3px solid var(--status-warn-solid);border-radius:10px;background:var(--status-warn-bg);print-color-adjust:exact}.n{margin-top:30px;font-size:13px;color:var(--text-muted)}.exam .n{margin:6px 0 0}@media print{html{border:0;background:none}body{max-width:none;padding:0;font-size:11pt}}</style></head><body><h1 dir="auto">${esc(title)}</h1>${brief ? `<p>${esc(brief)}</p>` : ''}${body}<p class="n">${esc(t('sum.made', { model: note.model || '' }))}</p></body></html>`;
  }

  // ----- A lecture or a file -----
  // Runs from the draft while the work goes on, and after it stopped half way.
  const draftOf = (kind, ref) => MH.idb.get('notes', `draft|${kind}|${ref}`);
  const stoppedBar = (draft, again) => h('div', { class: 'sm-bar' }, h('p', {}, t('sum.stopped', { i: (draft.data.sections || draft.data.topics).length, n: draft.data.of })), h('button', { class: 'btn small primary', onclick: again }, t('job.resume')),
    h('button', { class: 'btn small', onclick: async () => { await MH.idb.del('notes', draft.id); await MH.idb.deleteByIndex('notes', 'ref', `step|${draft.id.slice(6)}|`); shown = ''; view.redraw(); } }, t('sum.stopped.drop')));
  const busyBar = (how, key) => h('div', { class: 'sm-bar', role: 'status' }, h('p', {}, t(how === 'waiting' ? 'sum.waiting' : key)), h('div', { class: 'bar wait' }, h('i')));

  async function drawSource(source, course, ref) {
    const note = noteOf(course, 'summary', ref) || await MH.idb.get('notes', `summary|${ref}`), how = active('summary', ref), draft = await draftOf('summary', ref);
    if (!view.current() || edit) return;
    // Nothing new to show: leave the page, with its open quotes, alone.
    const stamp = JSON.stringify([ref, note?.at, note?.data.edited, how, draft?.at, aiOn, problem, document.documentElement.lang, source?.rec?.text.length]);
    if (stamp === shown) return;
    const same = shown && JSON.parse(shown)[0] === ref, top = scrollY;
    shown = stamp;
    const go = async (e) => { const btn = e?.currentTarget; if (!(await mayReplace(note))) return; if (btn) btn.disabled = true; await start([taskFor('summary', source, course)]); };
    const title = source ? (source.rec ? source.rec.topic : source.doc.name) : note?.title || '';
    const part = draft && (how || !note) ? draft : null;
    const kids = [MH.study.heading(title, source?.rec?.date || '', ...(note && !part ? actions(note, source ? go : null).filter((_, i) => source || i !== 3) : []))];
    if (trouble()) kids.push(trouble());
    if (how) kids.push(busyBar(how, 'sum.running'));
    if (part) kids.push(!how && stoppedBar(part, go), paper(part));
    else if (note) kids.push(madeBy(note), paper(note), source && next(source, course));
    if (!note && !part && source) {
      if (!aiOn) kids.push(invite(t('sum.off')));
      else if (!how) kids.push(h('div', { class: 'sm-all' }, h('button', { class: 'btn primary', id: 'sm-make', onclick: go }, icon('spark'), t('sum.make')), h('p', { class: 'mut' }, timeText(read(source).pieces.reduce((n, p) => n + p.text.length, 0)))), h('p', { class: 'mut sm-made' }, t('sum.outline.note')));
      kids.push(outlineView(source, course));
    }
    view.main.replaceChildren(...kids.flat(3).filter(Boolean));
    scrollTo(0, same ? top : 0);
  }
  function next(source, course) {
    if (!aiOn) return null;
    const add = (kind) => async (e) => { const b = e.currentTarget; b.disabled = true; if (await start([taskFor(kind, source, course)])) b.closest('.sm-next').append(h('p', { class: 'mut', role: 'status' }, t('sum.next.added'))); };
    return h('div', { class: 'sm-next' }, h('h2', {}, t('sum.next')), h('div', { class: 'acts' }, h('button', { class: 'btn', onclick: add('cards') }, icon('cards'), t('sum.next.cards')), h('button', { class: 'btn', onclick: add('quiz') }, icon('quiz'), t('sum.next.quiz'))));
  }

  // ----- Exam sheet -----
  function chooser(course, note, how) {
    const all = sourcesOf(course), had = note?.data.sources?.map((x) => x.ref);
    if (picked?.course !== course.key) picked = { course: course.key, set: new Set(had || all.filter((x) => x.rec || all.length <= 12).map((x) => x.ref)) };
    const info = h('p', { class: 'mut', role: 'status' });
    const tell = () => {
      const some = all.filter((x) => picked.set.has(x.ref)), size = (x) => read(x).pieces.reduce((n, p) => n + p.text.length, 0);
      const chars = some.filter((x) => !noteOf(course, 'summary', x.ref)).reduce((n, x) => n + size(x), 0), total = some.reduce((n, x) => n + size(x), 0);
      info.textContent = some.length ? timeText(chars + total * 0.35) : t('sum.sheet.none');
      go.disabled = !some.length;
    };
    const go = h('button', { class: 'btn primary', id: 'sm-sheet', onclick: async () => {
      if (note?.ref === `course|${course.key}` && !(await mayReplace(note))) return;
      go.disabled = true;
      const ids = (kind) => all.filter((x) => x[kind] && picked.set.has(x.ref)).map((x) => x[kind].id);
      await start([taskFor('sheet', { ref: `course|${course.key}`, title: t('sum.nav.sheet') }, course, { recs: ids('rec'), docs: ids('doc') })]);
    } }, icon('spark'), t(note ? 'sum.sheet.again' : 'sum.sheet.make'));
    const box = (x) => h('label', {}, h('input', { type: 'checkbox', checked: picked.set.has(x.ref), onchange: (e) => { picked.set[e.target.checked ? 'add' : 'delete'](x.ref); tell(); } }), h('span', { dir: 'auto' }, x.title));
    tell();
    return h('details', { class: 'sm-choose', open: !note && !how }, h('summary', {}, t('sum.sheet.choose')), h('div', { class: 'sm-boxes' }, all.map(box)),
      !course.docs.length && h('p', { class: 'mut' }, t('sum.sheet.nofiles')), h('div', { class: 'sm-all' }, go, info));
  }
  // Without the assistant: the terms of the course and every exam moment.
  function plainSheet(course) {
    const texts = course.recs.map((r) => read({ ref: `rec|${r.id}`, rec: r }).pieces.map((p) => p.text).join('\n'));
    const keys = texts.length ? O.terms(texts, { limit: 24 }) : [];
    const exam = course.recs.map((r) => [r, O.moments(r, rules)]).filter(([, x]) => x.length);
    return [keys.length ? h('section', { class: 'sm-sec' }, h('h2', {}, t('sum.sheet.terms')), h('p', { class: 'sm-words', dir: 'auto' }, keys.map((k) => h('span', { class: 'tag' }, k.name)))) : null,
      exam.length ? exam.map(([r, x]) => h('section', { class: 'sm-sec' }, h('h2', { dir: 'auto' }, recTitle(r)), examBlock(x))) : h('p', { class: 'mut' }, t('sum.sheet.noexam'))];
  }
  async function drawSheet(course, other = '') {
    const ref = other || `course|${course.key}`, note = other ? noteOf(course, 'sheet', other) : sheetOf(course), how = active('sheet', ref), draft = await draftOf('sheet', ref);
    if (!view.current() || edit) return;
    const stamp = JSON.stringify([`${ref} sheet`, note?.at, note?.data.edited, how, draft?.at, aiOn, problem, document.documentElement.lang, course.recs.length, course.docs.length]);
    if (stamp === shown) return;
    const same = shown && JSON.parse(shown)[0] === `${ref} sheet`, top = scrollY;
    shown = stamp;
    const part = draft && (how || !note) ? draft : null;
    const again = () => { const d = view.main.querySelector('.sm-choose'); d.open = true; d.scrollIntoView({ block: 'nearest' }); d.querySelector('#sm-sheet').focus(); };
    const kids = [MH.study.heading(t('sum.sheet.title', { name: other ? note.title : course.name }), t('sum.sheet.about'), ...(note && !part ? actions(note, again).filter((_, i) => !other || i !== 3) : [])), trouble()];
    if (how) kids.push(busyBar(how, 'sum.sheet.running'));
    else if (part) kids.push(stoppedBar(part, () => view.main.querySelector('#sm-sheet').click()));
    if (aiOn && !how && !other) kids.push(chooser(course, note, how));
    if (part) kids.push(paper(part)); else if (note) kids.push(madeBy(note), paper(note));
    if (!note && !part) kids.push(!aiOn && invite(t('sum.sheet.off')), plainSheet(course));
    view.main.replaceChildren(...kids.flat(3).filter(Boolean));
    scrollTo(0, same ? top : 0);
  }

  // ----- Frame -----
  // Parts arrive while the page is open; the job record says when.
  async function onStore(c, area) {
    if (area !== 'local' || (!c[RUNNING] && !c[QUEUE])) return;
    if (c[RUNNING]) job = c[RUNNING].newValue;
    if (c[QUEUE]) waiting = c[QUEUE].newValue?.tasks || [];
    const was = c[RUNNING]?.oldValue, now = c[RUNNING]?.newValue;
    if (edit || (was && now && was.state === now.state && was.step === now.step && was.ref === now.ref && !c[QUEUE])) return;
    if (view?.current()) view.redraw({ reload: was?.ref !== now?.ref });
  }

  async function draw(v) {
    view = v;
    const course = v.course || (v.courses.filter(useful).length === 1 ? v.courses.find(useful) : null);
    const [settings, store, exam] = await Promise.all([getSettings(), chrome.storage.local.get([RUNNING, QUEUE, SPEED]), MH.examOptions()]);
    if (!v.current()) return;
    const sign = `${exam.smart}|${exam.learned?.at || 0}`;
    if (sign !== rulesOf) { rules = exam; rulesOf = sign; for (const x of inPieces.values()) x.outline = null; }
    aiOn = settings.aiEnabled; job = store[RUNNING] || null; waiting = store[QUEUE]?.tasks || []; speed = store[SPEED] || null;
    if (!chrome.storage.onChanged.hasListener(onStore)) chrome.storage.onChanged.addListener(onStore);
    const wanted = v.params.item || '';
    if (edit && edit.note.ref !== (wanted === 'sheet' ? course && sheetOf(course)?.ref : wanted)) await stopEdit({ redraw: false });
    if (edit) return;
    if (!v.courses.some(useful)) { shown = ''; return drawEmpty(); }
    drawSide(course ? [course] : v.courses.filter(useful), wanted);
    if (wanted === 'sheet' && course) return drawSheet(course);
    if (course && noteOf(course, 'sheet', wanted)) return drawSheet(course, wanted);
    if (/^(?:rec|doc)\|/.test(wanted)) {
      const own = anySource(wanted), home = own?.course || v.courses.find((c) => noteOf(c, 'summary', wanted));
      if (home) return drawSource(own, home, wanted);
    }
    shown = '';
    if (course) drawCourse(course); else drawCourses();
  }

  (MH.studyTabs = MH.studyTabs || []).push({
    id: 'summary', icon: 'text', draw,
    leave() { if (edit) stopEdit({ redraw: false }); shown = ''; problem = ''; chrome.storage.onChanged.removeListener(onStore); },
  });
})(self.MH = self.MH || {});
