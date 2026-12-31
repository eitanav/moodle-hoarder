// Tab "ask the course": search in everything that was said and written, and,
// with the local assistant, an answer made only of that, with its sources.
// Address: #ask?course=<key>&q=<words to search>
(function (MH) {
  'use strict';
  const { h, icon, send } = MH;
  const LIMIT = 20;         // results at first, and more on request
  const TURNS = 60;         // questions kept per course
  let view = null;
  let query = '', only = '', shown = LIMIT; // what is searched; '' | 'rec' | 'doc'
  let mode = 'answer';      // 'answer' | 'search'; without the assistant always search
  let ai = null;            // MH.ai.status(), or null while unknown or off
  let settings = null;
  let thread = null;        // { id, at, turns } on the page
  let busy = null;          // { ctl, turn } while an answer is made
  let problem = '';
  let ends = new Map();     // passage number -> [first, last]: how far a result is opened

  // ----- Index of the whole library -----
  // Built in short steps, so that the page answers clicks meanwhile, and kept
  // until a source changes.
  const box = { sign: '', index: null, vectors: null, sources: new Map(), done: true, wait: Promise.resolve(), missing: 0, model: '' };
  const signOf = (c) => [...c.recs.map((r) => `r|${r.id}|${r.text.length}`), ...c.docs.map((d) => `d|${d.id}|${d.at}`)].join('\n');
  function collect(courses) {
    const sign = courses.map(signOf).join('\n\n');
    box.sources = new Map();
    for (const c of courses) {
      for (const rec of c.recs) box.sources.set(`rec|${rec.id}`, { rec, course: c });
      for (const doc of c.docs) box.sources.set(`doc|${doc.id}`, { doc, course: c });
    }
    if (sign === box.sign) return box.wait;
    box.sign = sign; box.done = false; box.vectors = null; ends = new Map();
    return (box.wait = build(sign));
  }
  async function build(sign) {
    const index = MH.searchIndex();
    let until = performance.now() + 30;
    for (const x of [...box.sources.values()]) {
      const list = MH.library.passages(x.rec ? { recs: [x.rec] } : { docs: [x.doc] });
      for (let i = 0; i < list.length; i += 40) {
        index.add(list.slice(i, i + 40));
        if (performance.now() > until) { await new Promise((r) => setTimeout(r)); if (sign !== box.sign) return; until = performance.now() + 30; }
      }
    }
    box.index = index; box.done = true;
    setTimeout(() => index.terms('word'), 200); // the first English word needs a table of sounds: 80 ms better spent now
  }
  async function readVectors() {
    const { index } = box;
    if (!ai?.embedModel || !index?.size || (box.vectors && box.model === ai.embedModel)) return;
    const vectors = await MH.vectors.load(index.passages, ai.embedModel).catch(() => null);
    if (!vectors || index !== box.index) return;
    box.model = ai.embedModel;
    box.vectors = vectors;
    box.missing = vectors.filter((v) => !v).length;
  }
  // Vectors of a lecture that was deleted go too, also when the assistant is off.
  async function tidyUp() {
    const n = await MH.idb.count('vectors');
    if (n && n !== box.vectors?.filter(Boolean).length) await MH.vectors.prune();
  }
  const inScope = (course, kind) => (p) => {
    const own = box.sources.get(`${p.src.kind}|${p.src.id}`);
    return !!own && (!kind || p.src.kind === kind) && (!course || own.course.key === course.key);
  };
  // The question as a vector. Slow or missing: the words alone will do.
  const asked = new Map();
  async function meaning(q, ms, signal) {
    if (!box.vectors || box.missing === box.vectors.length) return null;
    if (asked.has(q)) return asked.get(q);
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
    signal?.addEventListener('abort', () => ctl.abort(), { once: true });
    const v = await MH.ai.embed([q], { query: true, signal: ctl.signal }).then((x) => x[0], () => null);
    clearTimeout(timer);
    if (asked.size > 50) asked.clear();
    if (v) asked.set(q, v);
    return v;
  }
  const find = (q, queryVector, limit, also, course = view.course, kind = only) => box.index.query(q, { limit, only: inScope(course, kind), vectors: box.vectors, queryVector, also });

  // ----- Where a passage is from -----
  const dirOf = (text) => (MH.answer.isHebrew(text) ? 'rtl' : 'ltr');
  // A passage is about a minute long. The link goes to the captions in it that
  // hold most of the words of `text`.
  function moment(p, text) {
    const all = p.times || [];
    let best = p.src.start, top = 0;
    if (p.src.untimed || !text) return best;
    for (let i = 0; i < all.length; i += 2) {
      const say = (n) => MH.answer.support(text, { text: p.text.slice(all[i], all[i + n * 2] ?? p.text.length) });
      const s = say(3) + say(1) / 4;
      if (s > top + 0.001) { top = s; best = all[i + 1]; }
    }
    return best;
  }
  function place(p, text) {
    const { src } = p, own = box.sources.get(`${src.kind}|${src.id}`);
    if (!own) return null;
    const x = own.rec || own.doc, name = own.rec ? [x.topic, x.date].filter(Boolean).join(' · ') : x.name;
    const start = own.rec ? moment(p, text) : 0;
    const at = src.kind === 'doc' ? t('ask.page', { n: src.page }) : src.untimed ? '' : MH.clock(start).replace(/^00:/, '');
    // Chrome's PDF viewer opens at #page; other pages ignore it.
    const url = own.rec ? MH.momentUrl(x, start) : x.url ? x.url.split('#')[0] + (x.type === 'pdf' ? `#page=${src.page}` : '') : '';
    return { ...own, name, at, start, url, open: t(own.doc ? 'ask.open.file' : x.startEpoch ? 'hl.open.moment' : 'hl.open.recording') };
  }
  const web = (url) => (/^https?:\/\//.test(url) ? url : '');
  // The exam tab looks for these exact words, so they come from one caption.
  function inTranscript(p, start) {
    const at = Math.max(0, (p.times || []).findIndex((x, i) => i % 2 && x === start) - 1), few = p.text.slice(p.times?.[at] || 0, p.times?.[at + 2]).split(' ', 4).join(' ').trim();
    return `#exam?${new URLSearchParams({ ...(view.course ? { course: view.course.key } : {}), rec: p.src.id, q: few })}`;
  }
  const links = (p, where) => [
    web(where.url) && h('a', { class: 'btn small', href: where.url, target: '_blank' }, icon('open'), where.open),
    where.rec && h('a', { class: 'btn small quiet', href: inTranscript(p, where.start) }, t('ask.open.transcript')),
  ];
  const marked = (text, q) => (q ? box.index.marks(text, q).map((x) => (x.hit ? h('mark', {}, x.text) : x.text)) : [text]);
  // The part of a long passage where most of the words are.
  function part(text, q, max = 330) {
    if (text.length <= max * 1.25) return h('p', { dir: dirOf(text) }, marked(text, q));
    let from = 0, best = -1, pos = 0;
    const hits = [];
    for (const x of box.index.marks(text, q)) { if (x.hit) hits.push(pos); pos += x.text.length; }
    for (const at of [0, ...hits]) { const start = Math.max(0, at - 60), n = hits.filter((k) => k >= start && k < start + max).length; if (n > best) { best = n; from = start; } }
    if (from) from = text.indexOf(' ', from) + 1;
    let to = Math.min(text.length, from + max);
    if (to < text.length) to = text.lastIndexOf(' ', to);
    return h('p', { dir: dirOf(text) }, from ? '… ' : '', marked(text.slice(from, to), q), to < text.length ? ' …' : '');
  }

  // ----- Search results -----
  const beside = (i, step) => { const a = box.index.passages[i], b = box.index.passages[i + step]; return b && a.src.kind === b.src.kind && a.src.id === b.src.id; };
  function hit(x, q) {
    const p = x.passage, i = box.index.passages.indexOf(p), where = place(p, q);
    const li = h('li', { class: 'ask-hit', data: { i } });
    const fill = () => {
      const [a, b] = ends.get(i) || [];
      const text = a === undefined ? part(p.text, q) : box.index.passages.slice(a, b + 1).map((y) => h('p', { dir: dirOf(y.text), class: y === p ? '' : 'mut' }, marked(y.text, q)));
      const grow = (step, label) => {
        const edge = a === undefined ? i : step < 0 ? a : b;
        return beside(edge, step) && h('button', { class: 'btn small quiet', type: 'button', onclick: () => { ends.set(i, step < 0 ? [edge - 1, b ?? i] : [a ?? i, edge + 1]); fill(); li.querySelector('.ask-from').focus(); } }, t(label));
      };
      li.replaceChildren(
        h('button', { class: 'ask-from', type: 'button', 'aria-expanded': String(a !== undefined), onclick: () => { if (a === undefined) ends.set(i, [i, i]); else ends.delete(i); fill(); li.querySelector('.ask-from').focus(); } },
          icon(where.rec ? 'video' : 'resource'), h('span', { class: 'ask-name', dir: 'auto' }, where.name), where.at && h('span', { class: 'num' }, where.at), !view.course && h('span', { class: 'mut ask-course', dir: 'auto' }, where.rec ? '' : where.course.name)),
        h('div', { class: 'ask-text' }, text),
        h('div', { class: 'ask-acts' }, links(p, where), a !== undefined && [grow(-1, 'ask.prev'), grow(1, 'ask.next')]));
    };
    fill();
    return li;
  }
  let turn = 0;
  async function search() {
    const out = document.getElementById('ask-out'), mine = ++turn, q = query.trim();
    if (!out) return;
    if (!q) return drawThread();
    if (!box.done) { out.replaceChildren(h('p', { class: 'mut' }, t('ask.building'))); await box.wait; if (mine !== turn) return; }
    showHits(q, find(q, asked.get(q), shown + 1));
    if (asked.has(q) || !ai?.embedModel) return;
    await new Promise((r) => setTimeout(r, 350)); // while the user is still typing
    if (mine !== turn) return;
    await readVectors();
    const v = await meaning(q, 8000);
    if (v && mine === turn && document.getElementById('ask-out') === out && !out.contains(document.activeElement)) showHits(q, find(q, v, shown + 1));
  }
  function showHits(q, hits) {
    // A lone passage that is close in meaning only is a guess, not a result.
    const good = hits.filter((x) => x.cover > 0 || x.near >= MH.answer.CLOSE), out = document.getElementById('ask-out');
    if (!good.length) return out.replaceChildren(h('p', { class: 'ask-none' }, t('ask.none')), h('p', { class: 'mut' }, t(only || view.course ? 'ask.none.scope' : 'ask.none.tip')));
    out.replaceChildren(h('ol', { class: 'ask-hits' }, good.slice(0, shown).map((x) => hit(x, q))),
      good.length > shown ? h('button', { class: 'btn', onclick: () => { shown += LIMIT; search(); } }, t('ask.more')) : '');
  }

  // ----- History: one row per course, on this computer only -----
  const rowId = (course = view.course) => `ask|${course?.key || ''}`;
  // Lectures that moved here from another course brought its questions along.
  const rowIds = (course) => [...new Set([rowId(course), ...(course?.notes || []).filter((n) => n.kind === 'ask').map((n) => n.id)])];
  let row = null; // { data: { threads: [{ id, at, turns }] } }
  const threads = () => row?.data.threads || [];
  function joined(rows) {
    const all = new Map();
    for (const x of rows) for (const th of x?.data.threads || []) if (!(all.get(th.id)?.turns.length >= th.turns.length)) all.set(th.id, th);
    return [...all.values()].sort((a, b) => b.at - a.at);
  }
  async function readHistory() {
    const list = joined(await Promise.all(rowIds(view.course).map((id) => MH.idb.get('notes', id))));
    row = list.length ? { data: { threads: list } } : null;
  }
  // In one transaction on what is stored: another window may have asked meanwhile.
  async function change(edit, course = view.course) {
    const id = rowId(course), ids = rowIds(course);
    await MH.deck.transact(['notes'], async (ask) => {
      const rows = [];
      for (const x of ids) rows.push(await ask('notes', 'get', x));
      let left = TURNS;
      const list = edit(joined(rows)).filter((x) => x.turns.length).sort((a, b) => b.at - a.at).filter((x) => { const ok = left > 0; left -= x.turns.length; return ok; });
      for (const x of ids) if (x !== id || !list.length) await ask('notes', 'delete', x);
      if (list.length) await ask('notes', 'put', { id, ref: `course|${course?.key || ''}`, kind: 'ask', course: course?.key || '', courseName: course?.name || '', title: t('tab.ask'), at: Date.now(), data: { threads: list } });
    });
    if (rowId() === id && document.getElementById('ask-q')) { await readHistory(); drawSide(); }
  }
  // Adds one answer to its conversation as it is stored now.
  const keep = (th, turnRow, course) => change((list) => {
    const old = list.find((x) => x.id === th.id);
    return [{ ...th, turns: [...(old?.turns || []), turnRow].slice(-30) }, ...list.filter((x) => x !== old)];
  }, course);

  // ----- Asking -----
  // Goes on when the user looks at another tab meanwhile.
  async function ask(q) {
    q = q.trim();
    if (!q || busy) return;
    const { course } = view, kind = only, before = thread?.turns.at(-1);
    const turnRow = { q, at: Date.now(), items: [], sources: [], state: 'search' };
    const mine = { ctl: new AbortController(), turn: turnRow };
    if (!thread) thread = { id: MH.randomId(), at: 0, turns: [] };
    const own = thread;
    own.turns.push(turnRow); own.at = turnRow.at;
    busy = mine; problem = '';
    query = ''; const input = document.getElementById('ask-q'); if (input) input.value = '';
    drawForm(); drawThread();
    const show = () => { if (thread === own) drawTurn(turnRow); };
    try {
      await box.wait;
      await readVectors();
      turnRow.search = MH.answer.searchText(q, before?.search, box.index);
      const v = await meaning(turnRow.search, 20000, mine.ctl.signal);
      const near = find(q, v, 12, turnRow.search.slice(q.length), course, kind), passages = MH.answer.pick(near);
      if (mine.ctl.signal.aborted) throw new MH.MHError('cancelled');
      turnRow.sources = passages.map((p) => ({ id: p.id, src: p.src, title: p.title, begins: p.text.slice(0, BEGINS) }));
      if (passages.length) {
        turnRow.state = 'read';
        turnRow.behind = (await chrome.storage.local.get('mhJob_ai')).mhJob_ai?.state === 'running';
        show();
        const context = before?.items?.length ? { q: before.q, text: before.items.map((x) => x.text).join(' ') } : null;
        let last = 0;
        const r = await MH.ai.chat({ ...MH.answer.request(q, passages, context), limit: 450, temperature: 0.1, signal: mine.ctl.signal, onText: (text) => {
          turnRow.raw = text; turnRow.state = 'write';
          if (performance.now() - last < 120) return;
          last = performance.now();
          turnRow.items = MH.answer.check(text, passages, { done: false }).items; show();
        } });
        Object.assign(turnRow, MH.answer.check(r.text, passages, { cut: r.cut }), { model: MH.ai.config.model });
        if (turnRow.search === q && MH.answer.offTopic(q, turnRow.items, passages, near)) Object.assign(turnRow, { found: false, items: [], dropped: 0 });
      } else turnRow.found = false;
      turnRow.state = 'done';
    } catch (e) {
      const stopped = e.code === 'cancelled' || mine.ctl.signal.aborted;
      // What was written until the stop is worth keeping, if it holds.
      const half = turnRow.raw ? MH.answer.check(turnRow.raw, turnRow.sources.map((s) => passageOf(s)).filter(Boolean), { done: false }) : { items: [] };
      turnRow.items = half.items.filter((x) => !x.open); turnRow.found = turnRow.items.length > 0;
      turnRow.state = stopped ? 'stopped' : 'error';
      if (!stopped) turnRow.error = e.code || 'ai-server';
    }
    delete turnRow.raw; delete turnRow.behind;
    busy = null;
    if (turnRow.state !== 'error' && (turnRow.state !== 'stopped' || turnRow.items.length)) await keep(own, turnRow, course).catch(() => {});
    drawForm(); show();
  }
  // The numbers of the passages move when a lecture is downloaded again and its
  // words changed. Then the place is looked up again by what was said, or it is "gone".
  const BEGINS = 80, places = new WeakMap(); // source row -> { index, text, p }
  function passageOf(s, text = '') {
    if (!box.index) return null;
    const known = places.get(s);
    if (known?.index === box.index && known.text === text) return known.p;
    const own = box.index.passages.filter((p) => p.src.id === s.src.id && p.src.kind === s.src.kind), same = own.find((p) => p.id === s.id);
    const p = same && (!s.begins || same.text.startsWith(s.begins)) ? same : (text && MH.library.locate(text, own, { least: 0.7 })) || null;
    places.set(s, { index: box.index, text, p });
    return p;
  }

  // ----- An answer on the page -----
  function sourceRow(s, n, text) {
    const p = passageOf(s, text), where = p && place(p, text);
    if (!where) return h('li', { data: { n } }, h('span', { class: 'ask-n num' }, String(n)), h('span', { class: 'mut' }, t('ask.gone')));
    const li = h('li', { data: { n, q: text } });
    const toggle = () => {
      const old = li.querySelector('.ask-quote');
      b.setAttribute('aria-expanded', String(!old));
      if (old) old.remove(); else li.append(h('div', { class: 'ask-quote' }, h('p', { dir: dirOf(p.text) }, marked(p.text, li.dataset.q)), h('div', { class: 'ask-acts' }, links(p, place(p, li.dataset.q)))));
    };
    const b = h('button', { type: 'button', class: 'ask-from', 'aria-expanded': 'false', onclick: toggle }, h('span', { class: 'ask-n num' }, String(n)), h('span', { class: 'ask-name', dir: 'auto' }, where.name), where.at && h('span', { class: 'num' }, where.at));
    li.append(b);
    return li;
  }
  // A few passages cannot sum up a whole lecture; other tabs were made for that.
  const elsewhere = (q) => (/(?:^|\s)(?:ת?סכמ?[םי]?|תסכמי|סיכום|summar\w+)(?:\s|$)/i.test(q) ? 'summary' : /(?:ל|ב)(?:מבחן|בחינה)|\bexam\b/i.test(q) ? 'exam' : '');
  function turnBody(x) {
    const working = busy?.turn === x;
    const used = [...new Set(x.items.flatMap((k) => k.cites))].sort((a, b) => a - b);
    // The numbers the reader sees go 1, 2, 3 in the order of the text.
    const order = [...new Set(x.items.flatMap((k) => k.cites))], shownNo = (n) => order.indexOf(n) + 1;
    const cite = (n, text) => h('button', { type: 'button', class: 'ask-cite num', title: label(x.sources[n - 1], text), 'aria-label': t('ask.source', { n: shownNo(n) }), onclick: () => openSource(x, shownNo(n), text) }, String(shownNo(n)));
    const kids = [h('h2', { dir: dirOf(x.q) }, x.q)];
    if (working && !x.items.length) kids.push(h('p', { class: 'mut', role: 'status' }, t({ search: 'ask.state.search', read: 'ask.state.read', write: 'ask.state.write' }[x.state], { n: x.sources.length }), x.behind && x.state === 'read' ? ` ${t('ask.state.behind')}` : ''), h('div', { class: 'bar wait' }, h('i')));
    if (x.items.length) kids.push(h('p', { class: 'ask-answer', dir: dirOf(x.items.map((k) => k.text).join(' ')) }, x.items.map((k) => h('span', { class: k.open ? 'ask-open' : k.weak ? 'ask-weak' : '', title: k.weak ? t('ask.weak') : null }, k.text, inOrder(k.cites, order).map((n) => cite(n, k.text)), ' '))));
    if (!working) {
      if (x.state === 'done' && !x.found) kids.push(h('p', { class: 'ask-none' }, t('ask.notfound')), h('p', { class: 'mut' }, t(x.sources.length ? 'ask.notfound.near' : 'ask.notfound.tip')));
      if (x.state === 'stopped') kids.push(h('p', { class: 'mut' }, t('ask.stopped')));
      if (x.state === 'error') kids.push(h('p', { class: 'ask-bad', role: 'alert' }, MH.errText(x.error), ' ', h('a', { href: 'options.html#ai', target: '_blank' }, t('study.settings'))));
      if (x.items.some((k) => k.weak)) kids.push(h('p', { class: 'mut ask-small' }, t('ask.weak.note')));
      const other = elsewhere(x.q);
      if (other) kids.push(h('p', { class: 'ask-small' }, h('a', { href: `#${other}${view.course ? `?course=${encodeURIComponent(view.course.key)}` : ''}` }, t(other === 'exam' ? 'ask.see.exam' : 'ask.see.summary'))));
      if (x.dropped && x.found) kids.push(h('p', { class: 'mut ask-small' }, t('ask.dropped', { n: x.dropped })));
    }
    const list = x.found || x.items.length ? order : x.state === 'done' ? x.sources.map((_, i) => i + 1).slice(0, 3) : [];
    if (list.length && (used.length || !working)) kids.push(h('ol', { class: 'ask-sources' }, list.map((n, i) => sourceRow(x.sources[n - 1], i + 1, firstSaid(x, n)))));
    if (!working && x.items.length && x === thread?.turns.at(-1)) kids.push(h('p', { class: 'mut ask-small' }, t('ask.made')));
    if (!working) kids.push(h('div', { class: 'ask-acts' },
      x.items.length ? h('button', { class: 'btn small quiet', type: 'button', onclick: (e) => copy(x, order, e.currentTarget) }, icon('copy'), t('ask.copy')) : null,
      x.items.length ? (MH.answerActions || []).map((a) => h('button', { class: 'btn small quiet', type: 'button', onclick: () => a.run(whole(x, order)) }, icon(a.icon), t(a.label))) : null,
      h('button', { class: 'btn small quiet', type: 'button', onclick: () => { setMode('search'); setQuery(x.search || x.q); } }, icon('search'), t('ask.search.this')),
      x.state === 'error' ? h('button', { class: 'btn small', type: 'button', onclick: () => { thread.turns.splice(thread.turns.indexOf(x), 1); ask(x.q); } }, icon('refresh'), t('ask.again')) : null,
      h('button', { class: 'btn small quiet', type: 'button', onclick: () => drop(x) }, icon('trash'), t('ask.delete'))));
    return kids;
  }
  // An answer for another tab: the words without the numbers, and the first
  // place that still exists.
  function whole(x, order) {
    const p = order.map((n) => passageOf(x.sources[n - 1], firstSaid(x, n))).find(Boolean), own = p && box.sources.get(`${p.src.kind}|${p.src.id}`), at = p && own.rec ? moment(p, firstSaid(x, order[0])) : 0;
    return { question: x.q, answer: x.items.map((k) => k.text).join(' '), src: !p ? undefined : own.rec ? { ...p.src, start: at, end: Math.max(at, p.src.end || 0) } : p.src, course: view.course || own?.course || { key: '', name: '' } };
  }
  const inOrder = (cites, order) => [...cites].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const firstSaid = (x, n) => x.items.find((k) => k.cites.includes(n))?.text || x.q;
  const label = (s, text) => { const p = s && passageOf(s, text), w = p && place(p, text); return w ? [w.name, w.at].filter(Boolean).join(', ') : t('ask.gone'); };
  function openSource(x, n, text) {
    const li = document.querySelector(`[data-turn="${x.at}"] .ask-sources > li[data-n="${n}"]`), b = li?.querySelector('button.ask-from');
    if (!b) return;
    li.dataset.q = text;
    if (b.getAttribute('aria-expanded') === 'true') b.click();
    b.click();
    li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  async function copy(x, order, b) {
    const text = x.items.map((k) => `${k.text}${inOrder(k.cites, order).map((n) => ` [${order.indexOf(n) + 1}]`).join('')}`).join(' ');
    const list = order.map((n, i) => { const s = x.sources[n - 1], said = firstSaid(x, n), p = passageOf(s, said), w = p && place(p, said); return `[${i + 1}] ${label(s, said)}${w && web(w.url) ? `\n    ${w.url}` : ''}`; });
    const ok = await navigator.clipboard.writeText(`${x.q}\n\n${text}\n\n${t('ask.sources')}\n${list.join('\n')}\n`).then(() => true, () => false);
    const old = [...b.childNodes];
    b.replaceChildren(icon(ok ? 'check' : 'warn'), t(ok ? 'ask.copied' : 'ask.copy.failed'));
    setTimeout(() => b.replaceChildren(...old), 1600);
  }
  async function drop(x) {
    const own = thread;
    own.turns = own.turns.filter((k) => k !== x);
    await change((list) => list.map((k) => (k.id === own.id ? { ...k, turns: k.turns.filter((y) => y.at !== x.at) } : k)));
    if (!own.turns.length) thread = null;
    drawForm(); drawThread();
  }
  function drawTurn(x) {
    const el = document.querySelector(`[data-turn="${x.at}"]`);
    if (!el) return;
    // A growing answer must not close what the reader opened below it.
    if (busy?.turn === x && el.querySelector('.ask-quote')) return;
    el.replaceChildren(...turnBody(x));
    el.setAttribute('aria-busy', String(busy?.turn === x));
  }
  function drawThread() {
    const out = document.getElementById('ask-out');
    if (!out || (mode === 'search' && query.trim())) return;
    turn++;
    if (mode === 'answer' && thread) return out.replaceChildren(...[...thread.turns].reverse().map((x) => h('article', { class: 'ask-turn', data: { turn: x.at }, 'aria-busy': String(busy?.turn === x) }, turnBody(x))));
    out.replaceChildren(h('div', { class: 'empty ask-start' }, h('h2', {}, t('ask.start.stock', stock())), h('p', {}, t(canAsk() ? 'ask.start.answer' : 'ask.start.search'))));
  }
  function stock() {
    const own = [...box.sources.values()].filter((x) => !view.course || x.course === view.course);
    return { recs: own.filter((x) => x.rec).length, docs: own.filter((x) => x.doc).length };
  }

  // ----- The question line -----
  const canAsk = () => ai?.state === 'ready' && mode === 'answer';
  function setMode(m) { mode = m; drawForm(); if (m === 'search') search(); else drawThread(); }
  function setQuery(q) { query = q; shown = LIMIT; const input = document.getElementById('ask-q'); input.value = q; input.focus(); search(); }
  function submit() { if (canAsk()) ask(document.getElementById('ask-q').value); else search(); }
  function buildForm() {
    const input = h('textarea', { id: 'ask-q', class: 'field', rows: 1, dir: 'auto', maxlength: '500' }, query);
    input.addEventListener('input', () => { query = input.value; shown = LIMIT; if (!canAsk()) search(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
      if (e.key === 'ArrowDown' && !input.value.includes('\n')) { const first = document.querySelector('#ask-out .ask-from'); if (first) { e.preventDefault(); first.focus(); } }
      if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = query = ''; search(); }
    });
    return h('form', { class: 'ask-form', onsubmit: (e) => { e.preventDefault(); submit(); } }, h('div', { class: 'ask-line' }, input, h('span', { id: 'ask-go' })), h('div', { class: 'ask-row', id: 'ask-row' }), h('div', { id: 'ask-note' }));
  }
  function drawForm() {
    const input = document.getElementById('ask-q');
    if (!input) return;
    const ready = ai?.state === 'ready', more = canAsk() && thread;
    input.placeholder = t(more ? 'ask.ph.more' : canAsk() ? 'ask.ph.answer' : 'ask.ph.search');
    input.setAttribute('aria-label', input.placeholder);
    document.getElementById('ask-go').replaceChildren(busy ? h('button', { class: 'btn', type: 'button', id: 'ask-stop', onclick: () => busy?.ctl.abort() }, icon('x'), t('ask.stop'))
      : canAsk() ? h('button', { class: 'btn primary', type: 'submit' }, t('ask.go')) : '');
    const pick = (id, text) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(only === id), onclick: () => { only = id; shown = LIMIT; drawForm(); if (!canAsk()) search(); } }, text);
    const both = stock();
    document.getElementById('ask-row').replaceChildren(...[
      ready && h('div', { class: 'seg ask-seg', role: 'group', 'aria-label': t('ask.mode') }, [['answer', 'ask.mode.answer'], ['search', 'ask.mode.search']].map(([id, k]) => h('button', { type: 'button', 'aria-pressed': String(mode === id), onclick: () => setMode(id) }, t(k)))),
      both.recs > 0 && both.docs > 0 && h('div', { class: 'chips' }, pick('', t('ask.only.all')), pick('rec', t('ask.only.rec')), pick('doc', t('ask.only.doc'))),
      more && !busy && h('button', { class: 'btn small', type: 'button', onclick: () => { thread = null; drawForm(); drawThread(); input.focus(); } }, icon('plus'), t('ask.new')),
    ].filter(Boolean));
    drawNote();
  }
  function drawNote() {
    const at = document.getElementById('ask-note'), kids = [];
    if (problem) kids.push(h('p', { class: 'ask-bad', role: 'alert' }, MH.errText(problem)));
    if (settings && !settings.aiEnabled) kids.push(h('p', { class: 'mut ask-small' }, t('ask.ai.off'), ' ', h('a', { href: 'options.html#ai', target: '_blank' }, t('ask.ai.setup'))));
    else if (ai && ai.state !== 'ready') kids.push(h('p', { class: 'mut ask-small' }, t('ask.ai.down', { why: MH.errText({ 'no-permission': 'ai-off', 'no-server': 'ai-server', blocked: 'ai-blocked', 'no-model': 'ai-model' }[ai.state]) }), ' ', h('a', { href: 'options.html#ai', target: '_blank' }, t('study.settings'))));
    else if (ai && box.vectors && box.missing && !(thread && mode === 'answer')) {
      kids.push(h('div', { class: 'ask-learn' }, h('p', { class: 'mut ask-small' }, t(box.missing === box.vectors.length ? 'ask.index.none' : 'ask.index.some', { n: box.missing }), ' ', t('ask.index.time', { n: Math.max(1, Math.round(box.missing * SECONDS / 60)) })),
        h('button', { class: 'btn small', type: 'button', onclick: learn }, icon('spark'), t('ask.index.go'))));
    }
    at.replaceChildren(...kids);
  }
  const SECONDS = 0.3; // for one passage: 0.2 was measured on four cores without a graphics card
  async function learn(e) {
    e.currentTarget.disabled = true;
    const r = await send({ type: 'mh-ai-add', tasks: [{ kind: 'index', ref: 'all', title: t('ask.index.title') }] });
    problem = r.ok ? '' : r.error || 'other';
    drawNote();
  }

  // ----- History at the side -----
  function drawSide() {
    const list = threads();
    view.side.replaceChildren(...(list.length ? [h('div', { class: 'recs ask-past' }, h('h2', {}, t('ask.past')),
      list.map((x) => h('button', { type: 'button', 'aria-current': String(thread?.id === x.id), onclick: () => { if (busy) return; thread = x; query = ''; const input = document.getElementById('ask-q'); if (input) input.value = ''; mode = 'answer'; drawForm(); drawThread(); drawSide(); scrollTo(0, 0); } }, h('span', { dir: 'auto', title: x.turns[0].q }, x.turns[0].q)))),
    clearButton()] : []));
  }
  const clearButton = () => h('button', { type: 'button', class: 'btn small quiet', onclick: async () => { if (busy || !(await MH.ask(t('ask.clear.confirm'), { yes: t('look.delete'), danger: true }))) return; await change(() => []); thread = null; drawForm(); drawThread(); } }, icon('trash'), t('ask.clear'));

  // ----- Keyboard: arrows go through the results, "/" back to the question -----
  function keys(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = e.target.closest?.('input, textarea, select');
    if (e.key === '/' && !typing) { e.preventDefault(); const input = document.getElementById('ask-q'); input?.focus(); input?.select(); return; }
    if (typing || !/^Arrow(?:Up|Down)$/.test(e.key)) return;
    const all = [...document.querySelectorAll('#ask-out .ask-from')], i = all.indexOf(document.activeElement?.closest('.ask-hit, .ask-sources > li')?.querySelector('.ask-from'));
    if (i < 0) return;
    e.preventDefault();
    const next = all[i + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) { next.focus(); next.scrollIntoView({ block: 'nearest' }); } else if (e.key === 'ArrowUp') document.getElementById('ask-q')?.focus();
  }

  // ----- The tab -----
  async function askStatus() {
    settings = await getSettings();
    if (!settings.aiEnabled) { ai = null; return; }
    ai = await MH.ai.prepare(settings).then((ok) => (ok ? MH.ai.status() : { state: 'no-permission' }), () => ({ state: 'no-permission' }));
  }
  let lastCourse;
  (MH.studyTabs = MH.studyTabs || []).push({
    id: 'ask', icon: 'ask',
    async draw(v) {
      view = v;
      const useful = v.courses.some((c) => c.recs.length || c.docs.length);
      if (!useful) {
        v.main.replaceChildren(MH.study.heading(t('ask.title'), t('ask.about')), MH.study.empty(t('ask.empty.title'), h('p', { class: 'mut' }, t('ask.empty.text')), h('ol', {}, h('li', {}, t('ask.empty.1')), h('li', {}, t('ask.empty.2'))), h('button', { class: 'btn', onclick: () => v.go('exam') }, icon('upload'), t('ask.empty.go'))));
        await readHistory(); // questions may outlive the lectures, and can be deleted here
        return v.current() && v.side.replaceChildren(row ? clearButton() : '');
      }
      const first = !document.getElementById('ask-q');
      if (first) { v.main.replaceChildren(MH.study.heading(t('ask.title'), t('ask.about')), buildForm(), h('div', { id: 'ask-out', class: 'ask-out' })); addEventListener('keydown', keys); }
      if (lastCourse !== v.course?.key) { thread = null; shown = LIMIT; }
      lastCourse = v.course?.key;
      collect(v.courses);
      if (box.missing) box.vectors = null; // more of them may be ready by now
      if (v.params.q && v.params.q !== query) { query = v.params.q; document.getElementById('ask-q').value = query; mode = 'search'; }
      drawForm();
      if (query.trim() && !canAsk()) search(); else if (first || !thread) drawThread();
      if (first) document.getElementById('ask-q').focus({ preventScroll: true });
      await readHistory();
      if (!v.current()) return;
      drawSide();
      const unknown = !ai;
      await Promise.all([askStatus(), box.wait]);
      if (!v.current()) return;
      if (unknown && ai && query.trim() && !thread) mode = 'search'; // the user began before the assistant was found
      await readVectors();
      if (!v.current()) return;
      tidyUp().catch(() => {});
      drawForm();
      if (query.trim() && !canAsk()) search(); else if (!thread) drawThread();
    },
    leave() { removeEventListener('keydown', keys); },
  });
})(self.MH = self.MH || {});
