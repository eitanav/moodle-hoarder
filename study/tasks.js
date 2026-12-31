// Tab "assignments": what each one asks for, as a list to tick off, with the
// places in the lectures that help. Address: #tasks?course=<key>&task=<key>
// It works by rules; the local assistant adds an explanation in plain words.
// It never writes the answers.
(function (MH) {
  'use strict';
  const { h, icon, send, MHError, days: D } = MH;
  const LIST = 'mhAssignments', LINKS = 'mhCourseLinks', RUNNING = 'mhJob_ai', QUEUE = 'mhAiQueue';
  const PAST = 45 * 864e5, FILE_LIMIT = 25e6;
  let view = null, settings = {}, store = {};
  let shown = '';   // what the page shows now, so that a redraw does not close anything
  let problem = ''; // why the last request failed
  let busy = '';    // key of the assignment that is being read from Moodle, or 'list'
  let read = null;  // { key, text, got }: the rules, for the assignment on the page

  const snap = (s = settings) => MH.site.key('deadlinesSnapshot', s.moodleUrl); // each Moodle has its own
  const codeOf = (e) => (e.code && e.code !== 'http' ? e.code : e.message || 'other');
  const base = () => String(settings.moodleUrl || '').replace(/\/+$/, '');
  const ours = (url) => { try { return new URL(url).origin === new URL(base()).origin; } catch { return false; } };
  const dirOf = (text) => ((String(text).match(/[א-ת]/g) || []).length * 2 >= (String(text).match(/[a-z]/gi) || []).length ? 'rtl' : 'ltr');
  const address = (row) => `#tasks?${new URLSearchParams({ ...(row.course.key ? { course: row.course.key } : {}), task: row.key })}`;

  // ----- Dates, always as a clock in Israel shows them -----
  const format = (day, opts) => new Date(D.at(day, 720)).toLocaleDateString(MH_LANG === 'en' ? 'en-GB' : 'he-IL', { timeZone: D.ZONE, ...opts });
  const dayText = (day) => format(day, { weekday: 'long', day: 'numeric', month: 'numeric', ...(day.slice(0, 4) === D.of(Date.now()).slice(0, 4) ? {} : { year: 'numeric' }) });
  function dueText(ts) {
    const c = D.clockAt(ts);
    // Moodle's 00:00 is the end of the day before; students read it as a day more.
    if (c.minutes === 0) return t('task.due.midnight', { date: dayText(D.add(c.day, -1)) });
    return t('task.due.at', { date: dayText(c.day), time: `${MH.pad2(Math.floor(c.minutes / 60))}:${MH.pad2(c.minutes % 60)}` });
  }
  function leftText(ts, now = Date.now()) {
    const c = D.clockAt(ts), n = D.diff(D.of(now), c.minutes ? c.day : D.add(c.day, -1));
    if (ts < now) return n >= -1 ? t('task.left.over') : t('task.left.past', { n: -n });
    return n <= 0 ? t('task.left.today') : n === 1 ? t('task.left.tomorrow') : t('task.left.days', { n });
  }

  // ----- Moodle -----
  // The same service that fills the timeline on Moodle's own dashboard.
  async function service(key, methodname, args) {
    const res = await MH.fetchRetry(`${base()}/lib/ajax/service.php?sesskey=${encodeURIComponent(key)}&info=${methodname}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([{ index: 0, methodname, args }]) });
    const [answer] = await res.json().catch(() => [null]) || [];
    if (!answer || answer.error) throw new MHError(/require_login|sesskey|login/i.test(answer?.exception?.errorcode || '') ? 'auth' : 'moodle-list', answer?.exception?.message || `HTTP ${res.status}`);
    return answer.data;
  }
  async function sessionKey() {
    const { html } = await MH.fetchHtml(`${base()}/my/`), key = html.match(/["']sesskey["']\s*:\s*["']([^"']+)["']/)?.[1];
    if (!key) throw new MHError('moodle-list', 'no session key');
    return key;
  }
  async function timeline(key, now = Date.now()) {
    const out = [];
    for (let after = 0, page = 0; page < 5; page++) {
      const { events = [] } = await service(key, 'core_calendar_get_action_events_by_timesort', { limitnum: 50, timesortfrom: Math.floor((now - PAST) / 1000), limittononsuspendedevents: true, ...(after ? { aftereventid: after } : {}) });
      out.push(...events);
      if (events.length < 50) break;
      after = events.at(-1).id;
    }
    return out;
  }
  async function refresh() {
    const key = await sessionKey(), events = await timeline(key);
    const list = events.filter((e) => e.modulename === 'assign' && /^https?:.*[?&]id=\d+/.test(e.url || '')).map((e) => ({
      cmid: MH.assignment.scoped(e.url, e.url.match(/[?&]id=(\d+)/)[1]), title: MH.squash(e.activityname || e.name), course: MH.squash(e.course?.fullnamedisplay || e.course?.fullname), courseId: MH.assignment.scoped(e.url, String(e.course?.id || '')),
      due: e.timesort * 1000, url: e.url, text: MH.moodlePage.plainText(MH.parseHtml(e.description || '', e.url).body),
    }));
    // What was open and is no longer in Moodle's list was handed in, or taken off.
    // The list of another Moodle, from before the address was changed, stays as it is.
    const before = (store[LIST]?.list || []).filter((x) => !list.some((y) => y.cmid === x.cmid) && x.due > Date.now() - PAST).map((x) => (ours(x.url) ? { ...x, left: true } : x));
    store[LIST] = { at: Date.now(), list: [...list, ...before] };
    await chrome.storage.local.set({ [LIST]: store[LIST] });
  }

  // The page of one assignment and the files the lecturer attached to it.
  async function fetchOne(row) {
    if (!ours(row.url)) throw new MHError('merr.denied', 'another site');
    const a = await MH.fetchAssignment(row.url), parts = a.intro ? [a.intro] : [], files = [];
    for (const f of a.attachments.slice(0, 8)) {
      const file = { name: f.name, url: f.url, read: false };
      files.push(file);
      if (!MH.textType(f.name)) continue;
      try {
        const res = await MH.fetchRetry(f.url);
        if (!res.ok || +res.headers.get('Content-Length') > FILE_LIMIT) continue;
        const got = await MH.withTime(40000, null, async (signal) => MH.extractText(await MH.bodyBlob(res), f.name, { signal, until: Date.now() + 35000 }));
        const text = (got?.pages || []).map((p) => p.text).join('\n').trim();
        if (text) { parts.push(text); file.read = true; }
      } catch (e) { console.warn('[MH] assignment file', e.message); }
    }
    return { text: parts.join('\n\n'), due: a.due, cutoff: a.cutoff, status: a.status, files, title: a.name, courseName: a.courseName, courseId: a.courseId, fetched: Date.now() };
  }

  // ----- Notes: what is kept about an assignment -----
  // change: new data, or a function of what is stored: another window may have ticked something
  async function keep(row, change) {
    row.note = await MH.idb.change('notes', `task|${row.key}`, (old) => joined(row, old, typeof change === 'function' ? change(old?.data) : change));
    return row.note;
  }
  function joined(row, old, change) {
    const data = { ...(old?.data || {}), ...change };
    const note = { ...(old || {}), id: `task|${row.key}`, ref: `task|${row.key}`, kind: 'task', course: old?.course || row.course.key, courseName: old?.courseName || row.course.name, title: change.title || old?.title || row.title, at: Date.now(), data };
    delete note.data.title;
    return note;
  }
  const again = (o) => { shown = ''; return view.redraw(o); };
  async function openOne(row) {
    busy = row.key; problem = '';
    again({ reload: false });
    try {
      const got = await fetchOne(row);
      const { title, courseName, courseId, ...data } = got;
      if (!row.course.key && courseName) row.course = { ...row.course, key: MH.library.courseKey(courseName), name: courseName };
      await keep(row, { ...data, text: got.text || row.text, due: MH.assignment.sameDue(got.due, row.listed), listed: row.listed || null, url: row.url, title: title || row.title });
    } catch (e) { problem = codeOf(e); }
    busy = '';
    if (view.current() && view.params.task === row.key) again();
  }

  // ----- The list -----
  const tick = (row) => row.note?.data.ticks || {};
  function progress(row, got) {
    const ids = [...MH.assignment.flat(got.questions).filter((x) => x.leaf).map((x) => `q${x.q.id}`), ...(row.note?.data.ai?.steps || []).map((x) => x.id)];
    return { of: ids.length, done: ids.filter((id) => tick(row)[id]).length };
  }
  const rules = (row) => (read?.key === row.key && read.text === row.text ? read.got : (read = { key: row.key, text: row.text, got: MH.assignment.read(row.text, { due: row.due }) }).got);
  function gather(v) {
    return MH.assignment.gather({ timeline: store[LIST]?.list, snapshot: store[snap()]?.deadlines, courses: v.courses, base: base(), links: store[LINKS] });
  }
  function rowView(row) {
    const p = row.text ? progress(row, MH.assignment.read(row.text, { due: row.due })) : { of: 0 }, late = !row.done && row.due && row.due < Date.now();
    return h('li', {}, h('a', { class: 'tk-row', href: address(row) },
      h('span', { class: 'tk-name' }, h('strong', { dir: 'auto' }, row.title || t('task.untitled')), h('span', { class: 'mut', dir: 'auto' }, row.course.name)),
      h('span', { class: 'tk-when' }, row.due ? [h('span', {}, dueText(row.due)), !row.done && h('span', { class: late ? 'tk-bad' : 'mut' }, leftText(row.due))] : h('span', { class: 'mut' }, t('task.nodue'))),
      p.done ? h('span', { class: 'tk-part' }, h('span', { class: 'bar', role: 'img', 'aria-label': t('task.part', p) }, h('i', { style: `width:${Math.round(p.done / p.of * 100)}%` })), h('span', { class: 'mut num' }, `${p.done}/${p.of}`)) : null));
  }
  // "No answer in time" is about Moodle here, and not about Zoom as elsewhere.
  const why = (code) => (/^HTTP 4(?:04|10)/.test(code) ? t('task.gone') : MH_STRINGS[`merr.${code}`] ? t(`merr.${code}`) : MH.errText(code));
  function trouble() {
    if (!problem) return null;
    const login = problem === 'auth';
    return h('p', { class: 'warn bad tk-alert', role: 'alert' }, icon('warn'), h('span', {}, login ? t('task.login') : why(problem.replace(/^merr\./, '')), ' ', login ? h('a', { href: `${base()}/my/`, target: '_blank' }, t('task.login.go')) : /^ai-/.test(problem) && h('a', { href: 'options.html#ai', target: '_blank' }, t('study.settings'))));
  }
  const refreshButton = (primary) => h('button', { class: `btn ${primary ? 'primary' : ''}`, disabled: busy === 'list', onclick: async () => {
    busy = 'list'; problem = '';
    again({ reload: false });
    try { await refresh(); } catch (e) { problem = codeOf(e); }
    busy = '';
    if (view.current()) again();
  } }, icon('refresh'), t(busy === 'list' ? 'task.refresh.busy' : 'task.refresh'));

  // An assignment that is not in Moodle's list: pasted, dropped, or by its link.
  function addForm() {
    const text = h('textarea', { class: 'field', id: 'tk-text', rows: 5, dir: 'auto', placeholder: t('task.add.paste') }), title = h('input', { class: 'field', id: 'tk-title', dir: 'auto', placeholder: t('task.add.title') }), say = h('p', { class: 'mut', role: 'status' });
    // Whose lectures to look in. With one course there is nothing to ask.
    const choice = view.courses.filter((c) => c.recs.length || c.docs.length), only = view.course || (choice.length === 1 ? choice[0] : null);
    const pick = choice.length > 0 && h('select', { class: 'field', id: 'tk-course', 'aria-label': t('task.add.course') }, h('option', { value: '' }, t('task.add.nocourse')), choice.map((c) => h('option', { value: c.key, selected: c.key === only?.key }, c.name)));
    const file = h('input', { type: 'file', id: 'tk-file', accept: '.pdf,.docx,.txt,.html', hidden: true, onchange: (e) => { takeFile(e.target.files[0]); e.target.value = ''; } });
    async function takeFile(f) {
      if (!f) return;
      say.textContent = t('task.add.reading');
      try {
        const got = await MH.extractText(f, f.name, { until: Date.now() + 45000 }), all = got.pages.map((p) => p.text).join('\n').trim();
        if (!all) throw new MHError('scan');
        text.value = all; title.value = title.value || got.title || MH.splitExt(f.name)[0]; say.textContent = '';
        title.focus();
      } catch (e) { say.textContent = t({ scan: 'task.add.scan', unsupported: 'task.add.type', encrypted: 'task.add.locked' }[e.code] || 'task.add.broken'); }
    }
    MH.takeTaskFile = takeFile; // a file dropped anywhere on the page
    async function add() {
      const all = text.value.trim(), link = all.match(/^https?:\/\/\S+\/mod\/assign\/view\.php\?(?:[^#\s]*&)?id=(\d+)\S*$/);
      if (link && !ours(link[0])) { say.textContent = t('task.add.othersite'); return text.focus(); }
      if (link) return view.go('tasks', { task: `assign:${MH.assignment.scoped(link[0], link[1])}` });
      if (all.length < 10) { say.textContent = t('task.add.short'); return text.focus(); }
      const course = view.courses.find((c) => c.key === (pick ? pick.value : view.course?.key)) || { key: '', name: '' }, first = all.split('\n').find((l) => l.trim().length > 3).trim();
      const row = { key: `own:${MH.randomId()}`, course: course.key ? course : { key: MH.library.courseKey(t('task.own')), name: t('task.own') }, title: title.value.trim() || (first.length > 70 ? `${first.slice(0, 67)}...` : first) };
      const due = MH.assignment.read(all).facts.filter((f) => f.at).at(-1)?.at || null;
      await keep(row, { text: all, due });
      await view.redraw(); // the library has to know it before its page is drawn
      view.go('tasks', { course: row.course.key, task: row.key });
    }
    return h('details', { class: 'tk-add', id: 'tk-add' }, h('summary', { class: 'btn' }, icon('plus'), t('task.add')), h('div', {}, title, text, pick && h('label', { class: 'tk-pick' }, h('span', {}, t('task.add.course')), pick),
      h('div', { class: 'acts' }, h('button', { class: 'btn primary', onclick: add }, t('task.add.go')), h('button', { class: 'btn', onclick: () => file.click() }, icon('upload'), t('task.add.file'))), file, say));
  }

  function drawList(v, rows) {
    const { open, late, done } = MH.assignment.sorted(rows.filter((r) => !v.course || r.course.key === v.course.key)), any = open.length + late.length + done.length, at = store[LIST]?.at;
    v.side.replaceChildren();
    const sign = JSON.stringify([busy, problem, at, v.course?.key, MH_LANG, [open, late, done].map((g) => g.map((r) => [r.key, r.due, r.title, r.note?.at]))]);
    if (shown === sign && v.main.firstChild) return;
    const typed = ['tk-text', 'tk-title', 'tk-course'].map((id) => document.getElementById(id)?.value || ''), was = document.getElementById('tk-add')?.open;
    shown = sign;
    const group = (name, list, folded) => list.length > 0 && (folded ? h('details', { class: 'tk-group' }, h('summary', {}, h('h2', {}, t(name)), h('span', { class: 'mut num' }, String(list.length))), h('ul', { class: 'tk-list' }, list.map(rowView)))
      : h('section', { class: 'tk-group' }, h('h2', {}, t(name)), h('ul', { class: 'tk-list' }, list.map(rowView))));
    const form = addForm();
    if (!any && !at) {
      v.main.replaceChildren(MH.study.heading(t('task.title'), t('task.about')), trouble() || '', MH.study.empty(t('task.empty.title'), h('p', { class: 'mut' }, t('task.empty.text')), h('div', { class: 'acts' }, refreshButton(true))), form);
    } else {
      v.main.replaceChildren(MH.study.heading(t('task.title'), t('task.about'), refreshButton()), trouble() || '', form,
        ...[!any && h('p', { class: 'mut tk-none' }, t('task.none')), group('task.group.open', open), !open.length && any > 0 && h('p', { class: 'mut tk-none' }, t('task.none.open')), group('task.group.late', late, open.length > 0), group('task.group.done', done, true)].filter(Boolean),
        at ? h('p', { class: 'mut tk-at' }, t('task.updated', { date: MH.dateTime(at) })) : '');
    }
    if (was) { form.open = true; form.querySelector('#tk-text').value = typed[0]; form.querySelector('#tk-title').value = typed[1]; const pick = form.querySelector('#tk-course'); if (pick) pick.value = typed[2]; }
  }

  // ----- Places in the lectures and files -----
  const box = { sign: '', index: null, sources: new Map(), byId: new Map() };
  async function material(row, current) {
    const { look: c } = row, docs = (c.docs || []).filter((d) => !(d.kind === 'assign' && MH.assignment.cmidOf(d) === row.cmid)), sign = [...(c.recs || []), ...docs].map((x) => `${x.id}.${x.at}`).join();
    if (box.sign === sign && box.index) return box;
    Object.assign(box, { sign: '', index: MH.searchIndex(), sources: new Map(), byId: new Map() });
    const index = box.index;
    for (const x of [...(c.recs || []).map((rec) => ({ recs: [rec] })), ...docs.map((doc) => ({ docs: [doc] }))]) {
      const list = MH.library.passages(x), own = x.recs?.[0] || x.docs[0];
      index.add(list);
      for (const p of list) box.byId.set(p.id, p);
      box.sources.set(`${x.recs ? 'rec' : 'doc'}|${own.id}`, x.recs ? { rec: own } : { doc: own });
      await MH.sleep(0); // keep the page alive with a long course
      if (!current() || box.index !== index) return null;
    }
    box.sign = sign;
    return box;
  }
  function placeView(p) {
    const own = box.sources.get(`${p.src.kind}|${p.src.id}`);
    if (!own) return null;
    const x = own.rec || own.doc, name = own.rec ? [x.topic, x.date].filter(Boolean).join(' · ') : x.name;
    const at = p.src.kind === 'doc' ? t('task.page', { n: p.src.page }) : p.src.untimed ? '' : MH.clock(p.src.start).replace(/^00:/, '');
    const url = own.rec ? MH.momentUrl(x, p.src.start) : x.url ? x.url.split('#')[0] + (x.type === 'pdf' ? `#page=${p.src.page}` : '') : '';
    const words = p.text.split(' ', 4).join(' ');
    return h('details', { class: 'tk-place' }, h('summary', {}, icon(own.rec ? 'video' : 'resource'), h('span', { class: 'tk-src', dir: 'auto' }, name), at && h('span', { class: 'num' }, at)),
      h('div', { class: 'tk-quote' }, h('p', { dir: dirOf(p.text) }, p.text.length > 520 ? `${p.text.slice(0, 500).replace(/[\s.,;:]+\S*$/, '')}...` : p.text),
        h('div', { class: 'acts' }, /^https?:/.test(url) && h('a', { class: 'btn small', href: url, target: '_blank' }, icon('open'), t(own.doc ? 'task.open.file' : x.startEpoch ? 'hl.open.moment' : 'hl.open.recording')),
          own.rec && h('a', { class: 'btn small quiet', href: `#exam?${new URLSearchParams({ ...(view.course ? { course: view.course.key } : {}), rec: x.id, q: words })}` }, t('task.open.transcript')))));
  }

  // ----- One assignment -----
  const check = (row, id, body, extra) => {
    const b = h('input', { type: 'checkbox', checked: !!tick(row)[id], onchange: async () => {
      await keep(row, (data) => {
        const ticks = { ...data?.ticks };
        if (b.checked) ticks[id] = Date.now(); else delete ticks[id];
        return { ticks, ...(data ? {} : { text: row.text, due: row.due, url: row.url }) };
      });
      drawProgress(row);
    } });
    return h('li', { class: 'tk-item' }, h('label', {}, b, body), extra);
  };
  function drawProgress(row) {
    const p = progress(row, rules(row)), el = document.getElementById('tk-progress');
    if (el) el.replaceChildren(...(p.of ? [h('span', { class: 'bar' }, h('i', { style: `width:${Math.round(p.done / p.of * 100)}%` })), h('span', { class: 'mut' }, t(p.done === p.of ? 'task.part.all' : 'task.part', p))] : []));
  }
  const label = (q) => (q.word?.trim() ? `${q.word} ${q.raw}` : q.raw);
  function questionView(row, q, room) {
    const pts = q.points ? h('span', { class: 'tk-pts num', dir: 'auto' }, q.percent ? `${q.points}%` : t('task.points', { n: q.points })) : null;
    const body = h('span', { class: 'tk-q', dir: dirOf(`${q.title} ${q.text}`) }, h('b', {}, label(q)), ' ', q.title && h('strong', {}, q.title), q.title && q.text ? ' ' : '', q.text, ' ', pts);
    if (q.parts.length) return h('li', { class: 'tk-item' }, h('div', { class: 'tk-stem', dir: dirOf(`${q.title} ${q.text}`) }, body), h('ul', {}, q.parts.map((x) => questionView(row, x, room))));
    const at = h('div', { class: 'tk-places' });
    room.set(q.id, at);
    return check(row, `q${q.id}`, body, at);
  }
  // "in" = said about one question only.
  const whichOf = (got, id) => { const x = MH.assignment.flat(got.questions).find((k) => k.q.id === id); return x ? label((x.above[0] || x.q)) : ''; };
  function factValue(f) {
    if (f.kind === 'where') return t({ moodle: 'task.where.moodle', mail: 'task.where.mail', print: 'task.where.print', hand: 'task.where.hand' }[f.way]);
    return f.kind === 'due' && f.at ? dueText(f.at) : f.value;
  }
  const FACT = { deliver: 'task.fact.deliver', length: 'task.fact.length', layout: 'task.fact.layout', file: 'task.fact.file', where: 'task.fact.where', fileName: 'task.fact.fileName', team: 'task.fact.team', due: 'task.fact.due', late: 'task.fact.late', weight: 'task.fact.weight', cite: 'task.fact.cite', ai: 'task.fact.ai' };
  const LACK = { due: 'task.lack.due', team: 'task.lack.team', file: 'task.lack.file', length: 'task.lack.length', cite: 'task.lack.cite' };
  function factsView(got) {
    const kinds = Object.keys(FACT).map((k) => [k, got.facts.filter((f) => f.kind === k)]).filter(([, l]) => l.length);
    if (!kinds.length && !got.missing.length) return null;
    return h('section', { class: 'tk-sec' }, h('h2', {}, t('task.facts')), h('dl', { class: 'tk-facts' }, kinds.map(([k, l]) => h('div', {}, h('dt', {}, t(FACT[k])), h('dd', {}, l.map((f) => {
      const where = f.in && whichOf(got, f.in), value = factValue(f);
      // The sentence itself is one click away: a rule can misread.
      return f.quote === f.value ? h('p', { dir: dirOf(value) }, value) : h('details', {}, h('summary', { class: 'bare', dir: dirOf(value) }, value, where && h('span', { class: 'mut' }, ` (${where})`)), h('p', { class: 'tk-said', dir: dirOf(f.quote) }, f.quote));
    }))))),
    got.missing.length ? h('p', { class: 'tk-lack' }, h('b', {}, t('task.lack')), ' ', got.missing.map((k) => t(LACK[k])).join(', ')) : null);
  }
  // The text says one date and Moodle another.
  function clash(row, got) {
    const said = got.facts.filter((f) => f.kind === 'due' && f.at);
    if (!row.due || said.length !== 1) return null;
    const f = said[0], same = f.timed ? Math.abs(f.at - row.due) < 36e5 : [0, 1].includes(D.diff(D.of(f.at), D.of(row.due))) && (D.of(f.at) === D.of(row.due) || D.clockAt(row.due).minutes === 0);
    return same ? null : h('p', { class: 'warn tk-note' }, icon('warn'), h('span', {}, t('task.clash', { text: dueText(f.at), moodle: dueText(row.due) })));
  }
  function finalChecks(row, got, ai) {
    const about = { length: 'task.check.length', layout: 'task.check.layout', file: 'task.check.file', fileName: 'task.check.fileName', team: 'task.check.team', cite: 'task.check.cite' };
    const list = Object.entries(about).map(([k, key]) => { const l = got.facts.filter((f) => f.kind === k); return l.length && { id: `f${k}`, text: t(key, { what: [...new Set(l.map((f) => (f.in ? `${f.value} (${whichOf(got, f.in)})` : f.value)))].join(', ') }), ours: true }; }).filter(Boolean);
    list.push(...got.facts.filter((f) => f.kind === 'rule' || f.kind === 'ai').map((f) => ({ id: `r${f.value.slice(0, 40)}`, text: f.value })), ...(ai?.checks || []));
    if (!list.length) return null;
    return h('section', { class: 'tk-sec' }, h('h2', {}, t('task.final')), h('ul', { class: 'tk-checks' }, list.map((x) => check(row, x.id, h('span', { dir: x.ours ? null : dirOf(x.text) }, x.text)))));
  }
  const state = (row) => {
    const job = store[RUNNING], ref = `task|${row.key}`;
    if (job?.state !== 'running') return '';
    return job.kind === 'task' && job.ref === ref ? 'running' : (store[QUEUE]?.tasks || []).some((x) => x.kind === 'task' && x.ref === ref) ? 'waiting' : '';
  };
  async function analyse(row) {
    problem = '';
    if (await MH.ai.prepare(settings).catch(() => false)) problem = { 'no-permission': 'ai-off', 'no-server': 'ai-server', blocked: 'ai-blocked', 'no-model': 'ai-model' }[(await MH.ai.status()).state] || '';
    else problem = 'ai-off';
    if (!problem) {
      if (row.note?.data.text !== row.text) await keep(row, { text: row.text, due: row.due, url: row.url });
      const r = await send({ type: 'mh-ai-add', tasks: [{ kind: 'task', ref: `task|${row.key}`, title: row.title, course: row.course.key, courseName: row.course.name, params: { recs: (row.look.recs || []).map((x) => x.id), docs: (row.look.docs || []).filter((d) => MH.assignment.cmidOf(d) !== row.cmid || d.kind !== 'assign').map((x) => x.id) } }] });
      if (!r.ok) problem = r.error || 'other';
    }
    if (view.current()) again();
  }
  function aiView(row, got, ai, topics) {
    const rule = got.facts.find((f) => f.kind === 'ai'), job = state(row);
    const go = (key, cls) => h('button', { class: `btn ${cls}`, disabled: !!job, onclick: (e) => { e.currentTarget.disabled = true; analyse(row); } }, icon(ai ? 'refresh' : 'spark'), t(key));
    const warn = rule && h('p', { class: 'warn tk-note' }, icon('warn'), h('span', {}, t('task.ai.rule', { text: rule.value })));
    if (!settings.aiEnabled && !ai) return h('div', { class: 'tk-invite' }, h('p', {}, t('task.ai.off')), h('a', { class: 'btn', href: 'options.html#ai', target: '_blank' }, icon('spark'), t('task.ai.on')));
    if (job && !ai) return h('div', { class: 'tk-invite', role: 'status' }, h('p', {}, t(job === 'running' ? 'task.ai.running' : 'task.ai.waiting')));
    if (!ai) return h('div', {}, warn, h('div', { class: 'tk-invite' }, h('p', {}, t('task.ai.about')), go('task.ai.go', 'primary')));
    const lines = (key, list) => (list?.length ? h('div', { class: 'tk-block' }, h('h3', {}, t(key)), h('ul', { class: 'tk-dots' }, list.map((x) => h('li', { dir: dirOf(x) }, x)))) : null);
    return h('section', { class: 'tk-sec tk-ai' }, h('div', { class: 'tk-head' }, h('h2', {}, t('task.ask')), settings.aiEnabled && go('task.ai.again', 'small quiet')),
      ai.ask && h('p', { class: 'tk-ask', dir: dirOf(ai.ask) }, ai.ask), warn, h('p', { class: 'mut tk-small' }, t('task.ai.made', { model: row.note.model || '' }), ai.cut ? ` ${t('task.ai.cut')}` : '', ai.of && Math.abs(ai.of - row.text.length) > 20 ? ` ${t('task.ai.old')}` : ''),
      job && ai.partial && h('p', { class: 'mut tk-small', role: 'status' }, t('task.ai.more')),
      ai.steps.length ? h('div', { class: 'tk-block' }, h('h3', {}, t('task.steps')), h('ul', { class: 'tk-checks' }, ai.steps.map((x) => check(row, x.id, h('span', { dir: dirOf(x.text) }, x.text, ' ', h('span', { class: 'mut tk-small', dir: 'auto' }, t({ small: 'task.effort.small', medium: 'task.effort.medium', large: 'task.effort.large' }[x.effort] || 'task.effort.medium'))))))) : null,
      ai.first.length ? h('div', { class: 'tk-block' }, h('h3', {}, t('task.first')), h('ul', { class: 'tk-dots' }, ai.first.map((x, i) => { const at = h('div', { class: 'tk-places' }); topics.push([i, x.topic, at]); return h('li', { dir: dirOf(x.topic + x.why) }, h('b', {}, x.topic), x.why && `: ${x.why}`, at); }))) : null,
      lines('task.pitfalls', ai.pitfalls), lines('task.lecturer', ai.lecturer));
  }

  function drawOne(v, row) {
    const ai = row.note?.data.ai, job = state(row);
    const sign = JSON.stringify([row.key, row.due, row.done, row.title, row.text.length, row.note?.data.fetched, ai?.at, job, busy, problem, settings.aiEnabled, MH_LANG, (row.look.recs || []).length, (row.look.docs || []).length]);
    if (shown === sign && v.main.firstChild) return;
    const moved = !shown.startsWith(JSON.stringify([row.key]).slice(0, -1));
    shown = sign;
    const got = rules(row), room = new Map(), topics = [];
    const facts = row.text && factsView(got), flat = MH.assignment.flat(got.questions);
    const files = (row.note?.data.files || []).filter((f) => /^https?:/.test(f.url)), unread = files.filter((f) => !f.read);
    const done = h('button', { class: 'btn', 'aria-pressed': String(row.done), onclick: async () => { await keep(row, { finished: !row.done, ...(row.note ? {} : { text: row.text, due: row.due, url: row.url }) }); again(); } }, icon('check'), t(row.done ? 'task.undone' : 'task.done'));
    const remove = row.key.startsWith('own:') && h('button', { class: 'btn icon', title: t('task.delete'), 'aria-label': t('task.delete'), onclick: async () => { if (!(await MH.ask(t('task.delete.confirm'), { yes: t('look.delete'), danger: true }))) return; await MH.idb.del('notes', `task|${row.key}`); shown = ''; view.go('tasks', { course: view.params.course }); view.redraw(); } }, icon('trash'));
    v.main.replaceChildren(...[
      h('a', { class: 'tk-back', href: `#tasks${v.params.course ? `?course=${encodeURIComponent(v.params.course)}` : ''}` }, t('task.back')),
      MH.study.heading(row.title || t('task.untitled'), null, row.url && h('a', { class: 'btn', href: row.url, target: '_blank' }, icon('open'), t('task.open')), done, remove),
      h('p', { class: 'tk-meta' }, row.course.name && h('span', { dir: 'auto' }, row.course.name), row.due ? h('span', {}, dueText(row.due), ' ', !row.done && h('b', { class: row.due < Date.now() ? 'tk-bad' : '' }, `(${leftText(row.due)})`)) : h('span', { class: 'mut' }, t('task.nodue')), row.note?.data.cutoff && row.note.data.cutoff !== row.due && h('span', { class: 'mut' }, t('task.cutoff', { date: dueText(row.note.data.cutoff) })), row.status === 'submitted' && h('span', { class: 'tag ok' }, t('task.submitted')), row.status === 'draft' && h('span', { class: 'tag' }, t('task.draft'))),
      trouble(), busy === row.key && h('p', { class: 'mut', role: 'status' }, t('task.reading')),
      row.text ? clash(row, got) : null,
      row.text ? h('div', { id: 'tk-progress', class: 'tk-part' }) : null,
      row.text ? aiView(row, got, ai, topics) : null,
      facts,
      flat.length ? h('section', { class: 'tk-sec' }, h('h2', {}, t(got.numbered ? 'task.questions' : 'task.todo')), h('ul', { class: 'tk-questions' }, got.questions.map((q) => questionView(row, q, room))), h('p', { class: 'mut tk-small', id: 'tk-where' })) : row.text && h('p', { class: 'mut' }, t('task.questions.none')),
      row.text ? finalChecks(row, got, ai) : null,
      unread.length ? h('p', { class: 'mut' }, t('task.unread'), ' ', unread.map((f, i) => [i ? ', ' : '', h('a', { href: f.url, target: '_blank', dir: 'auto' }, f.name)])) : null,
      row.text ? h('details', { class: 'tk-text' }, h('summary', {}, t('task.text')), h('div', { dir: dirOf(row.text) }, row.text.split('\n').map((l) => h('p', {}, l || '\u00a0')))) : busy !== row.key && noText(row),
      row.url && row.text && h('button', { class: 'btn small quiet', disabled: busy === row.key, onclick: () => openOne(row) }, icon('refresh'), t('task.reread')),
      h('p', { class: 'mut tk-small' }, t('task.promise')),
    ].filter(Boolean));
    if (moved) scrollTo(0, 0);
    drawProgress(row);
    if (row.text) drawPlaces(v, row, ai, flat.filter((x) => x.leaf), room, topics);
  }
  // Moodle has nothing to read, or it could not be read: the text can be pasted.
  function noText(row) {
    const text = h('textarea', { class: 'field', rows: 6, dir: 'auto', placeholder: t('task.add.paste'), 'aria-label': t('task.add.paste') });
    return h('div', { class: 'tk-invite tk-col' }, h('p', {}, t(row.note?.data.fetched ? 'task.notext' : 'task.notext.yet')), row.url && !row.note?.data.fetched && h('button', { class: 'btn', onclick: () => openOne(row) }, icon('refresh'), t('task.reread')), text, h('button', { class: 'btn', onclick: async () => { if (text.value.trim().length < 10) return text.focus(); await keep(row, { text: text.value.trim(), due: row.due, url: row.url }); again(); } }, t('task.add.go')));
  }
  async function drawPlaces(v, row, ai, leaves, room, topics) {
    const where = document.getElementById('tk-where'), mine = shown;
    if (!(row.look.recs || []).length && !(row.look.docs || []).some((d) => d.kind !== 'assign')) { if (where) where.append(t('task.nomaterial'), ' ', h('a', { href: '#exam' }, t('task.nomaterial.go'))); return; }
    const m = await material(row, () => v.current() && shown === mine);
    if (!m) return;
    let n = 0;
    const put = (at, list) => { const views = list.map(placeView).filter(Boolean); n += views.length; at.replaceChildren(...views); };
    for (const { q, above } of leaves) {
      const kept = (ai?.places?.[q.id] || []).map((x) => m.byId.get(x.id)).filter(Boolean);
      put(room.get(q.id), kept.length ? kept : MH.assignment.places(q, above, m.index, { words: ai?.words?.[q.id] }).map((r) => r.passage));
      // Nothing that surely fits: the search shows what comes near.
      const words = MH.assignment.topicOf(q, above).own.split(' ').filter((w) => MH.contentWords(w).length).slice(0, 6).join(' '), own = v.courses.find((c) => c.key === row.course.key);
      if (!room.get(q.id).firstChild && words) room.get(q.id).append(h('a', { class: 'mut', href: `#ask?${new URLSearchParams({ ...(own && (own.recs.length || own.docs.some((d) => d.kind !== 'assign')) ? { course: own.key } : {}), q: words })}` }, t('task.search')));
    }
    for (const [i, topic, at] of topics) { const kept = (ai.topics?.[i] || []).map((x) => m.byId.get(x.id)).filter(Boolean); put(at, kept.length ? kept : MH.assignment.places({ title: '', text: topic, parts: [] }, [], m.index, { topic: true, limit: 1 }).map((r) => r.passage)); }
    if (where) where.textContent = t(n ? 'task.places.how' : 'task.places.none');
  }

  // ----- Frame -----
  function onStore(c, area) {
    if (area !== 'local' || !(c[RUNNING] || c[QUEUE] || c[LIST])) return;
    for (const k of [RUNNING, QUEUE, LIST]) if (c[k]) store[k] = c[k].newValue;
    const was = c[RUNNING]?.oldValue, now = c[RUNNING]?.newValue;
    const more = was?.state !== now?.state || was?.ref !== now?.ref || was?.step !== now?.step;
    if (!c[QUEUE] && !c[LIST] && !more) return;
    if (view?.current()) view.redraw({ reload: more });
  }
  const files = {
    dragover: (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); document.body.classList.add('drop'); } },
    dragleave: (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); },
    drop: (e) => { e.preventDefault(); document.body.classList.remove('drop'); const form = document.getElementById('tk-add'); if (form && e.dataTransfer.files[0]) { form.open = true; MH.takeTaskFile(e.dataTransfer.files[0]); } },
  };
  async function draw(v) {
    const first = !v.main.firstChild;
    view = v;
    settings = await getSettings();
    store = await chrome.storage.local.get([LIST, RUNNING, QUEUE, LINKS, snap()]);
    if (!v.current()) return;
    if (first) { shown = ''; for (const [k, fn] of Object.entries(files)) addEventListener(k, fn); }
    if (!chrome.storage.onChanged.hasListener(onStore)) chrome.storage.onChanged.addListener(onStore);
    const rows = gather(v), key = v.params.task;
    if (!key) return drawList(v, rows);
    let row = rows.find((r) => r.key === key);
    const id = key.match(/^assign:.*?(\d+)$/)?.[1];
    if (!row && id && key === `assign:${MH.assignment.scoped(base(), id)}`) row = { key, cmid: key.slice(7), title: '', url: `${base()}/mod/assign/view.php?id=${id}`, due: null, text: '', note: null, docs: [], course: { key: '', name: '' }, look: {} };
    if (!row) return drawList(v, rows);
    drawSide(v, rows, key);
    // Chosen by the user, so it is read now, with the files that belong to it.
    if (row.url && !row.note?.data.fetched && busy !== key && tried !== key) { tried = key; return openOne(row); }
    drawOne(v, row);
  }
  let tried = ''; // do not ask Moodle again and again when it does not answer
  function drawSide(v, rows, key) {
    const { open, late } = MH.assignment.sorted(rows.filter((r) => !v.course || r.course.key === v.course.key)), list = [...open, ...late].slice(0, 25);
    v.side.replaceChildren(h('div', { class: 'recs' }, list.map((r) => h('button', { 'aria-current': String(r.key === key), onclick: () => { problem = ''; tried = ''; location.hash = address(r); } }, h('span', { dir: 'auto', title: r.title }, r.title || t('task.untitled'))))));
  }

  (MH.studyTabs = MH.studyTabs || []).push({
    id: 'tasks', icon: 'assign', draw,
    leave() { shown = ''; problem = ''; busy = ''; tried = ''; for (const [k, fn] of Object.entries(files)) removeEventListener(k, fn); chrome.storage.onChanged.removeListener(onStore); },
  });
  // For the study plan.
  MH.tasksData = { LIST, LINKS, snap, gather: (courses, stored, settingsNow) => MH.assignment.gather({ timeline: stored[LIST]?.list, snapshot: stored[snap(settingsNow)]?.deadlines, courses, links: stored[LINKS], base: String(settingsNow.moodleUrl || '').replace(/\/+$/, '') }), sessionKey: (s) => { settings = s; return sessionKey(); }, service, why, codeOf, refresh: (s, st) => { settings = s; store = st; return refresh(); }, dayText, dueText, format };
})(self.MH = self.MH || {});
