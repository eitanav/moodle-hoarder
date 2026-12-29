// "Important for the exam": what the lecturer flagged, across all transcripts
// kept on this computer, with search over everything that was said.
'use strict';
const { h, icon } = MH;
const $ = (id) => document.getElementById(id);
const CATS = ['exam', 'key', 'task', 'skip'];
let recs = [];          // [{ ...row, cues, hits }]
let current = '';       // recording id, or '' for all
let cat = '';           // one category, 'mine' or '' for all but "skip"
let query = '';

async function load() {
  const rows = (await MH.idb.all('transcripts')).filter((r) => !r.temp);
  recs = rows.map((r) => {
    const cues = MH.parseTranscript(r.text);
    return { ...r, cues, hits: MH.findHighlights(cues), stars: r.stars || {} };
  });
  const when = (r) => MH.parseDate(r.date)?.getTime() || r.at;
  recs.sort((a, b) => a.topic.localeCompare(b.topic) || when(b) - when(a));
  if (current && !recs.some((r) => r.id === current)) current = '';
}
const starKey = (x) => (x.untimed ? `t:${x.text.slice(0, 80)}` : String(Math.round(x.start * 10)));
// Works on the stored row: another tab may have changed it since this one loaded.
async function toggleStar(rec, x) {
  const key = starKey(x), on = !rec.stars[key];
  const row = await MH.idb.get('transcripts', rec.id);
  if (!row) return refresh();
  rec.stars = { ...row.stars };
  if (on) rec.stars[key] = { start: x.start, end: x.end, text: x.text, ...(x.untimed ? { untimed: true } : {}) }; else delete rec.stars[key];
  await MH.idb.put('transcripts', { ...row, stars: rec.stars });
}
const refresh = async () => { await load(); draw(); };

function draw() {
  drawNav(); drawFilters(); drawList();
  $('export').disabled = !recs.length;
}

function drawNav() {
  const pick = (id, label, n) => h('button', { 'aria-current': String(current === id), onclick: () => { current = id; draw(); scrollTo(0, 0); } }, h('span', { dir: 'auto', title: label }, label), h('span', { class: 'num mut' }, String(n)));
  const count = (r) => r.hits.filter((x) => x.category !== 'skip').length;
  const kids = recs.length ? [pick('', t('hl.all'), recs.reduce((n, r) => n + count(r), 0))] : [];
  let topic = null;
  for (const r of recs) {
    if (r.topic !== topic) { topic = r.topic; kids.push(h('h2', { dir: 'auto' }, topic)); }
    kids.push(pick(r.id, r.date || r.topic, count(r)));
  }
  $('recs').replaceChildren(...kids);
}

function drawFilters() {
  if (!recs.length) return $('filters').replaceChildren();
  let box = $('q');
  if (!box) {
    box = h('input', { id: 'q', class: 'field', type: 'search', placeholder: t('hl.search'), 'aria-label': t('hl.search') });
    box.addEventListener('input', () => { query = box.value.trim(); drawList(); });
    $('filters').append(box, h('div', { class: 'chips', id: 'chips' }));
  }
  $('chips').replaceChildren(...['', ...CATS, 'mine'].map((c) => h('button', { class: 'chip', 'aria-pressed': String(cat === c), onclick: () => { cat = c; drawFilters(); drawList(); } }, t(c ? `hl.cat.${c}` : 'hl.cat.all'))));
}

