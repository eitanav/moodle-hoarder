// Tab "for the exam": what the lecturer flagged, across all transcripts kept on
// this computer, with search over everything that was said. Two views:
//   #exam?course=<key>               every moment, by recording
//   #exam?course=<key>&view=topics   the same moments of one course, by topic
(function () {
'use strict';
const { h, icon } = MH;
const $ = (id) => document.getElementById(id);
const CATS = ['exam', 'key', 'task', 'skip'];
const LEARNED = 'mhExamLearned', LESSONS = 200; // corrections kept; the oldest go first
const PAGE = 200;                               // rows drawn at once

let view = null;        // what study.js handed over
let recs = [];          // [{ ...row, read }], read = what was found in it, null until its turn comes
let current = '';       // recording id, or '' for all
let cat = '';           // a category, 'mine', 'text' (everything said) or '' for all but "skip"
let query = '';
let sort = 'time';      // time | strong
let limit = PAGE;
let options = { smart: false, learned: null }, run = ''; // run changes when the same text may give other results
let byTopic = false;    // which of the two views
let show = '';          // topics: 'open', 'ok', 'no', or '' for all but "no"
let asked = '';         // the address this tab was last opened with
const cache = new Map(); // recording id -> { text, run, cues, hits }

// ----- Data -----
// Topics are of one course; with only one course there is nothing to choose.
const theCourse = () => { const some = view.courses.filter((c) => c.recs.length); return view.course || (some.length === 1 ? some[0] : null); };
function load() {
  const own = view.course ? view.course.recs : view.courses.flatMap((c) => c.recs);
  recs = own.map((r) => {
    const p = cache.get(r.id);
    return { ...r, stars: r.stars || {}, hidden: r.hidden || {}, review: r.review || {}, read: p?.text === r.text ? p : null };
  });
  const when = (r) => MH.parseDate(r.date)?.getTime() || r.at;
  recs.sort((a, b) => a.topic.localeCompare(b.topic) || when(b) - when(a));
  if (current && !recs.some((r) => r.id === current)) current = '';
}
function read(r) {
  const old = cache.get(r.id), cues = old?.text === r.text ? old.cues : MH.parseTranscript(r.text);
  r.read = { text: r.text, run, cues, hits: MH.findHighlights(cues, options) };
  cache.set(r.id, r.read);
}
// A shelf of long lectures takes seconds to go through, so the page opens first
// and fills up in small steps; what the user looks at comes first.
async function readAll(v) {
  const todo = recs.filter((r) => r.read?.run !== run).sort((a, b) => (b.id === current) - (a.id === current));
  if (!todo.length) return;
  // In the order of the list, new recordings simply join at its end. After a
  // correction the old results stay in place until the new ones are all there.
  const fresh = todo.length === recs.length && todo.every((r) => !r.read);
  const joins = () => fresh && !byTopic && !current && cat !== 'mine' && (sort === 'time' || !!query || cat === 'text');
  let paused = performance.now(), i = 0;
  for (const r of todo) {
    const first = !r.read;
    read(r); i++;
    if (joins()) { if (shown.left > 0) drawSection(r); else shown.hidden += rowsFor(r).length; } else if (first && r.id === current && !byTopic) drawList();
    if (performance.now() - paused < 30 && i < todo.length) continue;
    drawCounts(); progress(i, todo.length);
    await new Promise((ok) => setTimeout(ok));
    if (!v.current()) return;
    paused = performance.now();
  }
  if (joins()) drawEnd(); else drawList();
}
const progress = (done, of) => { const el = $('ex-reading'); if (el) el.textContent = done < of && of > 3 ? t('ex.reading', { done, of }) : ''; };

const starKey = (x) => (x.untimed ? `t:${x.text.slice(0, 80)}` : String(Math.round(x.start * 10)));
const hideKey = (x) => `${x.category}|${starKey(x)}`;
const seen = (r) => (r.read?.hits || []).filter((x) => !r.hidden[hideKey(x)]);
// One write at a time: two quick clicks would both start from the same old copy.
let queue = Promise.resolve();
const inTurn = (fn) => (queue = queue.then(fn, fn));
// Works on the stored row: another tab may have changed it since this one loaded.
const change = (rec, fn) => inTurn(async () => {
  const next = await MH.idb.change('transcripts', rec.id, (row) => {
    if (!row) return undefined;
    const x = { ...row, stars: { ...row.stars }, hidden: { ...row.hidden }, review: { ...row.review } };
    fn(x);
    return x;
  });
  if (!next) { refresh(); return false; }
  rec.stars = next.stars; rec.hidden = next.hidden; rec.review = next.review;
  return true;
});
const refresh = () => view.redraw();

// ----- Learning: the last corrections, as sentences. lib/classify.js turns
// them into small changes of the model each time, so taking one back is exact.
const lessons = async () => (await chrome.storage.local.get(LEARNED))[LEARNED]?.examples || [];
const teach = (fn) => inTurn(async () => {
  const examples = fn(await lessons());
  if (examples.length) await chrome.storage.local.set({ [LEARNED]: { v: 1, at: Date.now(), examples: examples.slice(-LESSONS) } });
  else await chrome.storage.local.remove(LEARNED);
  await drawLearned();
});
const without = (list, rec, key) => list.filter((x) => x.rec !== rec.id || x.key !== key);
const forget = (rec, key) => teach((list) => without(list, rec, key));
async function learn(rec, key, label, sentences) {
  const text = sentences.filter(Boolean).slice(0, 4).join('\n').slice(0, 600);
  if (options.smart && text) await teach((list) => [...without(list, rec, key), { rec: rec.id, key, label, text, at: Date.now() }]);
}
// The sentence in a starred paragraph that was most probably meant.
function meant(rec, x) {
  const list = rec.read.cues.filter((c) => (x.untimed ? x.text.includes(c.text) : c.start < x.end && c.end > x.start));
  const q = query.toLowerCase(), hit = q ? list.filter((c) => c.text.toLowerCase().includes(q)) : [];
  const from = hit.length ? hit : list;
  const best = MH.classify(from)?.sort((a, b) => a.p[0] - b.p[0])[0];
  return best && { text: from[best.cue].text.slice(best.from, best.to), label: best.p[1] > best.p[2] ? 'exam' : 'key' };
}

async function toggleStar(rec, x) {
  const key = starKey(x), on = !rec.stars[key];
  const done = await change(rec, (row) => { if (on) row.stars[key] = { start: x.start, end: x.end, text: x.text, ...(x.untimed ? { untimed: true } : {}) }; else delete row.stars[key]; });
  if (!done) return;
  if (!on) { if ((await lessons()).some((l) => l.rec === rec.id && l.key === key)) await forget(rec, key); return; }
  if (!rec.read) read(rec);
  const found = rec.read.hits.some((y) => (x.untimed ? x.text.includes(y.said[0] || y.text) || y.text.includes(x.text) : y.start >= x.start - 1 && y.start < x.end));
  const m = !found && meant(rec, x);
  if (m) await learn(rec, key, m.label, [m.text]);
}
async function dismiss(rec, x, li) {
  const key = hideKey(x);
  if (!await change(rec, (row) => { row.hidden[key] = { start: x.start, text: x.text.slice(0, 120), category: x.category }; })) return;
  await learn(rec, key, 'none', x.said.length ? x.said : [x.text]);
  drawCounts();
  const back = h('li', { class: 'ex-gone mut' }, h('span', {}, t(options.smart ? 'ex.dismissed.learned' : 'ex.dismissed')), h('button', { class: 'btn small quiet', onclick: async () => {
    await change(rec, (row) => { delete row.hidden[key]; });
    await forget(rec, key);
    back.replaceWith(li); drawCounts(); select(li);
  } }, t('ex.undo')));
  const next = step(li, 1) || step(li, -1);
  li.replaceWith(back);
  if (li.classList.contains('on') && next) select(next);
}

// ----- Side: the recordings -----
function draw() {
  drawNav(); drawFilters(); drawList();
  document.querySelector('.ex-notes').hidden = byTopic;
  $('export').disabled = $('print').disabled = !recs.length || (byTopic && !theCourse());
}
function drawNav() {
  const pick = (id, label) => h('button', { 'data-id': id, 'aria-current': String(!byTopic && current === id), onclick: () => { current = id; limit = PAGE; if (byTopic) { asked = ''; return view.go('exam', { course: view.course?.key, rec: id }); } const r = recs.find((x) => x.id === id); if (r && !r.read) read(r); draw(); scrollTo(0, 0); } }, h('span', { dir: 'auto', title: label }, label), h('span', { class: 'num mut' }));
  const kids = recs.length ? [pick('', t('hl.all'))] : [];
  let topic = null;
  for (const r of recs) {
    if (r.topic !== topic) { topic = r.topic; kids.push(h('h2', { dir: 'auto' }, topic)); }
    kids.push(pick(r.id, r.date || r.topic));
  }
  $('recs').replaceChildren(...kids);
  drawCounts();
}
function drawCounts() {
  const count = (r) => seen(r).filter((x) => x.category !== 'skip').length;
  const by = new Map(recs.filter((r) => r.read).map((r) => [r.id, count(r)]));
  by.set('', [...by.values()].reduce((a, b) => a + b, 0));
  for (const b of $('recs').querySelectorAll('button')) b.lastChild.textContent = by.get(b.dataset.id) ?? '';
}

// ----- Search, categories, order -----
let wait = 0;
function drawFilters() {
  if (!recs.length) return $('filters').replaceChildren();
  let box = $('q');
  if (!box) {
    box = h('input', { id: 'q', class: 'field', type: 'search', value: query, placeholder: t('hl.search'), 'aria-label': t('hl.search') });
    box.addEventListener('input', () => {
      query = box.value.trim(); limit = PAGE;
      clearTimeout(wait);
      // Searching sixty lectures on every key would make typing stutter.
      if (recs.length > 8) wait = setTimeout(drawList, 150); else drawList();
    });
    const views = h('div', { class: 'seg', id: 'ex-view', role: 'group', 'aria-label': t('ex.view') }, ['moments', 'topics'].map((k) => h('button', { type: 'button', 'data-view': k, onclick: () => view.go('exam', { course: view.course?.key, view: k === 'topics' ? k : '' }) }, t(`ex.view.${k}`))));
    $('filters').append(views, box, h('div', { class: 'ex-line' }, h('div', { class: 'chips', id: 'chips' }), h('div', { class: 'chips', id: 'ex-sort', role: 'group', 'aria-label': t('ex.sort') })),
      h('p', { id: 'ex-reading', class: 'mut', 'aria-live': 'polite' }));
  }
  for (const b of $('ex-view').children) b.setAttribute('aria-pressed', String((b.dataset.view === 'topics') === byTopic));
  box.hidden = byTopic && !theCourse();
  box.placeholder = t(byTopic ? 'ex.topics.search' : 'hl.search'); box.setAttribute('aria-label', box.placeholder);
  $('ex-sort').hidden = byTopic;
  const chip = (label, on, onclick) => h('button', { class: 'chip', 'aria-pressed': String(on), onclick: () => { onclick(); limit = PAGE; drawFilters(); drawList(); } }, label);
  if (byTopic) return $('chips').replaceChildren(...(theCourse() ? ['', 'open', 'ok', 'no'].map((k) => chip(t(`ex.topics.show.${k || 'all'}`), show === k, () => { show = k; })) : []));
  $('chips').replaceChildren(...['', ...CATS, 'mine', 'text'].map((c) => chip(t(c === 'text' ? 'ex.cat.text' : c ? `hl.cat.${c}` : 'hl.cat.all'), cat === c, () => { cat = c; })));
  $('ex-sort').replaceChildren(...['time', 'strong'].map((s) => chip(t(s === 'time' ? 'ex.sort.time' : 'ex.sort.strong'), sort === s, () => { sort = s; })));
}
async function drawLearned() {
  const box = $('ex-learned'), n = (await lessons()).length;
  if (!box) return;
  box.hidden = !options.smart || !recs.length;
  box.replaceChildren(h('span', {}, n ? t('ex.learned', { n }) : t('ex.learn')), ...(n ? [
    h('button', { class: 'btn small quiet', id: 'ex-undo', onclick: undoLast }, t('ex.learned.undo')),
    h('button', { class: 'btn small quiet', id: 'ex-reset', onclick: reset }, t('ex.learned.reset')),
  ] : []));
}
// Takes back the correction with what it did to the recording: the hidden
// moment comes back, the star goes.
async function undoLast() {
  const last = (await lessons()).at(-1);
  if (!last) return;
  const rec = recs.find((r) => r.id === last.rec) || { id: last.rec };
  if (await MH.idb.get('transcripts', last.rec)) await change(rec, (row) => { delete (last.label === 'none' ? row.hidden : row.stars)[last.key]; }); // it may have been deleted since
  await forget({ id: last.rec }, last.key);
  await refresh();
}
async function reset() {
  if (!(await MH.ask(t('ex.learned.confirm'), { yes: t('ex.learned.reset'), danger: true }))) return;
  for (const row of await MH.idb.all('transcripts')) if (Object.keys(row.hidden || {}).length) await MH.idb.change('transcripts', row.id, (now) => now && { ...now, hidden: {} });
  await teach(() => []);
  await refresh();
}

// ----- The list -----
// Wraps the given phrases in <mark>, comparing without case.
function marked(text, phrases) {
  const list = phrases.filter(Boolean).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['"-]/g, '.')).sort((a, b) => b.length - a.length);
  if (!list.length) return [text];
  return text.split(new RegExp(`(${list.join('|')})`, 'gi')).map((s, i) => (i % 2 ? h('mark', {}, s) : s));
}
// "Strongest first" goes by how it was said, and only then by how much.
const SURE = ['definite', 'reserved', 'key', 'negative', 'unlikely', 'question'];
const strength = (x) => 100 * (SURE.length - SURE.indexOf(MH.sureness(x))) + x.score;
// The category already says "important" and "not on the exam".
const sureTag = (x) => (x.certainty && (x.category === 'exam' || x.certainty === 'reserved' || x.certainty === 'question') ? h('span', { class: 'tag' }, t(`ex.sure.${x.certainty}`)) : null);
const guestTag = (x) => x.guest && h('span', { class: 'tag', title: t('ex.guest.long') }, t('ex.guest'));
const why = (x) => (x.category === 'mine' ? t('ex.why.user') : t(x.by === 'model' ? 'ex.why.model' : 'ex.why.rule', { p: [...x.phrases].sort((a, b) => b.length - a.length)[0] }));

function copyText(rec, x) {
  const url = MH.momentUrl(rec, x.contextStart ?? x.start);
  return [`"${x.text}"`, [rec.topic, rec.date, x.untimed ? '' : MH.clock(x.contextStart ?? x.start)].filter(Boolean).join(', '), url].filter(Boolean).join('\n');
}
function hitRow(rec, x, phrases, named) {
  const key = starKey(x);
  const time = x.untimed ? '' : MH.clock(x.start);
  const url = MH.momentUrl(rec, x.contextStart ?? x.start);
  const star = h('button', { class: 'btn icon', 'aria-pressed': String(!!rec.stars[key]), title: t('hl.star'), 'aria-label': t('hl.star'), onclick: async () => {
    await toggleStar(rec, x);
    star.setAttribute('aria-pressed', String(!!rec.stars[key]));
  } }, icon('star'));
  // Quiet actions. Not `.btn`: the star is the one that stands out.
  const act = (ic, label, run, props) => h('button', { class: 'ex-act', title: t(label), 'aria-label': t(label), ...props, onclick: (e) => run(e.currentTarget) }, icon(ic));
  const found = x.category && x.category !== 'mine';
  const li = h('li', { class: `hit ${x.category || ''}`, tabindex: '-1', onfocusin: () => select(li, false) },
    time && url ? h('a', { class: 'time num', href: url, target: '_blank', title: t(rec.startEpoch ? 'hl.open.moment' : 'hl.open.recording') }, time) : h('span', { class: 'time num mut' }, time),
    h('div', { class: 'ex-tags' },
      found && h('span', { class: 'tag warn' }, t('hl.candidate')),
      x.category && h('span', { class: `tag ${x.category === 'mine' ? 'accent' : ''}` }, t(`hl.cat.${x.category}`)), sureTag(x), guestTag(x)), star,
    h('div', { class: 'ex-body' }, named && h('span', { class: 'ex-from mut', dir: 'auto' }, [rec.topic, rec.date].filter(Boolean).join(', ')), h('p', { dir: 'auto' }, marked(x.text, phrases))),
    h('div', { class: 'cat' },
      x.category && h('span', { class: 'ex-why mut' }, why(x)),
      h('span', { class: 'ex-acts' },
        found && h('button', { class: 'ex-act', 'data-act': 'no', onclick: () => dismiss(rec, x, li) }, icon('x'), t('ex.dismiss')),
        act('copy', 'ex.copy', async (b) => {
          await navigator.clipboard.writeText(copyText(rec, x));
          b.replaceChildren(icon('check')); b.title = t('ex.copied');
          setTimeout(() => { b.replaceChildren(icon('copy')); b.title = t('ex.copy'); }, 1500);
        }, { 'data-act': 'copy' }),
        (MH.momentActions || []).map((a) => act(a.icon, a.label, () => a.run(x, rec))))));
  return li;
}

function paragraphs(rec) {
  const p = rec.read;
  p.paras ||= MH.toParagraphs(p.cues, { soft: 12, hard: 25 }).map((x) => Object.assign(x, { low: x.text.toLowerCase() }));
  return p.paras;
}
// -> [[moment, phrases to mark]]
function rowsFor(rec) {
  if (cat === 'mine' && !query) return Object.values(rec.stars).sort((a, b) => a.start - b.start).map((s) => [{ ...s, category: 'mine' }, []]);
  if (!rec.read) return [];
  if (query) { const q = query.toLowerCase(); return paragraphs(rec).filter((p) => p.low.includes(q)).map((p) => [p, [query]]); }
  if (cat === 'text') return paragraphs(rec).map((p) => [p, p.untimed ? [] : seen(rec).filter((x) => x.start >= p.start && x.start < p.end).flatMap((x) => x.phrases)]);
  return seen(rec).filter((x) => (cat ? x.category === cat : x.category !== 'skip')).map((x) => [x, x.phrases]);
}

const shown = { left: PAGE, hidden: 0 }; // rows that still fit, and rows that did not
function drawList() {
  const out = $('out');
  if (!recs.length) {
    out.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, t('hl.empty.title')), h('ol', {}, ['hl.empty.1', 'hl.empty.2', 'hl.empty.3'].map((k) => h('li', {}, t(k)))), h('p', { class: 'mut' }, t('hl.empty.import'))));
    return;
  }
  if (byTopic) return drawTopics();
  shown.left = limit; shown.hidden = 0;
  out.replaceChildren();
  const list = recs.filter((x) => !current || x.id === current);
  if (sort === 'strong' && !query && cat !== 'mine' && cat !== 'text') drawStrongest(list);
  else for (const r of list) if (r.read || cat === 'mine') drawSection(r);
  drawEnd();
}
function drawStrongest(list) {
  const rows = list.flatMap((r) => rowsFor(r).map(([x, p]) => [r, x, p])).sort((a, b) => strength(b[1]) - strength(a[1]));
  shown.hidden = Math.max(0, rows.length - limit);
  if (rows.length) $('out').append(h('ul', { class: 'ex-all' }, rows.slice(0, limit).map(([r, x, p]) => hitRow(r, x, p, !current))));
}
function drawSection(r) {
  const all = rowsFor(r);
  if (!all.length && !current) return;
  const some = all.slice(0, Math.max(0, shown.left));
  shown.hidden += all.length - some.length; shown.left -= some.length;
  if (all.length && !some.length) return;
  $('out').append(h('section', { class: 'rec' }, h('div', { class: 'rh' }, h('h2', { dir: 'auto' }, r.topic, r.date && h('small', {}, r.date)),
    h('button', { class: 'btn icon', title: t('hl.save.text'), 'aria-label': t('hl.save.text'), onclick: () => save(`${MH.sanitizeFilename(`${r.topic} ${r.date || ''}`)}.txt`, '\ufeff' + MH.toReadableText(MH.parseTranscript(r.text)), 'text/plain') }, icon('down')),
    r.url && h('a', { class: 'btn icon', href: r.url, target: '_blank', title: t('hl.open.recording'), 'aria-label': t('hl.open.recording') }, icon('video')),
    h('button', { class: 'btn icon', title: t('hl.delete'), 'aria-label': t('hl.delete'), onclick: async () => { if (!(await MH.ask(t('hl.delete.confirm', { name: r.topic }), { yes: t('look.delete'), danger: true }))) return; await MH.idb.del('transcripts', r.id); MH.vectors.prune().catch(() => {}); await refresh(); } }, icon('trash'))),
  some.length ? h('ul', {}, some.map(([x, p]) => hitRow(r, x, p))) : h('p', { class: 'mut ex-none' }, t(query ? 'hl.none.search' : 'hl.none.here'))));
}
function drawEnd() {
  const out = $('out');
  $('ex-more')?.remove();
  if (!out.children.length && recs.every((r) => r.read)) out.append(h('p', { class: 'mut ex-none' }, t(query ? 'hl.none.search' : 'hl.none.cat')));
  if (shown.hidden) out.append(h('button', { class: 'btn', id: 'ex-more', onclick: () => { limit += PAGE; drawList(); } }, t('ex.more', { n: shown.hidden })));
}

