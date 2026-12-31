// Tab "flashcards": what is due today, learning, approving what the model
// wrote, the list of all cards, and how it goes. Quizzes: study/quiz.js.
// Address: #cards?course=<key>&view=learn|waiting|list|stars|quiz|stats
// When a card is due is decided in lib/srs.js; every write goes through
// lib/deck.js, one card at a time and at once, so closing the tab in the middle
// loses nothing.
(function (MH) {
  'use strict';
  const { h, icon, srs: S, deck: D, anki: A } = MH;
  const ROWS = 100, MORE = 10;   // drawn at once; new cards added on request
  const HARD = 4;                // forgotten so many times: better rewritten
  let view = null, settings = null;
  let shown = '';                // the page on screen, so that a redraw knows it is the same
  let notice = null;             // { text, undo } a line above the page about what was just done
  let sit = null;                // the sitting: { key, day, list, learning, card, open, total }
  let undo = [];                 // functions that take back the last things done on this page
  let query = '', filter = 'all', limit = ROWS;
  const extra = new Map();       // course key -> new cards today, where the user asked for more
  const $ = (id) => document.getElementById(id);

  // ----- Data -----
  const own = () => (view.course ? [view.course] : view.courses);
  const cards = () => own().flatMap((c) => c.cards);
  const perDay = (c) => { const x = extra.get(c.key); return x?.day === S.dayOf(Date.now()) ? Math.max(x.n, settings.cardsPerDay) : settings.cardsPerDay; };
  const plans = () => own().filter((c) => c.cards.length).map((c) => ({ course: c, ...S.plan(c.cards, { perDay: perDay(c) }) }));
  const sum = (list, fn) => list.reduce((n, x) => n + fn(x), 0);
  // A second run of the model writes the same questions again. What was approved
  // before does not come back for approval.
  const waiting = () => { const known = new Set(cards().map((c) => c.made)); return cards().filter((c) => S.waiting(c) && !known.has(c.id)); };
  // What study.js holds in memory follows every write, because going from one
  // page of the tab to another does not read the database again.
  function put(row) { for (const c of view.courses) { const i = c.cards.findIndex((x) => x.id === row.id); if (i >= 0) { c.cards[i] = row; return; } } (view.courses.find((c) => c.key === row.course) || {}).cards?.push(row); }
  function drop(id) { for (const c of view.courses) { const i = c.cards.findIndex((x) => x.id === id); if (i >= 0) { c.cards.splice(i, 1); return; } } }
  const failed = (e) => { console.warn('[MH] cards:', e?.message || e); MH.toast(t('cd.failed'), { bad: true }); };
  const go = (page, more) => view.go('cards', { course: view.course?.key, view: page, ...more });

  const inDays = (n) => (n < 31 ? t('cd.in.days', { n }) : n < 365 ? t('cd.in.months', { n: Math.round(n / 30.4) }) : t('cd.in.years', { n: Math.round(n / 36.5) / 10 }));
  const dirOf = (s) => (A.isRtl(s) ? 'rtl' : /[a-z]/i.test(s) ? 'ltr' : 'auto');
  const say = (tag, cls, s) => h(tag, { class: cls, dir: dirOf(s) }, s);

  // ----- Where a card is from -----
  function sourceOf(src) {
    if (!src) return null;
    for (const c of view.courses) {
      const rec = src.kind === 'rec' && c.recs.find((r) => r.id === src.id);
      if (rec) return { rec, name: [rec.topic, rec.date].filter(Boolean).join(' · '), at: src.untimed ? '' : MH.clock(src.start).replace(/^00:/, ''), url: MH.momentUrl(rec, src.start || 0) };
      const doc = src.kind === 'doc' && c.docs.find((d) => d.id === src.id);
      if (doc) return { doc, name: doc.name, at: src.page ? t('cd.page', { n: src.page }) : '', url: doc.url ? doc.url.split('#')[0] + (doc.type === 'pdf' ? `#page=${src.page}` : '') : '' };
    }
    return null;
  }
  const label = (x) => [x.name, x.at].filter(Boolean).join(', ');
  // Opens in place, so that a look at the source does not end the sitting.
  function sourceBlock(card) {
    const { src } = card, x = sourceOf(src);
    if (!src) return null;
    if (!x) return h('p', { class: 'mut cd-gone' }, t('cd.source.gone'));
    const box = h('details', { class: 'cd-src', ontoggle: () => {
      if (!box.open || box.children.length > 1) return;
      const link = (href, text) => h('a', { href, target: href.startsWith('#') ? null : '_blank' }, text);
      let quote = '', inside = null;
      if (x.rec) {
        const cues = MH.parseTranscript(x.rec.text), some = cues.filter((q) => q.end > src.start && q.start < Math.max(src.end || 0, src.start + 1));
        quote = some.map((q) => q.text).join(' ');
        if (some.length) inside = link(`#exam?${new URLSearchParams({ ...(view.course ? { course: view.course.key } : {}), rec: x.rec.id, q: some[0].text.split(' ', 4).join(' ') })}`, t('cd.source.more'));
      } else {
        const list = MH.library.passages({ docs: [{ ...x.doc, pages: (x.doc.pages || []).filter((p) => p.n === src.page) }] });
        quote = (MH.library.locate(`${card.front} ${card.back}`, list, { least: 0.2 }) || list[0])?.text || '';
      }
      box.append(h('div', { class: 'cd-quote' }, quote && say('p', '', quote.slice(0, 1500)), h('div', { class: 'acts' }, /^https:/.test(x.url) && link(x.url, t(x.doc ? 'cd.open.file' : x.rec.startEpoch ? 'hl.open.moment' : 'hl.open.recording')), inside)));
    } }, h('summary', {}, `${t('cd.source')}: `, h('bdi', {}, label(x))));
    return box;
  }

  // ----- Writing a card -----
  // -> { front, back, course, courseName, more } or null. What was typed is not
  // lost to a click outside or to Escape.
  function form({ title = t('cd.new'), save = t('cd.save'), front = '', back = '', course = null, courses = null, more = false }) {
    return new Promise((resolve) => {
      let out = null;
      const field = (key, value, rows) => h('textarea', { class: 'field', id: `cd-${key}`, rows, dir: 'auto', maxlength: '8000' }, value);
      const q = field('front', front, 2), a = field('back', back, 4), bad = h('p', { class: 'cd-bad', role: 'alert' });
      // A name that is not in the list is a new course.
      const where = courses && h('input', { class: 'field', id: 'cd-course', list: 'cd-courses', dir: 'auto', value: course?.name || '', maxlength: '200' });
      const done = (again) => {
        const name = where && MH.squash(where.value), at = where ? courses.find((c) => c.name === name) : course;
        if (!q.value.trim() || !a.value.trim()) { bad.textContent = t('cd.need'); (q.value.trim() ? a : q).focus(); return; }
        if (where && !name) { bad.textContent = t('cd.need.course'); where.focus(); return; }
        out = { front: q.value.trim(), back: a.value.trim(), course: at?.key ?? MH.library.courseKey(name), courseName: at?.name ?? name, more: again };
        box.close();
      };
      const focus = document.activeElement;
      const box = h('dialog', { class: 'ask cd-form', 'aria-labelledby': 'cd-form-title', oncancel: (e) => { if (q.value !== front || a.value !== back) e.preventDefault(); }, onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); done(more); } } },
        h('h2', { id: 'cd-form-title' }, title),
        h('label', { for: 'cd-front' }, t('cd.front')), q, h('label', { for: 'cd-back' }, t('cd.back')), a,
        where && [h('label', { for: 'cd-course' }, t('cd.course')), where, h('datalist', { id: 'cd-courses' }, courses.map((c) => h('option', { value: c.name })))],
        bad, h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => box.close() }, t('look.cancel')), more && h('button', { class: 'btn', type: 'button', onclick: () => done(true) }, t('cd.save.more')), h('button', { class: 'btn primary', type: 'button', id: 'cd-save', onclick: () => done(false) }, save)));
      box.addEventListener('close', () => { box.remove(); if (focus?.isConnected) focus.focus({ preventScroll: true }); resolve(out); });
      document.body.append(box);
      box.showModal();
      (front ? a : q).focus();
    });
  }
  // Saves what the form gave; the text stays if that failed.
  async function write(fields, row) {
    let x = { ...fields };
    for (;;) {
      x = await form({ ...fields, front: x.front, back: x.back });
      if (!x) return null;
      try { return { more: x.more, course: x.course, courseName: x.courseName, result: await row(x) }; } catch (e) { failed(e); }
    }
  }
  const newCard = (x, more) => ({ id: D.newId(), course: x.course, courseName: x.courseName, front: x.front, back: x.back, origin: 'manual', at: Date.now(), ...more });
  async function addByHand() {
    let course = view.course, any = false;
    for (;;) {
      const r = await write({ course, courses: view.courses, more: true }, (x) => D.add([newCard(x)]));
      if (!r) break;
      any = true;
      MH.toast(t('cd.saved'));
      course = { key: r.course, name: r.courseName };
      if (!r.more) break;
    }
    if (any) await view.redraw();
  }
  // -> true when saved. Progress stays: it is the same card in better words.
  async function edit(card) {
    const r = await write({ title: t('cd.edit'), front: card.front, back: card.back, course: { key: card.course, name: card.courseName } }, (x) => D.change(card.id, (row) => ({ ...row, front: x.front, back: x.back, edited: Date.now() })));
    if (r?.result) { put(r.result[1]); undo.push(() => D.change(card.id, (row) => ({ ...row, front: card.front, back: card.back, edited: Date.now() }))); return r.result[1]; }
    return null;
  }
  // From another tab of the page: a moment in a lecture, an answer.
  async function fromElsewhere({ front = '', back, src, origin = 'manual', course }) {
    const r = await write({ front, back, course }, (x) => D.add([newCard(x, { src, origin })]));
    if (r) MH.toast(t('cd.saved'));
    return !!r;
  }
  const momentSrc = (rec, x) => ({ kind: 'rec', id: rec.id, start: x.start, end: x.end, ...(x.untimed ? { untimed: true } : {}) });
  (MH.momentActions = MH.momentActions || []).push({ icon: 'cards', label: 'cd.moment', async run(x, rec) {
    const c = (await MH.library.courses()).find((k) => k.recs.some((r) => r.id === rec.id));
    await fromElsewhere({ back: x.text, src: momentSrc(rec, x), origin: 'star', course: c || { key: MH.library.courseKey(rec.topic), name: rec.topic } });
  } });
  // For the tab "ask": run({ question, answer, src, course: { key, name } }).
  (MH.answerActions = MH.answerActions || []).push({ icon: 'cards', label: 'cd.moment', run: ({ question, answer, src, course }) => fromElsewhere({ front: question, back: answer, src, course }) });

  // ----- Adding many -----
  async function addAll(rows, { had = 0, empty = 0 } = {}) {
    let added;
    try { added = await D.add(rows); } catch (e) { failed(e); return; }
    had += rows.length - added.length;
    notice = { text: [added.length || !had ? t('cd.added', { n: added.length }) : '', had ? t('cd.added.had', { n: had }) : '', empty ? t('cd.added.empty', { n: empty }) : ''].filter(Boolean).join(' '), undo: added.length ? async () => { await D.remove(added.filter((x) => !x.last).map((x) => x.id)); } : null };
    if (view.params.view) go(''); // where the line about it, with its undo, is
    await view.redraw();
  }
  async function importFile(file) {
    const bytes = file && file.size < 30e6 ? new Uint8Array(await file.arrayBuffer().catch(() => new ArrayBuffer(0))) : new Uint8Array(0);
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return MH.toast(t(/\.xlsx$/i.test(file.name) ? 'cd.import.none' : 'cd.import.apkg', { name: file.name }), { bad: true });
    const { rows, empty } = A.parse(A.decode(bytes));
    if (!rows.length) return MH.toast(t('cd.import.none', { name: file?.name || '' }), { bad: true });
    let to = view.course;
    if (!to) {
      // Every deck that has the name of a course goes there by itself.
      const known = (r) => view.courses.find((c) => c.name === r.deck);
      if (!rows.every(known)) { const name = await pickCourse(rows.find((r) => r.deck)?.deck || ''); if (!name) return; to = view.courses.find((c) => c.name === name) || { key: MH.library.courseKey(name), name }; }
      rows.forEach((r) => { r.to = known(r) || to; });
    }
    const have = A.fresh(rows, view.courses.flatMap((c) => c.cards)), now = Date.now();
    await addAll(have.map((r, n) => { const c = r.to || to; return { id: r.id || D.newId(), course: c.key, courseName: c.name, front: r.front, back: r.back, origin: 'manual', at: now, n, ...(r.tags.length ? { tags: r.tags } : {}) }; }), { had: rows.length - have.length, empty });
  }
  function pickCourse(name) {
    return new Promise((resolve) => {
      let out = '';
      const field = h('input', { class: 'field', id: 'cd-course', list: 'cd-courses', dir: 'auto', value: name || (view.courses.length === 1 ? view.courses[0].name : ''), maxlength: '200' });
      const ok = () => { out = MH.squash(field.value); if (out) box.close(); else field.focus(); };
      const box = h('dialog', { class: 'ask cd-form', 'aria-labelledby': 'cd-form-title', onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); ok(); } } }, h('h2', { id: 'cd-form-title' }, t('cd.import.where')), h('label', { for: 'cd-course' }, t('cd.course')), field,
        h('datalist', { id: 'cd-courses' }, view.courses.map((c) => h('option', { value: c.name }))), h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => box.close() }, t('look.cancel')), h('button', { class: 'btn primary', type: 'button', id: 'cd-save', onclick: ok }, t('cd.add.n', { n: 1 }))));
      box.addEventListener('close', () => { box.remove(); resolve(out); });
      document.body.append(box); box.showModal(); field.focus();
    });
  }
  const chooseFile = () => { const f = h('input', { type: 'file', accept: '.txt,.csv,.tsv,.apkg,.colpkg,text/plain,text/csv', hidden: true, id: 'cd-file', onchange: () => { importFile(f.files[0]); f.remove(); } }); $('cd-file')?.remove(); document.body.append(f); f.click(); };

  // The glossary of the course in Moodle: one page per term, the term first.
  function terms(c) {
    const have = new Set(c.cards.map((x) => x.id)), now = Date.now(), out = [];
    for (const d of c.docs) if (d.kind === 'glossary') for (const p of d.pages || []) {
      const [front, ...rest] = String(p.text).split('\n').map((x) => x.trim()).filter(Boolean), back = rest.join('\n');
      const id = `glossary|${d.id}|${D.hash(front || '')}`;
      if (back && !have.has(id)) { have.add(id); out.push({ id, course: c.key, courseName: c.name, front, back, src: { kind: 'doc', id: d.id, page: p.n }, origin: 'glossary', at: now, n: out.length }); }
    }
    return out;
  }
  // Starred moments without a card.
  function stars(c) {
    const have = new Set(c.cards.filter((x) => x.src?.kind === 'rec').map((x) => `${x.src.id}|${Math.round(x.src.start * 10)}`));
    return c.recs.flatMap((rec) => Object.values(rec.stars || {}).filter((x) => x.text && !have.has(`${rec.id}|${Math.round(x.start * 10)}`)).sort((a, b) => a.start - b.start).map((x) => ({ rec, x, course: c })));
  }

  // ----- The local assistant -----
  async function askModel(task) {
    const s = await getSettings();
    let problem = 'ai-off';
    if (await MH.ai.prepare(s).catch(() => false)) problem = { 'no-permission': 'ai-off', 'no-server': 'ai-server', blocked: 'ai-blocked', 'no-model': 'ai-model' }[(await MH.ai.status()).state] || '';
    if (!problem) { const r = await MH.send({ type: 'mh-ai-add', tasks: [task] }); if (!r.ok) problem = r.error || 'other'; }
    if (problem) MH.toast(MH.errText(problem), { bad: true });
    return !problem;
  }
  // A lecture or a file to work from, and a button. used(ref) = already done.
  function picker(c, { kind, id, text, count, used, added }) {
    const all = [...c.recs.map((r) => ({ ref: `rec|${r.id}`, title: [r.topic, r.date].filter(Boolean).join(' · ') })).reverse(), ...c.docs.filter((d) => d.kind !== 'glossary').map((d) => ({ ref: `doc|${d.id}`, title: d.name }))];
    if (!all.length) return h('p', { class: 'mut' }, t('cd.get.ai.none'));
    const first = all.find((x) => !used(x.ref)) || all[0];
    const which = h('select', { class: 'field', 'aria-label': t('cd.get.ai.which') }, c.recs.length > 1 && h('option', { value: '' }, t('cd.get.ai.course')), all.map((x) => h('option', { value: x.ref, selected: x === first }, x.title)));
    const b = h('button', { class: 'btn', id, onclick: async () => {
      const x = all.find((k) => k.ref === which.value);
      b.disabled = true;
      const ok = await askModel({ kind, ref: x?.ref || `course|${c.key}`, title: x?.title || c.name, course: c.key, courseName: c.name, params: { count: count(!x), ...(x ? {} : { recs: c.recs.map((r) => r.id), docs: [] }) } });
      b.disabled = false;
      if (ok) MH.toast(t(added));
    } }, icon('spark'), t(text));
    return h('div', { class: 'cd-pick' }, which, b);
  }

  // ----- Export -----
  function rowsOut() {
    return cards().filter((c) => !S.waiting(c)).map((c) => { const x = sourceOf(c.src); return { id: c.id, card: c, front: c.front, back: c.back, deck: c.courseName || view.courses.find((k) => k.key === c.course)?.name || '', tags: [...(c.tags || []), ...(x ? [x.name] : [])], source: x ? label(x) : '', url: x?.url || '' }; });
  }
  const fileName = (key, ext) => `${MH.sanitizeFilename([t(key), view.course?.name].filter(Boolean).join(' '), 80)} ${MH.isoDate()}.${ext}`;
  async function toFile(kind) {
    if (kind === 'apkg') MH.study.save(fileName('cd.export.name', 'apkg'), await A.toPackage(rowsOut()), 'application/octet-stream');
    if (kind === 'anki') MH.study.save(fileName('cd.export.name', 'txt'), A.toAnki(rowsOut()));
    if (kind === 'csv') MH.study.save(fileName('cd.export.name', 'csv'), A.toCsv(rowsOut()), 'text/csv');
    if (kind === 'stars') MH.study.save(fileName('cd.export.moments', 'csv'), A.csv([['lecture', 'date', 'time', 'text', 'url'], ...own().flatMap((c) => c.recs).flatMap((r) => Object.values(r.stars || {}).sort((a, b) => a.start - b.start).map((x) => [r.topic, r.date, x.untimed ? '' : MH.clock(x.start), x.text, MH.momentUrl(r, x.start)]))]), 'text/csv');
    MH.toast(t(kind === 'apkg' ? 'cd.export.done.apkg' : kind === 'anki' ? 'cd.export.done' : 'opt.saved'));
  }
  function exportMenu(e) {
    const some = cards().some((c) => !S.waiting(c)), starred = own().some((c) => c.recs.some((r) => Object.keys(r.stars || {}).length));
    MH.menu(e.currentTarget, [some && { icon: 'down', label: t('cd.export.apkg'), run: () => act(() => toFile('apkg')) }, some && { icon: 'down', label: t('cd.export.anki'), run: () => toFile('anki') }, some && { icon: 'down', label: t('cd.export.csv'), run: () => toFile('csv') }, starred && { icon: 'star', label: t('cd.export.stars'), run: () => toFile('stars') }, { icon: 'upload', label: t('cd.export.import'), run: chooseFile }]);
  }

  // ----- The page of today -----
  function noticeBar() {
    if (!notice) return null;
    const { text, undo: back } = notice;
    const bar = h('div', { class: 'cd-notice', role: 'status' }, h('span', {}, text), back && h('button', { class: 'btn small quiet', id: 'cd-notice-undo', onclick: async () => { try { await back(); notice = null; await view.redraw(); } catch (e) { failed(e); } } }, icon('undo'), t('cd.undo')),
      h('button', { class: 'btn icon small', 'aria-label': t('look.close'), title: t('look.close'), onclick: () => { notice = null; bar.remove(); } }, icon('x')));
    return bar;
  }
  const amounts = (review, fresh) => [review && t('cd.n.review', { n: review }), fresh && t('cd.n.fresh', { n: fresh })].filter(Boolean).join(', ');
  // What there is to do now, or that all is done.
  function todayBlock(list) {
    const fresh = sum(list, (p) => p.fresh.length), review = sum(list, (p) => p.review.length + p.learning.length), n = fresh + review, left = sum(list, (p) => p.left), answered = sum(list, (p) => p.answered);
    const start = () => { sit = null; if (view.params.view === 'learn') view.redraw({ reload: false }); else go('learn'); };
    if (n) return h('section', { class: 'cd-today' }, h('div', {}, h('h2', {}, t('cd.today', { n })), h('p', { class: 'mut' }, `${amounts(review, fresh)} · ${t('cd.n.min', { n: Math.max(1, Math.round((review * 9 + fresh * 30) / 60)) })}`)), h('button', { class: 'btn primary', id: 'cd-start', onclick: start }, icon('play'), t('cd.start')));
    const all = list.flatMap((p) => p.course.cards), ahead = S.forecast(all, { days: 400 }), day = ahead.findIndex((x, i) => i && x);
    const more = () => { let rest = MORE; for (const p of list) { const k = Math.min(rest, p.left); if (k > 0) { extra.set(p.course.key, { day: S.dayOf(Date.now()), n: p.began + k }); rest -= k; } } start(); };
    return h('section', { class: 'cd-today done' }, h('div', {}, h('h2', {}, icon('check'), t('cd.done')), h('p', { class: 'mut' }, [answered && t('cd.done.answered', { n: answered }), day > 0 && t('cd.done.next', { when: inDays(day), n: ahead[day] })].filter(Boolean).join(' '))),
      left ? h('button', { class: 'btn', id: 'cd-more', onclick: more }, icon('plus'), t('cd.more', { n: Math.min(MORE, left) })) : null);
  }
  function home() {
    const c = view.course, list = plans(), wait = waiting().length, some = cards().length > 0, left = sum(list, (p) => p.left);
    const kids = [MH.study.heading(c ? c.name : t('cd.title'), t('cd.about'), h('button', { class: 'btn', id: 'cd-add', onclick: addByHand }, icon('plus'), t('cd.new')), h('button', { class: 'btn', id: 'cd-export', 'aria-haspopup': 'menu', onclick: exportMenu }, icon('down'), t('cd.export'))), noticeBar()];
    if (wait) kids.push(h('div', { class: 'cd-wait' }, icon('spark'), h('p', {}, t('cd.wait.banner', { n: wait })), h('button', { class: 'btn', id: 'cd-go-wait', onclick: () => go('waiting') }, t('cd.wait.go'))));
    if (cards().some(S.live)) {
      kids.push(todayBlock(list));
      const n = h('input', { class: 'field num', id: 'cd-limit', type: 'number', min: '0', max: '500', value: String(settings.cardsPerDay), onchange: async () => { settings = await updateSetting('cardsPerDay', Math.min(500, Math.max(0, Math.round(Number(n.value)) || 0))); n.blur(); view.redraw({ reload: false }); } });
      kids.push(h('div', { class: 'cd-limit mut' }, h('label', {}, t('cd.limit'), n), left ? h('span', {}, t('cd.more.left', { n: left })) : null));
    } else if (!some) kids.push(MH.study.empty(t('cd.empty.title'), h('p', {}, t('cd.empty.text')), h('div', { class: 'acts' }, h('button', { class: 'btn primary', id: 'cd-first', onclick: addByHand }, icon('plus'), t('cd.new')), h('button', { class: 'btn', onclick: chooseFile }, icon('upload'), t('cd.export.import')))));
    kids.push(c ? sources(c) : deckList());
    view.main.replaceChildren(...kids.filter(Boolean));
  }
  function deckList() {
    if (!view.courses.length) return null;
    return h('section', { class: 'cd-sec' }, h('h2', {}, t('cd.decks')), h('p', { class: 'mut' }, t('cd.get.pick')), h('ul', { class: 'cd-list' }, view.courses.map((c) => {
      const p = S.plan(c.cards, { perDay: perDay(c) }), review = p.review.length + p.learning.length, live = c.cards.filter(S.live).length;
      return h('li', {}, h('a', { class: 'cd-deck', href: `#cards?course=${encodeURIComponent(c.key)}` }, h('strong', { dir: 'auto' }, c.name), h('span', { class: review + p.fresh.length ? 'cd-due' : 'mut' }, !live ? t('cd.deck.empty') : review + p.fresh.length ? amounts(review, p.fresh.length) : t('cd.deck.none')), h('span', { class: 'mut num' }, live ? t('cd.deck.total', { n: live }) : '')));
    })));
  }
  function sources(c) {
    const row = (key, text, ...acts) => h('li', {}, h('div', {}, h('h3', {}, t(key)), text && h('p', { class: 'mut' }, text)), h('div', { class: 'cd-acts' }, acts));
    const g = terms(c), s = stars(c), used = new Set(c.cards.filter((x) => x.origin === 'ai' && x.src).map((x) => `${x.src.kind}|${x.src.id}`));
    return h('section', { class: 'cd-sec' }, h('h2', {}, t('cd.get')), h('ul', { class: 'cd-list cd-get' },
      settings.aiEnabled ? row('cd.get.ai', t('cd.get.ai.text'), picker(c, { kind: 'cards', id: 'cd-ai', text: 'cd.get.ai.go', count: (all) => (all ? 40 : 15), used: (ref) => used.has(ref), added: 'cd.get.ai.added' }))
        : row('cd.get.ai', t('cd.get.ai.off'), h('a', { class: 'btn', href: 'options.html#ai', target: '_blank' }, t('study.settings'))),
      s.length ? row('cd.get.stars', t('cd.get.stars.text', { n: s.length }), h('button', { class: 'btn', id: 'cd-stars', onclick: () => go('stars') }, icon('star'), t('cd.get.stars.go'))) : null,
      g.length ? row('cd.get.glossary', t('cd.get.glossary.text', { n: g.length }), h('button', { class: 'btn', id: 'cd-glossary', onclick: () => addAll(g) }, icon('plus'), t('cd.add.n', { n: g.length }))) : null,
      row('cd.get.file', t('cd.get.file.text'), h('button', { class: 'btn', id: 'cd-import', onclick: chooseFile }, icon('upload'), t('cd.get.file.go')))));
  }

  // ----- Learning -----
  // Takes the next card that is still as it was when the list was made; another
  // tab may have answered or deleted it.
  async function step() {
    sit.open = false;
    for (;;) {
      const c = S.next(sit);
      if (!c) { sit.card = null; return; }
      const row = await MH.idb.get('cards', c.id);
      if (row && S.live(row) && (row.last || 0) === (c.last || 0)) { sit.card = row; return; }
      sit.total--;
    }
  }
  async function learn() {
    const key = view.course?.key || '', day = S.dayOf(Date.now());
    if (!sit || sit.key !== key || sit.day !== day) {
      const mine = sit = { key, day, card: null, open: false, ...S.sitting(plans()) };
      sit.total = sit.list.length + sit.learning.length;
      undo = [];
      await step();
      if (sit !== mine || !view.current()) return;
    } else if (sit.card) {
      // Back from another tab of the browser: is this card still to be answered?
      const row = await MH.idb.get('cards', sit.card.id);
      if (!view.current()) return;
      if (!row || !S.live(row) || (row.last || 0) !== (sit.card.last || 0)) { sit.total--; await step(); } else if (row.front !== sit.card.front || row.back !== sit.card.back) sit.card = row; else if ($('cd-sit')?.dataset.card === row.id && $('cd-sit').dataset.lang === document.documentElement.lang) return;
    }
    drawCard();
  }
  const left = () => sit.list.length + sit.learning.length + (sit.card ? 1 : 0);
  function drawCard() {
    const c = sit.card, tool = (name, key, run, off) => h('button', { class: 'btn icon', type: 'button', title: t(key), 'aria-label': t(key), 'data-act': name, disabled: off, onclick: run }, icon(name));
    const top = h('div', { class: 'cd-top' }, h('h1', { class: 'sr' }, t('cd.title')), h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(sit.total), 'aria-valuenow': String(sit.total - left()), 'aria-label': t('cd.left', { n: left() }) }, h('i', { style: `width:${sit.total ? 100 * (sit.total - left()) / sit.total : 100}%` })),
      h('span', { class: 'mut num cd-left' }, c ? t('cd.left', { n: left() }) : ''), tool('undo', 'cd.undo', takeBack, !undo.length), c && [tool('edit', 'cd.edit', editNow), tool('pause', 'cd.suspend', suspendNow), tool('trash', 'cd.delete', deleteNow)], h('button', { class: 'btn small', type: 'button', onclick: () => { sit = null; go(''); } }, t('cd.stop')));
    if (!c) {
      view.main.replaceChildren(top, todayBlock(plans()));
      (view.main.querySelector('.cd-today .btn') || top.querySelector('.btn.small')).focus({ preventScroll: true });
      return;
    }
    const size = (s) => (s.length < 90 ? 'big' : s.length > 400 ? 'long' : '');
    const next = S.preview(c), grade = (g) => h('button', { class: `cd-grade g${g}`, type: 'button', 'data-g': g, onclick: (e) => { if (e.detail < 2) answer(g); } }, h('strong', {}, t(['cd.g1', 'cd.g2', 'cd.g3', 'cd.g4'][g - 1])), h('span', { class: 'num' }, next[g - 1].days ? inDays(next[g - 1].days) : t('cd.in.min', { n: next[g - 1].minutes })), h('kbd', { 'aria-hidden': 'true' }, String(g)));
    view.main.replaceChildren(top, h('article', { class: `cd-card${sit.open ? ' open' : ''}`, id: 'cd-sit', data: { card: c.id, lang: document.documentElement.lang } },
      view.course ? null : h('p', { class: 'mut cd-of', dir: 'auto' }, c.courseName),
      h('div', { 'aria-live': 'polite' }, say('div', `cd-q ${size(c.front)}`, c.front), sit.open && say('div', `cd-a ${size(c.back)}`, c.back)), sit.open && sourceBlock(c)),
    h('div', { class: 'cd-foot' }, sit.open ? h('div', { class: 'cd-grades', role: 'group', 'aria-label': t('cd.grade') }, [1, 2, 3, 4].map(grade)) : h('button', { class: 'btn primary cd-show', type: 'button', id: 'cd-show', onclick: reveal }, t('cd.show')), h('p', { class: 'mut cd-keys' }, t('cd.keys'))));
    view.main.querySelector(sit.open ? '.cd-grade.g3' : '#cd-show').focus({ preventScroll: true });
  }
  const reveal = () => { if (sit?.card && !sit.open) { sit.open = true; drawCard(); } };

  let busy = false; // one write at a time; the next card appears when it is on the disk
  async function act(fn) {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (e) { failed(e); } finally { busy = false; }
  }
  const answer = (g) => act(async () => {
    if (!sit?.card || !sit.open) return;
    const mine = sit, done = await D.answer(mine.card, g);
    if (done) {
      const [before, after] = done;
      put(after);
      if (after.state !== 2) mine.learning.push(after);
      undo.push(async () => {
        if (!(await D.takeBack(done))) return false;
        put(before);
        mine.learning = mine.learning.filter((x) => x.id !== after.id);
        return back(before);
      });
    } else { MH.toast(t('cd.other')); mine.total--; }
    await step();
    if (sit === mine) drawCard();
  });
  // Shows this card again, and what was on screen after it.
  function back(row) { if (sit.card) sit.list.unshift(sit.card); sit.list = sit.list.filter((x) => x.id !== row.id); sit.card = row; sit.open = true; return true; }
  const takeBack = () => act(async () => {
    const last = undo.pop();
    if (!last) return;
    if ((await last()) === false) MH.toast(t('cd.undo.late'), { bad: true });
    if (sit && $('cd-sit') || view.params.view === 'learn') drawCard(); else await view.redraw();
  });
  const editNow = () => act(async () => { const row = sit?.card && await edit(sit.card); if (row) { sit.card = row; const old = undo.pop(); undo.push(async () => { const r = await old(); if (r) { put(r[1]); if (sit.card?.id === row.id) sit.card = r[1]; } }); drawCard(); } });
  const leaveOut = (fn, again) => act(async () => {
    const c = sit?.card;
    if (!c) return;
    await fn(c);
    sit.total--;
    undo.push(async () => { await again(c); sit.total++; const row = await MH.idb.get('cards', c.id); if (!row) return false; put(row); return back(row); });
    await step(); drawCard();
  });
  const suspendNow = () => leaveOut(async (c) => { const r = await D.change(c.id, (row) => ({ ...row, off: true })); if (r) put(r[1]); }, (c) => resume(c.id));
  const deleteNow = () => leaveOut(async (c) => { c.gone = await D.remove([c.id]); drop(c.id); }, (c) => D.add(c.gone));
  const resume = (id) => D.change(id, ({ off, ...row }) => row);

  // ----- Cards from the model wait here -----
  function wait() {
    const list = waiting(), groups = new Map();
    for (const c of list) { const k = c.src ? `${c.src.kind}|${c.src.id}` : ''; groups.set(k, [...(groups.get(k) || []), c]); }
    const drawn = view.main.querySelector('.cd-row.on')?.dataset.id;
    view.main.replaceChildren(...[MH.study.heading(t('cd.wait.title'), t('cd.wait.about'), h('button', { class: 'btn', 'data-act': 'undo', disabled: !undo.length, onclick: takeBack }, icon('undo'), t('cd.undo')), list.length ? h('button', { class: 'btn primary', id: 'cd-accept-all', onclick: () => accept(list) }, icon('check'), t('cd.accept.all', { n: list.length })) : null),
      list.length ? h('p', { class: 'mut cd-keys' }, t('cd.wait.keys')) : h('p', { class: 'mut' }, t('cd.wait.none')),
      ...[...groups.values()].map((g) => { const x = sourceOf(g[0].src); return h('section', { class: 'cd-sec' }, x && h('h2', { dir: 'auto' }, x.name), h('ul', { class: 'cd-list' }, g.map((c) => row(c, [button('check', 'cd.accept', () => accept([c]), 'btn small', true), button('edit', 'cd.edit', () => acceptEdited(c)), button('trash', 'cd.delete', () => dropWaiting(c))], sourceBlock(c))))); })].filter(Boolean));
    if (list.length) select(rowOf(drawn) || rows()[0], !!drawn);
  }
  // The row that follows takes the place of the one that is done.
  const following = (id) => { const all = rows(), i = all.findIndex((x) => x.dataset.id === id); return (all[i + 1] || all[i - 1])?.dataset.id; };
  function accepted(pairs, next) {
    for (const [a, b] of pairs) { drop(a.id); put(b); }
    undo.push(async () => { await D.takeBackAccept(pairs); await view.redraw(); });
    wait(); drawSide(); if (next) select(rowOf(next));
  }
  const accept = (list) => act(async () => { const next = list.length === 1 && following(list[0].id); accepted(await D.accept(list.map((c) => c.id)), next); });
  // Whoever corrected a card has read it, so it is approved with that.
  const acceptEdited = (c) => act(async () => {
    const next = following(c.id), r = await write({ title: t('cd.edit'), save: t('cd.save.accept'), front: c.front, back: c.back, course: { key: c.course, name: c.courseName } }, (x) => D.accept([c.id], { front: x.front, back: x.back, edited: Date.now() }));
    if (r) accepted(r.result, next);
  });
  const dropWaiting = (c) => act(async () => {
    const next = following(c.id), gone = await D.remove([c.id]);
    drop(c.id); undo.push(async () => { await D.add(gone); });
    wait(); drawSide(); if (next) select(rowOf(next));
  });

  // ----- Rows of cards -----
  const button = (name, key, run, cls = 'btn icon small', words = false) => h('button', { class: cls, type: 'button', title: words ? null : t(key), 'aria-label': words ? null : t(key), 'data-act': name, onclick: run }, icon(name), words && t(key));
  const row = (c, acts, ...more) => h('li', { class: 'cd-row', tabindex: '-1', data: { id: c.id }, onfocusin: (e) => select(e.currentTarget, false) }, h('div', { class: 'cd-text' }, say('p', 'cd-front', c.front), say('p', 'cd-back', c.back), more), h('div', { class: 'cd-acts' }, acts));
  const rows = () => [...view.main.querySelectorAll('.cd-row')];
  const rowOf = (id) => id && rows().find((x) => x.dataset.id === id);
  function select(li, focus = true) {
    if (!li) return;
    view.main.querySelector('.cd-row.on')?.classList.remove('on');
    li.classList.add('on');
    if (focus) { li.focus({ preventScroll: true }); li.scrollIntoView({ block: 'nearest' }); }
  }
  async function editRow(c) {
    if (await edit(c)) results();
  }

  // ----- All cards -----
  const lapses = (c) => (c.log || []).filter((x, i) => i && x[1] === 1).length;
  const FILTERS = { all: () => true, new: (c) => !c.state && !c.off, learn: (c) => !!c.state && !c.off, hard: (c) => lapses(c) >= HARD, off: (c) => !!c.off };
  function list(moved) {
    if (moved) { query = ''; filter = 'all'; limit = ROWS; }
    if (moved || !$('cd-q')) {
      let timer = 0;
      const q = h('input', { id: 'cd-q', class: 'field', type: 'search', value: query, placeholder: t('cd.search'), 'aria-label': t('cd.search'), oninput: () => { clearTimeout(timer); timer = setTimeout(() => { query = q.value.trim().toLowerCase(); limit = ROWS; results(); }, 80); } });
      view.main.replaceChildren(MH.study.heading(t('cd.nav.list'), '', h('button', { class: 'btn', id: 'cd-add', onclick: addByHand }, icon('plus'), t('cd.new')), h('button', { class: 'btn', id: 'cd-export', 'aria-haspopup': 'menu', onclick: exportMenu }, icon('down'), t('cd.export'))), h('div', { class: 'filters' }, q, h('div', { class: 'chips', id: 'cd-filters' })), h('div', { id: 'cd-out' }));
    }
    results();
  }
  function results() {
    const all = cards().filter((c) => !S.waiting(c)), now = S.dayOf(Date.now());
    $('cd-filters').replaceChildren(...Object.keys(FILTERS).map((k) => [k, all.filter(FILTERS[k]).length]).filter(([k, n]) => n || k === 'all' || k === filter).map(([k, n]) => h('button', { class: 'chip', 'aria-pressed': String(filter === k), 'data-f': k, onclick: () => { filter = k; limit = ROWS; results(); } }, t(`cd.f.${k}`), h('span', { class: 'num' }, String(n)))));
    const found = all.filter((c) => FILTERS[filter](c) && (!query || c.front.toLowerCase().includes(query) || c.back.toLowerCase().includes(query))).sort((a, b) => (b.at || 0) - (a.at || 0) || (a.n || 0) - (b.n || 0));
    const when = (c) => (c.off ? t('cd.state.off') : !c.state ? t('cd.state.new') : S.dayOf(c.due) <= now ? t('cd.state.now') : inDays(S.dayOf(c.due) - now));
    $('cd-out').replaceChildren(...[found.length ? h('ul', { class: 'cd-list' }, found.slice(0, limit).map((c) => row(c, [h('span', { class: 'tag', title: view.course ? null : c.courseName }, when(c)), button('edit', 'cd.edit', () => editRow(c)), button(c.off ? 'play' : 'pause', c.off ? 'cd.resume' : 'cd.suspend', () => toggle(c)), button('trash', 'cd.delete', (e) => deleteRow(c, e.currentTarget.closest('li')))]))) : h('p', { class: 'mut ex-none' }, t('cd.none')), found.length > limit && h('button', { class: 'btn', id: 'cd-list-more', onclick: () => { limit += ROWS * 3; results(); } }, t('cd.list.more', { n: found.length - limit }))].filter(Boolean));
  }
  const toggle = (c) => act(async () => { const r = await (c.off ? resume(c.id) : D.change(c.id, (x) => ({ ...x, off: true }))); if (r) put(r[1]); results(); drawSide(); });
  const deleteRow = (c, li) => act(async () => {
    const gone = await D.remove([c.id]);
    drop(c.id); drawSide();
    const line = h('li', { class: 'cd-row gone mut' }, h('span', {}, t('cd.deleted')), h('button', { class: 'btn small quiet', onclick: () => act(async () => { for (const x of await D.add(gone)) put(x); results(); drawSide(); }) }, icon('undo'), t('cd.undo')));
    li.replaceWith(line);
    line.querySelector('button').focus({ preventScroll: true });
  });

  // ----- A question for every star -----
  function fromStars(moved) {
    if (!moved && [...view.main.querySelectorAll('.cd-star textarea')].some((x) => x.value && x.id.startsWith('q'))) return; // do not empty what is being typed
    const list = own().flatMap(stars);
    view.main.replaceChildren(...[MH.study.heading(t('cd.stars.title'), t('cd.stars.about')), list.length ? h('ul', { class: 'cd-list' }, list.slice(0, ROWS).map(({ rec, x, course }, i) => {
      const src = momentSrc(rec, x), q = h('textarea', { class: 'field', id: `q${i}`, rows: 1, dir: 'auto', placeholder: t('cd.stars.ask'), 'aria-label': t('cd.front') }), a = h('textarea', { class: 'field', id: `a${i}`, rows: 2, dir: 'auto', 'aria-label': t('cd.back') }, x.text);
      const save = () => act(async () => {
        if (!q.value.trim() || !a.value.trim()) return q.focus();
        for (const c of await D.add([newCard({ front: q.value.trim(), back: a.value.trim(), course: course.key, courseName: course.name }, { src, origin: 'star' })])) put(c);
        const next = li.nextElementSibling?.querySelector('textarea');
        li.replaceWith(h('li', { class: 'cd-row gone mut' }, h('span', {}, icon('check'), ' ', t('cd.saved'))));
        next?.focus(); drawSide();
      });
      q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); save(); } });
      const li = h('li', { class: 'cd-star' }, h('p', { class: 'mut', dir: 'auto' }, label(sourceOf(src) || { name: rec.topic })), q, a, h('button', { class: 'btn small', type: 'button', onclick: save }, icon('plus'), t('cd.save')));
      return li;
    })) : h('p', { class: 'mut' }, t('cd.stars.none'))]);
    if (moved) view.main.querySelector('.cd-star textarea')?.focus();
  }

  // ----- Progress -----
  function stats() {
    const all = cards().filter((c) => !S.waiting(c)), kept = S.retention(all), week = S.activity(all, { days: 7 }), ahead = S.forecast(all, { days: 14 });
    const tile = (key, value, text) => h('div', { class: 'cd-tile' }, h('span', { class: 'mut' }, t(key)), h('strong', { class: 'num' }, value), h('p', { class: 'mut' }, text));
    const lang = document.documentElement.lang === 'en' ? 'en-GB' : 'he-IL', today = S.dayOf(Date.now());
    const day = (i, o) => new Date(S.dayStart(today + i) + 8 * 36e5).toLocaleDateString(lang, o), name = (i) => (i ? day(i, { weekday: 'long', day: 'numeric', month: 'numeric' }) : t('cd.nav.home'));
    const top = Math.max(...ahead, 1), mostAt = ahead.indexOf(top);
    // One series, so no legend; numbers on today and on the fullest day, the
    // rest on hover and in the table that screen readers get.
    const chart = h('div', { class: 'cd-chart', 'aria-hidden': 'true' }, ahead.map((n, i) => h('div', { class: `cd-col${i === 0 || i === mostAt ? ' said' : ''}`, data: { tip: t('cd.stats.bar', { when: name(i), n }) } }, h('span', { class: 'num cd-n' }, n ? String(n) : ''), h('i', { style: `height:${n ? Math.max(3, Math.round(120 * n / top)) : 0}px` }), h('span', { class: 'mut num cd-d' }, i ? day(i, { day: 'numeric' }) : t('cd.nav.home')))));
    view.main.replaceChildren(MH.study.heading(t('cd.nav.stats'), t('cd.stats.about')),
      h('div', { class: 'cd-tiles' }, tile('cd.stats.kept', kept.seen ? `${Math.round(100 * kept.right / kept.seen)}%` : '-', kept.seen ? t('cd.stats.kept.text', { n: kept.seen }) : t('cd.stats.kept.none')), tile('cd.stats.started', String(all.filter((c) => c.state && !c.off).length), t('cd.stats.started.text', { n: all.length })), tile('cd.stats.today', String(week[6]), t('cd.stats.week', { n: week.reduce((a, b) => a + b, 0) }))),
      h('section', { class: 'cd-sec cd-box' }, h('h2', {}, t('cd.stats.ahead')), h('p', { class: 'mut' }, t('cd.stats.ahead.text')), chart, h('table', { class: 'cd-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('cd.stats.day')), h('th', {}, t('cd.title')))), h('tbody', {}, ahead.map((n, i) => h('tr', {}, h('td', {}, name(i)), h('td', {}, String(n))))))));
  }

  // ----- Side list, keys -----
  function drawSide() {
    const now = view.params.view || '', c = own(), wait = waiting().length, all = cards().filter((x) => !S.waiting(x)).length, quizzes = sum(c, (x) => x.notes.filter((n) => n.kind === 'quiz').length);
    const due = sum(plans(), (p) => p.review.length + p.learning.length + p.fresh.length);
    const pick = (id, n, key = `cd.nav.${id || 'home'}`) => h('button', { 'aria-current': String(now === id || id === '' && now === 'learn'), 'data-view': id, onclick: () => { sit = now === 'learn' && id === '' ? null : sit; go(id, { item: '' }); } }, h('span', {}, t(key)), h('span', { class: 'num mut' }, n ? String(n) : ''));
    view.side.replaceChildren(h('div', { class: 'recs cd-nav' }, pick('', due), wait || now === 'waiting' ? pick('waiting', wait) : null, all || now === 'list' ? pick('list', all) : null, pick('quiz', quizzes), all || now === 'stats' ? pick('stats', 0) : null));
  }
  // By place on the keyboard, so it works in a Hebrew layout as well.
  function keys(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open], .menu') || e.target.closest?.('input, textarea, select')) return;
    const page = view.params.view, run = (fn) => { e.preventDefault(); if (!e.repeat) fn(); };
    if (page === 'learn') {
      // A key that is held down would answer the whole list.
      if (e.repeat && ['Enter', 'Space'].includes(e.code)) return e.preventDefault();
      const g = e.code.match(/^(?:Digit|Numpad)([1-4])$/)?.[1];
      if (g && sit?.open) return run(() => answer(Number(g)));
      if (['Space', 'Enter', 'NumpadEnter'].includes(e.code) && !e.target.closest?.('button, a, summary')) return run(() => (sit?.open ? answer(3) : reveal()));
      if (e.code === 'KeyZ') return run(takeBack);
      if (e.code === 'KeyE' && sit?.card) return run(editNow);
    }
    if (page === 'waiting') {
      const li = view.main.querySelector('.cd-row.on'), all = rows();
      if (e.code === 'KeyJ' || e.code === 'KeyK') return run(() => select(all[all.indexOf(li) + (e.code === 'KeyJ' ? 1 : -1)]));
      const act1 = { KeyA: 'check', KeyE: 'edit', KeyX: 'trash' }[e.code];
      if (act1 && li) return run(() => li.querySelector(`[data-act="${act1}"]`).click());
      if (e.code === 'KeyZ') return run(takeBack);
    }
    MH.quizKeys?.(e, page, run);
  }

  // On a phone the lists at the top would push the card off the screen.
  const sitting = (on) => document.body.classList.toggle('cd-sitting', on);

  const PAGES = { '': home, learn, waiting: wait, list, stars: fromStars, stats, quiz: (moved) => MH.drawQuiz(view, moved, settings) };
  MH.cards = { askModel, picker, sourceBlock, say, addRows: (r) => D.add(r).then((a) => { a.forEach(put); return a; }), failed, act, drawSide, sitting };
  (MH.studyTabs = MH.studyTabs || []).push({
    id: 'cards', icon: 'cards',
    async draw(v) {
      view = v;
      settings = await getSettings();
      if (!v.current()) return;
      const page = PAGES[v.params.view] ? v.params.view : '', key = [page, v.params.course, v.params.item].join('|'), moved = key !== shown;
      if (!shown) addEventListener('keydown', keys);
      if (moved) { undo = []; if (shown) scrollTo(0, 0); if (notice?.old) notice = null; }
      if (notice) notice.old = true;
      shown = key;
      sitting(page === 'learn');
      drawSide();
      await PAGES[page || ''](moved);
    },
    leave() { removeEventListener('keydown', keys); shown = ''; notice = null; sitting(false); },
  });
})(self.MH = self.MH || {});