// Wraps the given phrases in <mark>, comparing without case.
function marked(text, phrases) {
  const list = phrases.filter(Boolean).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['"-]/g, '.')).sort((a, b) => b.length - a.length);
  if (!list.length) return [text];
  return text.split(new RegExp(`(${list.join('|')})`, 'gi')).map((s, i) => (i % 2 ? h('mark', {}, s) : s));
}

function hitRow(rec, x, phrases) {
  const key = starKey(x);
  const time = x.untimed ? '' : MH.clock(x.start);
  const url = MH.momentUrl(rec, x.contextStart ?? x.start);
  const star = h('button', { class: 'btn icon', 'aria-pressed': String(!!rec.stars[key]), title: t('hl.star'), 'aria-label': t('hl.star'), onclick: async () => {
    await toggleStar(rec, x);
    star.setAttribute('aria-pressed', String(!!rec.stars[key]));
  } }, icon('star'));
  return h('li', { class: `hit ${x.category || ''}` },
    time && url ? h('a', { class: 'time num', href: url, target: '_blank', title: t(rec.startEpoch ? 'hl.open.moment' : 'hl.open.recording') }, time) : h('span', { class: 'time num mut' }, time),
    h('p', { dir: 'auto' }, marked(x.text, phrases)), star,
    x.category && h('span', { class: 'cat' }, h('span', { class: `tag ${x.category}` }, t(`hl.cat.${x.category}`))));
}

const LIMIT = 300;
function rowsFor(rec) {
  if (query) {
    const q = query.toLowerCase();
    return MH.toParagraphs(rec.cues, { soft: 12, hard: 25 }).filter((p) => p.text.toLowerCase().includes(q)).map((p) => [p, [query]]);
  }
  if (cat === 'mine') return Object.values(rec.stars).sort((a, b) => a.start - b.start).map((s) => [{ ...s, category: 'mine' }, []]);
  return rec.hits.filter((x) => (cat ? x.category === cat : x.category !== 'skip')).map((x) => [x, x.phrases]);
}

function drawList() {
  const out = $('out');
  if (!recs.length) {
    out.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, t('hl.empty.title')), h('ol', {}, ['hl.empty.1', 'hl.empty.2', 'hl.empty.3'].map((k) => h('li', {}, t(k)))), h('p', { class: 'mut' }, t('hl.empty.import'))));
    return;
  }
  let left = LIMIT, hidden = 0;
  const kids = [];
  for (const r of recs.filter((x) => !current || x.id === current)) {
    const all = rowsFor(r);
    if (!all.length && !current) continue;
    const some = all.slice(0, Math.max(0, left));
    hidden += all.length - some.length; left -= some.length;
    if (all.length && !some.length) continue;
    kids.push(h('section', { class: 'rec' }, h('div', { class: 'rh' }, h('h2', { dir: 'auto' }, r.topic, r.date && h('small', {}, r.date)),
      h('button', { class: 'btn icon', title: t('hl.save.text'), 'aria-label': t('hl.save.text'), onclick: () => save(`${MH.sanitizeFilename(`${r.topic} ${r.date || ''}`)}.txt`, '\ufeff' + MH.toReadableText(r.cues), 'text/plain') }, icon('down')),
      r.url && h('a', { class: 'btn icon', href: r.url, target: '_blank', title: t('hl.open.recording'), 'aria-label': t('hl.open.recording') }, icon('video')),
      h('button', { class: 'btn icon', title: t('hl.delete'), 'aria-label': t('hl.delete'), onclick: async () => { if (!confirm(t('hl.delete.confirm', { name: r.topic }))) return; await MH.idb.del('transcripts', r.id); await load(); draw(); } }, icon('trash'))),
    some.length ? h('ul', {}, some.map(([x, p]) => hitRow(r, x, p))) : h('p', { class: 'mut', style: 'padding:14px 0' }, t('hl.none.here'))));
  }
  if (!kids.length) kids.push(h('p', { class: 'mut', style: 'padding:30px 0' }, t(query ? 'hl.none.search' : 'hl.none.cat')));
  if (hidden) kids.push(h('p', { class: 'mut' }, t('hl.more', { n: hidden })));
  out.replaceChildren(...kids);
}

function save(filename, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` })), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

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
  if (bad.length) alert(t('hl.import.bad', { names: bad.join(', ') }));
  if (ok) { await load(); draw(); }
}

(async () => {
  await MH.boot();
  document.title = t('hl.title');
  $('import').append(icon('upload'), t('hl.import'));
  $('export').append(icon('down'), t('hl.export'));
  $('import').onclick = () => $('files').click();
  $('files').onchange = (e) => { importFiles([...e.target.files]); e.target.value = ''; };
  $('export').onclick = () => {
    // What is on screen, and in the general view the user's own stars as well.
    const list = recs.filter((r) => !current || r.id === current).map((r) => {
      const rows = rowsFor(r).map(([x]) => x), have = new Set(rows.map(starKey));
      if (!query && !cat) for (const s of Object.values(r.stars)) if (!have.has(starKey(s))) rows.push({ ...s, category: 'mine' });
      return { ...r, highlights: rows.sort((a, b) => a.start - b.start) };
    }).filter((r) => r.highlights.length);
    save(`${t('hl.filename')}_${MH.isoDate()}.html`, MH.highlightsDoc(list, { lang: document.documentElement.lang, t }), 'text/html');
  };
  addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
  addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); importFiles([...e.dataTransfer.files]); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  await refresh();
})();