// ----- Topics -----
// What was marked is kept per moment, on its recording: a topic is only a way
// to gather them, and a new lecture may move one.
const topicsOf = { sign: '', list: [] };
const markOf = (r, x) => r.review[hideKey(x)];
function stateOf(topic) {
  const marks = topic.items.map(({ rec, x }) => markOf(recs.find((r) => r.id === rec.id) || rec, x));
  if (marks.every((m) => m === 'no')) return 'no';
  return marks.every(Boolean) ? 'ok' : 'open';
}
const isNew = (topic) => topic.items.filter(({ rec, x }) => !markOf(rec, x)).length;
// The moments of the course, and what the user starred without a hint there.
function momentsOf(r) {
  const hits = seen(r).filter((x) => x.category !== 'task');
  const stars = Object.values(r.stars).filter((s) => !hits.some((x) => (s.untimed ? starKey(x) === starKey(s) || s.text.includes(x.said[0] || x.text) : x.start < s.end && x.end > s.start)));
  return [...hits, ...stars.map((s) => ({ ...s, category: 'mine', certainty: 'definite', score: 5, phrases: [], said: [s.text], sentences: [s.text] }))].sort((a, b) => a.start - b.start);
}
function topics() {
  const course = theCourse(), own = recs.filter((r) => course.recs.some((c) => c.id === r.id)).sort((a, b) => (MH.parseDate(a.date)?.getTime() || a.at) - (MH.parseDate(b.date)?.getTime() || b.at));
  const list = own.map((rec) => ({ rec, cues: rec.read.cues, hits: momentsOf(rec) }));
  const sign = JSON.stringify([run, list.map((l) => [l.rec.id, l.rec.text.length, l.hits.map(hideKey)])]);
  if (sign !== topicsOf.sign) { topicsOf.list = MH.examTopics.group(list); topicsOf.sign = sign; }
  // The recordings may have been read again since; marks are taken from the new rows.
  for (const x of topicsOf.list) for (const i of x.items) i.rec = own.find((r) => r.id === i.rec.id);
  return topicsOf.list;
}
const matches = (topic) => { const q = query.toLowerCase(); return !q || topic.name.toLowerCase().includes(q) || topic.items.some(({ x }) => x.text.toLowerCase().includes(q)); };
const inView = (topic) => { const s = stateOf(topic); return matches(topic) && (show ? s === show : s !== 'no'); };
function drawTopics() {
  const out = $('out'), course = theCourse();
  if (!course) {
    const some = view.courses.filter((c) => c.recs.length);
    return out.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, t('ex.topics.pick')), h('p', { class: 'mut' }, t('ex.topics.pick.why')), h('div', { class: 'acts' }, some.map((c) => h('a', { class: 'btn', dir: 'auto', href: `#exam?course=${encodeURIComponent(c.key)}&view=topics` }, c.name)))));
  }
  if (recs.some((r) => !r.read || r.read.run !== run)) return out.replaceChildren(h('p', { class: 'mut ex-none', role: 'status' }, t('ex.topics.wait')));
  const all = topics(), list = all.filter(inView), sheet = course.notes.some((n) => n.kind === 'sheet');
  out.replaceChildren(...[
    sheet && h('p', { class: 'ex-sheet' }, h('span', { class: 'mut' }, t('ex.topics.sheet')), h('a', { class: 'btn small', href: `#summary?course=${encodeURIComponent(course.key)}&item=sheet` }, icon('text'), t('sum.nav.sheet'))),
    !!all.length && h('p', { class: 'mut ex-about' }, t('ex.topics.about')),
    ...list.map(topicCard),
    !list.length && h('p', { class: 'mut ex-none' }, t(!all.length ? 'ex.topics.none' : query ? 'hl.none.search' : `ex.topics.none.${show || 'all'}`)),
  ].filter(Boolean));
}
function topicCard(topic) {
  const state = stateOf(topic), fresh = state === 'open' ? isNew(topic) : 0, card = h('section', { class: `ex-topic ${topic.level} ${state}` });
  const mark = async (value) => {
    const old = topic.items.map(({ rec, x }) => markOf(rec, x)), list = topic.items.map(({ rec, x }) => [rec, hideKey(x)]);
    const write = async (valueOf) => { for (const rec of new Set(list.map(([r]) => r))) await change(rec, (row) => list.forEach(([r, key], i) => { if (r !== rec) return; const v = valueOf(i); if (v) row.review[key] = v; else delete row.review[key]; })); };
    await write(() => value);
    if (value !== 'no') return replace(card, topicCard(topic), value ? 'ok' : 'open');
    const back = h('div', { class: 'ex-gone mut' }, h('span', {}, t('ex.topics.gone')), h('button', { class: 'btn small quiet', onclick: async () => { await write((i) => old[i]); replace(back, topicCard(topic)); } }, t('ex.undo')));
    replace(card, back);
  };
  // The keyboard stays where it was.
  const replace = (from, to, act) => { from.replaceWith(to); (to.querySelector(act ? '[data-act="ok"]' : 'button') || to).focus({ preventScroll: true }); };
  // The surest of each lecture first; the others wait behind a button.
  const best = new Map();
  for (const i of topic.items) if (!best.has(i.rec.id) || strength(i.x) > strength(best.get(i.rec.id).x)) best.set(i.rec.id, i);
  const top = new Set([...best.values(), ...topic.items].slice(0, best.size > 2 ? 3 : 4)), first = topic.items.filter((i) => top.has(i)).slice(0, 3), rest = topic.items.filter((i) => !first.includes(i));
  const more = rest.length ? h('button', { class: 'btn small quiet', onclick: () => { more.previousSibling.append(...rest.map((i) => topicItem(i, topic))); more.remove(); } }, t('ex.more', { n: rest.length })) : null;
  card.append(
    h('div', { class: 'ex-topic-head' }, h('h2', { dir: 'auto' }, MH.examTopics.title(topic, t)),
      h('div', { class: 'ex-tags' }, h('span', { class: 'tag warn' }, t('hl.candidate')), h('span', { class: 'tag' }, t(`ex.sure.${topic.level}`)), topic.lectures > 1 && h('span', { class: 'tag accent' }, t('ex.topics.lectures', { n: topic.lectures })), state === 'open' && fresh < topic.items.length && h('span', { class: 'tag new' }, t('ex.topics.new', { n: fresh })))),
    topic.mixed ? h('p', { class: 'ex-mixed' }, t('ex.topics.mixed.long')) : '',
    topic.around ? h('p', { class: 'mut ex-around' }, t('ex.topics.around')) : '',
    h('ul', {}, first.map((i) => topicItem(i, topic))), more || '',
    h('div', { class: 'ex-topic-acts' },
      h('button', { class: `btn small ${state === 'ok' ? '' : 'quiet'}`, 'data-act': 'ok', 'aria-pressed': String(state === 'ok'), onclick: () => mark(state === 'ok' ? '' : 'ok') }, icon('check'), t('ex.topics.ok')),
      h('button', { class: 'btn small quiet', 'data-act': 'no', 'aria-pressed': String(state === 'no'), onclick: () => mark(state === 'no' ? '' : 'no') }, icon('x'), t('ex.topics.no'))));
  return card;
}
function topicItem({ rec, x }, topic) {
  const time = x.untimed ? '' : MH.clock(x.start), url = MH.momentUrl(rec, x.contextStart ?? x.start), own = MH.sureness(x);
  return h('li', { class: x.category },
    h('div', { class: 'ex-tags' },
      time && (url ? h('a', { class: 'time num', href: url, target: '_blank', title: t(rec.startEpoch ? 'hl.open.moment' : 'hl.open.recording') }, time) : h('span', { class: 'time num mut' }, time)),
      h('span', { class: 'mut', dir: 'auto' }, [rec.topic !== theCourse().name && rec.topic, rec.date].filter(Boolean).join(', ') || rec.topic),
      (own !== topic.level || topic.items.length > 1) && h('span', { class: 'tag' }, t(`ex.sure.${own}`)), guestTag(x)),
    h('p', { dir: 'auto' }, marked(x.text, x.phrases)));
}
const forFile = () => ({ name: theCourse().name, t, done: (x) => stateOf(x) === 'ok', lang: document.documentElement.lang, campus: document.documentElement.dataset.campus });
const topicsReady = () => theCourse() && recs.every((r) => r.read?.run === run);
const topicsPage = () => MH.examTopics.toPage(topics().filter(inView), forFile());
function exportTopics() {
  if (!topicsReady()) return;
  const list = topics().filter(inView), name = MH.sanitizeFilename(`${t('hl.filename')} - ${theCourse().name}`);
  const text = (markdown) => MH.examTopics.toText(list, { ...forFile(), markdown });
  MH.menu($('export'), [
    { label: t('ex.save.text'), run: () => save(`${name}.txt`, '\ufeff' + text(false).replace(/\n/g, '\r\n'), 'text/plain') },
    { label: t('ex.save.md'), run: () => save(`${name}.md`, text(true), 'text/markdown') },
    { label: t('ex.save.html'), run: () => save(`${name}.html`, topicsPage(), 'text/html') },
  ]);
}

