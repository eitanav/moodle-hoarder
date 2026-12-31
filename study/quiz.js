// Quizzes in the tab "flashcards": notes of kind 'quiz', written by
// ai/summary.js. Every choice is saved at once in a row of its own (kind
// 'quizlog'), so a quiz that was closed half way goes on from there, and
// writing the quiz again does not delete the results.
//   quizlog data: { runs: [{ at, right, n }], open: { mode, order, picks, at } or null }
//   order: hashes of the questions; picks: { hash: option }
(function (MH) {
  'use strict';
  const { h, icon } = MH;
  let view = null, settings = null, C = null;  // C = MH.cards
  let note = null, course = null, log = null;  // what is on screen
  let run = null;                              // { mode, order, picks, i, over }
  let mode = 'now';

  const keyOf = (q) => MH.deck.hash(q.q);
  const good = (q) => q && q.q && Array.isArray(q.options) && q.options.length > 1 && q.options[q.answer] != null;
  const questions = () => (note?.data?.questions || []).filter(good);
  const at = (key) => questions().find((q) => keyOf(q) === key);
  const logId = (id) => `quizlog|${id}`;

  // Changes the stored row, so that a second tab does not undo this one.
  const change = (fn) => MH.deck.transact(['notes'], async (ask) => {
    const id = logId(note.id), old = await ask('notes', 'get', id), data = { runs: [], open: null, ...old?.data };
    fn(data);
    const row = { id, ref: note.ref, kind: 'quizlog', course: note.course, courseName: note.courseName, title: note.title, at: Date.now(), data };
    await ask('notes', 'put', row);
    return row;
  });
  const save = () => change((d) => { d.open = { mode: run.mode, order: run.order, picks: run.picks, at: run.i }; });

  // ----- The list -----
  function drawList() {
    const own = view.course ? [view.course] : view.courses;
    const all = own.flatMap((c) => c.notes.filter((n) => n.kind === 'quiz').map((n) => ({ n, c, log: c.notes.find((x) => x.id === logId(n.id)) }))).sort((a, b) => b.n.at - a.n.at);
    const state = ({ n, log: l }) => { const last = l?.data.runs.at(-1), open = l?.data.open; return open ? t('qz.open', { i: Object.keys(open.picks).length, n: open.order.length }) : last ? t('qz.last', { right: last.right, n: last.n }) : ''; };
    const count = h('input', { class: 'field num', id: 'qz-count', type: 'number', min: '3', max: '40', value: '10', 'aria-label': t('qz.new.count'), title: t('qz.new.count') });
    const make = view.course && settings.aiEnabled ? C.picker(view.course, { kind: 'quiz', id: 'qz-make', text: 'qz.new.go', count: () => Math.min(40, Math.max(3, Math.round(Number(count.value)) || 10)), used: (ref) => all.some((x) => x.n.ref === ref), added: 'qz.new.added' }) : null;
    if (make?.classList.contains('cd-pick')) make.insertBefore(h('label', { class: 'cd-count mut' }, t('qz.new.count'), count), make.lastChild);
    view.main.replaceChildren(...[MH.study.heading(t('qz.title'), t('qz.about')),
      all.length ? h('ul', { class: 'cd-list' }, all.map((x) => h('li', {}, h('a', { class: 'cd-deck', href: `#cards?${new URLSearchParams({ course: x.c.key, view: 'quiz', item: x.n.id })}` }, h('strong', { dir: 'auto' }, x.n.title || x.c.name), h('span', { class: x.log?.data.open ? 'cd-due' : 'mut' }, state(x)), h('span', { class: 'mut num' }, t('qz.n', { n: (x.n.data?.questions || []).filter(good).length })))))) : h('p', { class: 'mut' }, t('qz.none')),
      h('section', { class: 'cd-sec cd-box' }, h('h2', {}, t('qz.new')), make || h('p', { class: 'mut' }, t(!settings.aiEnabled ? 'cd.get.ai.off' : 'cd.get.pick')), !settings.aiEnabled && h('a', { class: 'btn', href: 'options.html#ai', target: '_blank' }, t('study.settings')))].filter(Boolean));
  }

  // ----- Before the start -----
  const frame = (...kids) => view.main.replaceChildren(...[h('a', { class: 'tk-back', href: `#cards?${new URLSearchParams({ course: course.key, view: 'quiz' })}` }, t('qz.back')), run && h('h1', { class: 'sr', dir: 'auto' }, note.title || course.name), ...kids].flat(2).filter(Boolean));
  function begin(keys, how = mode) { run = { mode: how, order: keys, picks: {}, i: 0, over: false }; return keep(); }
  // The question is drawn once the choice is on the disk.
  const keep = () => C.act(async () => { await save(); draw(); });
  function drawStart() {
    const list = questions(), open = log?.data.open, left = open?.order.filter(at) || [], runs = log?.data.runs || [];
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': t('qz.when') }, ['now', 'end'].map((m) => h('button', { type: 'button', 'data-mode': m, 'aria-pressed': String(mode === m), onclick: () => { mode = m; drawStart(); view.main.querySelector(`[data-mode="${m}"]`).focus(); } }, t(`qz.when.${m}`))));
    const kids = [MH.study.heading(note.title || course.name, t('qz.n', { n: list.length }), h('button', { class: 'btn icon', title: t('cd.delete'), 'aria-label': t('cd.delete'), id: 'qz-delete', onclick: remove }, icon('trash'))), h('p', { class: 'mut sm-made' }, t('qz.made', { model: note.model || '' }))];
    if (left.length) kids.push(h('div', { class: 'cd-today' }, h('div', {}, h('h2', {}, t('qz.open', { i: Object.keys(open.picks).length, n: left.length }))), h('div', { class: 'acts' }, h('button', { class: 'btn', onclick: () => begin(list.map(keyOf), open.mode) }, t('qz.restart')), h('button', { class: 'btn primary', id: 'qz-start', onclick: () => { run = { mode: open.mode, order: left, picks: { ...open.picks }, i: Math.min(open.at || 0, left.length - 1), over: false }; draw(); } }, t('qz.go.on')))));
    else if (list.length) kids.push(h('div', { class: 'cd-today' }, h('div', { class: 'qz-when' }, h('span', { class: 'mut' }, t('qz.when')), seg), h('button', { class: 'btn primary', id: 'qz-start', onclick: () => begin(list.map(keyOf)) }, icon('play'), t('qz.start'))));
    if (runs.length) kids.push(h('section', { class: 'cd-sec cd-box' }, h('h2', {}, t('qz.history')), h('ul', { class: 'qz-runs' }, runs.slice(-10).reverse().map((r) => h('li', {}, h('span', { class: 'num' }, MH.dateTime(r.at)), h('strong', { class: 'num' }, t('qz.score', { right: r.right, n: r.n })), h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round(100 * r.right / r.n)}%` })))))));
    frame(kids);
  }
  async function remove() {
    if (!(await MH.ask(t('qz.delete.confirm'), { yes: t('cd.delete'), danger: true }))) return;
    try { await MH.deck.transact(['notes'], async (ask) => { await ask('notes', 'delete', note.id); await ask('notes', 'delete', logId(note.id)); }); } catch (e) { return C.failed(e); }
    note = null;
    view.go('cards', { course: course.key, view: 'quiz' });
    view.redraw();
  }

  // ----- A question -----
  const seen = (key) => run.mode === 'now' && run.picks[key] !== undefined; // answered, and the answer shows
  function pick(o) {
    const key = run.order[run.i];
    if (seen(key) || !at(key)?.options[o]) return;
    run.picks = { ...run.picks, [key]: o };
    return keep();
  }
  function move(by) { run.i = Math.min(run.order.length - 1, Math.max(0, run.i + by)); return keep(); }
  async function finish() {
    const empty = run.order.filter((k) => run.picks[k] === undefined).length;
    if (empty && !(await MH.ask(t('qz.finish.confirm', { n: empty }), { yes: t('qz.finish') }))) return;
    await C.act(async () => {
      const right = run.order.filter((k) => { const q = at(k); return q && q.answer === run.picks[k]; }).length;
      log = await change((d) => { d.open = null; d.runs = [...d.runs, { at: Date.now(), right, n: run.order.length }].slice(-50); });
      const i = course.notes.findIndex((x) => x.id === log.id);
      if (i < 0) course.notes.push(log); else course.notes[i] = log;
      run.over = true; draw();
    });
  }
  const next = () => (run.i < run.order.length - 1 ? move(1) : finish());
  function drawQuestion() {
    const key = run.order[run.i], q = at(key), n = run.order.length, mine = run.picks[key], open = seen(key), last = run.i === n - 1;
    const mark = (o) => (!open ? '' : o === q.answer ? ' right' : o === mine ? ' wrong' : ' rest');
    const names = q.options.map((o, i) => h('button', { type: 'button', class: `qz-option${mark(i)}`, 'aria-pressed': String(mine === i), 'data-o': i, 'aria-disabled': open ? 'true' : null, onclick: () => pick(i) }, h('kbd', { 'aria-hidden': 'true' }, String(i + 1)), C.say('span', '', o), open && i === q.answer ? icon('check') : open && i === mine ? icon('x') : null));
    frame(h('div', { class: 'cd-top' }, h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: `width:${100 * Object.keys(run.picks).length / n}%` })), h('span', { class: 'mut num cd-left' }, t('qz.at', { i: run.i + 1, n })), h('button', { class: 'btn small', type: 'button', onclick: () => { run = null; reload(); } }, t('cd.stop'))),
      h('article', { class: 'cd-card quiz', id: 'qz-q', data: { key } }, C.say('h2', 'cd-q', q.q), h('div', { class: 'qz-options', role: 'group', dir: MH.anki.isRtl(q.q) ? 'rtl' : 'ltr' }, names),
        h('div', { 'aria-live': 'polite' }, open && h('div', { class: 'qz-why' }, h('p', {}, h('strong', { class: mine === q.answer ? 'good' : 'bad' }, t(mine === q.answer ? 'qz.right' : 'qz.wrong')), q.why ? [' ', h('bdi', {}, q.why)] : null), C.sourceBlock({ front: q.q, back: q.why || q.options[q.answer], src: q.src }), h('div', { class: 'acts' }, cardButton([key], 'qz.to.card'), h('button', { class: 'btn small quiet', onclick: () => dropQuestion(key) }, t('qz.drop')))))),
      h('div', { class: 'cd-foot' }, h('div', { class: 'qz-move' }, h('button', { class: 'btn', type: 'button', disabled: !run.i, onclick: () => move(-1) }, t('qz.prev')), h('button', { class: `btn${mine === undefined && run.mode === 'now' ? '' : ' primary'}`, type: 'button', id: 'qz-next', onclick: next }, t(last ? 'qz.finish' : 'qz.next'))), h('p', { class: 'mut cd-keys' }, t('qz.keys'))));
    (mine === undefined ? view.main.querySelector('.qz-option') : view.main.querySelector('#qz-next')).focus({ preventScroll: true });
  }
  // The model may be wrong, and then the question only does harm.
  async function dropQuestion(key) {
    if (!(await MH.ask(t('qz.drop.confirm'), { yes: t('cd.delete'), danger: true }))) return;
    await C.act(async () => {
      note = await MH.deck.transact(['notes'], async (ask) => { const row = await ask('notes', 'get', note.id); if (!row) return note; const out = { ...row, data: { ...row.data, questions: row.data.questions.filter((q) => !good(q) || keyOf(q) !== key) } }; await ask('notes', 'put', out); return out; });
      const i = course.notes.findIndex((x) => x.id === note.id);
      if (i >= 0) course.notes[i] = note;
      run.order = run.order.filter((k) => k !== key);
      const { [key]: gone, ...rest } = run.picks; run.picks = rest;
      run.i = Math.min(run.i, run.order.length - 1);
      if (!run.order.length) { await change((d) => { d.open = null; }); run = null; return draw(); }
      await save(); draw();
    });
  }

  // ----- The result -----
  function cardButton(keys, text) {
    const b = h('button', { class: `btn${text === 'qz.to.card' ? ' small' : ' primary'}`, type: 'button', 'data-act': 'cards', onclick: () => C.act(async () => {
      const now = Date.now();
      await C.addRows(keys.map(at).filter(Boolean).map((q, n) => ({ id: `quiz|${MH.deck.hash(`${q.q}\n${q.options[q.answer]}`)}`, course: course.key, courseName: course.name, front: q.q, back: [q.options[q.answer], q.why].filter(Boolean).join('\n'), src: q.src, origin: 'quiz', at: now, n })));
      b.disabled = true; b.replaceChildren(icon('check'), t(text === 'qz.to.card' ? 'cd.saved' : 'qz.to.cards.done'));
      C.drawSide();
    }) }, icon('cards'), t(text, { n: keys.length }));
    return b;
  }
  function drawResult() {
    const all = run.order.map((k) => [k, at(k)]).filter(([, q]) => q), wrong = all.filter(([k, q]) => run.picks[k] !== q.answer).map(([k]) => k), right = all.length - wrong.length;
    frame(h('div', { class: 'cd-today done' }, h('div', {}, h('h2', { tabindex: '-1', id: 'qz-score' }, t('qz.score', { right, n: all.length })), !wrong.length && h('p', { class: 'mut' }, t('qz.score.all'))), h('div', { class: 'acts' }, wrong.length && right ? h('button', { class: 'btn', id: 'qz-wrong', onclick: () => begin(wrong, run.mode) }, t('qz.again.wrong')) : null, h('button', { class: 'btn', id: 'qz-again', onclick: () => begin(all.map(([k]) => k), run.mode) }, icon('refresh'), t('qz.again')), wrong.length ? cardButton(wrong, 'qz.to.cards') : null)),
      h('ol', { class: 'qz-list' }, all.map(([k, q]) => { const mine = run.picks[k], ok = mine === q.answer; return h('li', { class: ok ? 'right' : 'wrong' }, h('div', { class: 'qz-head' }, icon(ok ? 'check' : 'x'), C.say('strong', '', q.q)), !ok && h('p', { class: 'mut', dir: 'auto' }, mine === undefined ? t('qz.empty') : t('qz.yours', { text: q.options[mine] })), h('p', { dir: 'auto' }, t('qz.is', { text: q.options[q.answer] })), q.why && C.say('p', 'mut', q.why), C.sourceBlock({ front: q.q, back: q.why || '', src: q.src })); })));
    view.main.querySelector('#qz-score').focus({ preventScroll: true });
    scrollTo(0, 0);
  }

  function draw() { C.sitting(!!run && !run.over); if (!run) drawStart(); else if (run.over) drawResult(); else drawQuestion(); }
  async function reload() { log = await MH.idb.get('notes', logId(note.id)) || null; draw(); }

  MH.drawQuiz = async (v, moved, s) => {
    view = v; settings = s; C = MH.cards;
    if (!v.params.item) { note = null; run = null; return drawList(); }
    if (moved) run = null;
    const row = await MH.idb.get('notes', v.params.item), l = row && await MH.idb.get('notes', logId(row.id));
    if (!v.current()) return;
    if (!row || row.kind !== 'quiz') { note = null; return drawList(); }
    // While a quiz is going on, a redraw changes nothing: neither what is open
    // on the page nor the questions, should the quiz be written again now.
    if (run && note?.id === row.id && view.main.childElementCount) return;
    note = row; log = l || null;
    course = v.courses.find((c) => c.notes.some((n) => n.id === row.id)) || v.course || { key: row.course, name: row.courseName, notes: [], cards: [] };
    draw();
  };
  MH.quizKeys = (e, page, act) => {
    if (page !== 'quiz' || !note || !run || run.over) return;
    if (e.repeat && ['Enter', 'Space'].includes(e.code)) return e.preventDefault();
    const o = e.code.match(/^(?:Digit|Numpad)([1-9])$/)?.[1];
    if (o) return act(() => pick(Number(o) - 1));
    if (['Enter', 'NumpadEnter'].includes(e.code) && !e.target.closest?.('button, a, summary')) act(next);
  };
})(self.MH = self.MH || {});