// ----- Keyboard -----
const rows = () => [...document.querySelectorAll('#out li.hit')];
function step(li, by) { const all = rows(); return all[all.indexOf(li) + by]; }
function select(li, focus = true) {
  const old = document.querySelector('#out li.on');
  if (old !== li) { old?.classList.remove('on'); li.classList.add('on'); }
  if (focus) { li.focus({ preventScroll: true }); li.scrollIntoView({ block: 'nearest' }); }
}
// By place on the keyboard, so it works in a Hebrew layout as well.
function keys(e) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
  const li = document.querySelector('#out li.on'), all = rows();
  if (e.code === 'KeyJ' || e.code === 'KeyK') {
    // Starts at what is on screen, not at the top of a long list.
    const next = li ? step(li, e.code === 'KeyJ' ? 1 : -1) : all.find((x) => x.getBoundingClientRect().bottom > 140) || all[0];
    if (next) { e.preventDefault(); select(next); }
  } else if (li && e.code === 'KeyS') { e.preventDefault(); li.querySelector('.btn').click(); }
  else if (li && e.code === 'KeyX') { e.preventDefault(); li.querySelector('[data-act="no"]')?.click(); }
}

// ----- Files -----
const save = (...a) => MH.study.save(...a);

async function importFiles(files) {
  let ok = 0;
  const bad = [];
  for (const f of files) {
    const text = await f.text().catch(() => '');
    const cues = f.size < 20e6 ? MH.parseTranscript(text) : [];
    if (!cues.length) { bad.push(f.name); continue; }
    // "transcript.txt" is a different lecture every time; only the same text is
    // the same recording.
    const name = f.name.replace(/\.(?:vtt|srt|txt)$/i, '');
    let topic = name, old;
    for (let n = 2; (old = await MH.idb.get('transcripts', `file|${topic}`)) && old.text !== text; n++) topic = `${name} (${n})`;
    const id = `file|${topic}`;
    await MH.idb.put('transcripts', { ...old, id, topic, date: '', url: '', text, source: 'file', at: Date.now() });
    ok++;
  }
  if (bad.length) MH.toast(t('hl.import.bad', { names: bad.join(', ') }), { bad: true });
  if (ok) await refresh();
}

// What is on screen, and in the general view the user's own stars as well.
function page() {
  const list = recs.filter((r) => !current || r.id === current).map((r) => {
    if (!r.read) read(r);
    const found = rowsFor(r).map(([x]) => x), have = new Set(found.map(starKey));
    if (!query && !cat) for (const s of Object.values(r.stars)) if (!have.has(starKey(s))) found.push({ ...s, category: 'mine' });
    return { ...r, highlights: found.sort((a, b) => a.start - b.start) };
  }).filter((r) => r.highlights.length);
  return MH.highlightsDoc(list, { lang: document.documentElement.lang, t, campus: document.documentElement.dataset.campus });
}
const exportList = () => { if (byTopic) return exportTopics(); save(`${t('hl.filename')}_${MH.isoDate()}.html`, page(), 'text/html'); };
function print() {
  if (byTopic && !topicsReady()) return;
  document.getElementById('ex-print')?.remove();
  const frame = h('iframe', { id: 'ex-print', title: t('ex.print'), srcdoc: byTopic ? topicsPage() : page(), onload: () => frame.contentWindow.print() });
  document.body.append(frame);
}

// The skeleton stays while the tab is open, so typing in the search box is not
// interrupted when something new arrives.
function build() {
  const files = h('input', { type: 'file', id: 'files', accept: '.vtt,.srt,.txt', multiple: true, hidden: true, onchange: (e) => { importFiles([...e.target.files]); e.target.value = ''; } });
  view.main.replaceChildren(
    MH.study.heading(t('hl.title'), t('hl.note'), h('button', { class: 'btn', id: 'import', onclick: () => files.click() }, icon('upload'), t('hl.import')), h('button', { class: 'btn', id: 'print', onclick: print }, icon('page'), t('ex.print')), h('button', { class: 'btn', id: 'export', onclick: exportList }, icon('down'), t('hl.export')), files),
    h('p', { class: 'warn ex-warn' }, icon('warn'), h('span', {}, t('hl.candidate.note'))),
    h('div', { class: 'filters', id: 'filters' }),
    h('div', { class: 'ex-notes mut' }, h('div', { id: 'ex-learned', hidden: true }), h('span', { class: 'ex-keys' }, t('ex.keys'))),
    h('div', { id: 'out' }));
  view.side.replaceChildren(h('div', { class: 'recs', id: 'recs' }));
}
const on = {
  dragover: (e) => { e.preventDefault(); document.body.classList.add('drop'); },
  dragleave: (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); },
  drop: (e) => { e.preventDefault(); document.body.classList.remove('drop'); importFiles([...e.dataTransfer.files]); },
  keydown: keys,
};

(MH.studyTabs = MH.studyTabs || []).push({
  id: 'exam', icon: 'star',
  async draw(v) {
    view = v;
    if (!$('out')) { build(); for (const [k, fn] of Object.entries(on)) addEventListener(k, fn); }
    // Only a new address moves the user; a redraw of the same one does not.
    byTopic = v.params.view === 'topics';
    const now = JSON.stringify([v.params.rec, v.params.q]);
    if (now !== asked && 'rec' in v.params) { current = v.params.rec; query = v.params.q || ''; if ($('q')) $('q').value = query; }
    asked = now;
    options = await MH.examOptions();
    if (!v.current()) return;
    run = `${options.smart}|${options.learned?.at || 0}`;
    load(); draw(); drawLearned();
    document.querySelector('.ex-keys').hidden = !recs.length;
    await readAll(v);
  },
  leave() { for (const [k, fn] of Object.entries(on)) removeEventListener(k, fn); $('ex-print')?.remove(); asked = ''; },
});
})();
